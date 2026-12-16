import importlib.util
import os
import re
import stat
import sys
import tempfile
import threading
import types
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]


def load_plugin():
    spec = importlib.util.spec_from_file_location(
        "hermes_activity_sync_under_test", ROOT / "__init__.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def key(number):
    return f"{number:064x}"


def op_id(number):
    return f"{number:032x}"


def write(number, record_key, base, value):
    return {"id": op_id(number), "key": record_key, "base": base, "value": value}


class StoreCase(unittest.TestCase):
    def setUp(self):
        self.plugin = load_plugin()
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.path = self.directory / "sync.sqlite3"
        self.server = self.discover()["server"]

    def discover(self):
        return self.plugin.sync(
            self.path, {"protocol": 1, "server": None, "since": 0, "ops": []}
        )

    def request(self, since=0, ops=(), server=None):
        return self.plugin.sync(
            self.path,
            {
                "protocol": 1,
                "server": server or self.server,
                "since": since,
                "ops": list(ops),
            },
        )

    def assert_reply(self, reply):
        self.assertEqual(
            set(reply), {"protocol", "server", "cursor", "changes", "acks", "more"}
        )
        self.assertEqual(reply["protocol"], 1)
        self.assertEqual(reply["server"], self.server)


class DiscoveryTest(StoreCase):
    def test_returns_a_persisted_random_server_id(self):
        reply = self.discover()
        self.assert_reply(reply)
        self.assertRegex(reply["server"], r"\A[0-9a-f]{32}\Z")
        self.assertEqual(
            (reply["cursor"], reply["changes"], reply["acks"], reply["more"]),
            (0, [], [], False),
        )
        self.assertEqual(self.discover(), reply)

    def test_cursor_is_zero_even_when_data_exists(self):
        self.request(ops=[write(1, key(1), 0, "ready")])
        reply = self.discover()
        self.assertEqual(reply["cursor"], 0)
        self.assertEqual(reply["changes"], [])

    def test_requires_zero_since_and_no_ops(self):
        base = {"protocol": 1, "server": None, "since": 0, "ops": []}
        for change in ({"since": 1}, {"ops": [write(1, key(1), 0, "ready")]}):
            with self.subTest(change=change):
                reply = self.plugin.sync(self.path, {**base, **change})
                self.assertEqual(reply, {"protocol": 1, "error": "invalid"})
        self.assertEqual(self.request()["changes"], [])

    def test_each_store_gets_its_own_id(self):
        other = self.plugin.sync(
            self.directory / "other.sqlite3",
            {"protocol": 1, "server": None, "since": 0, "ops": []},
        )
        self.assertNotEqual(other["server"], self.server)


class WriteTest(StoreCase):
    def test_accepted_write_is_acked_and_listed(self):
        reply = self.request(ops=[write(1, key(1), 0, "ready")])
        self.assert_reply(reply)
        record = {"key": key(1), "seq": 1, "value": "ready", "op": op_id(1)}
        self.assertEqual(
            reply["acks"], [{"id": op_id(1), "status": "ok", "record": record}]
        )
        self.assertEqual(reply["changes"], [record])
        self.assertEqual(reply["cursor"], 1)
        self.assertFalse(reply["more"])
        self.assertEqual(self.request()["changes"], [record])

    def test_empty_poll_at_the_cursor_returns_nothing(self):
        self.request(ops=[write(1, key(1), 0, "ready")])
        reply = self.request(since=1)
        self.assert_reply(reply)
        self.assertEqual(
            (reply["cursor"], reply["changes"], reply["acks"], reply["more"]),
            (1, [], [], False),
        )

    def test_sequence_advances_once_per_accepted_write(self):
        reply = self.request(
            ops=[
                write(1, key(1), 0, "ready"),
                write(2, key(2), 7, "ready"),
                write(3, key(3), 0, "past"),
            ]
        )
        self.assertEqual(
            [ack["status"] for ack in reply["acks"]], ["ok", "conflict", "ok"]
        )
        self.assertEqual([change["seq"] for change in reply["changes"]], [1, 2])
        self.assertEqual(reply["cursor"], 2)

    def test_only_the_latest_record_per_key_is_kept(self):
        self.request(ops=[write(1, key(1), 0, "ready")])
        self.request(ops=[write(2, key(1), 1, "past")])
        self.request(ops=[write(3, key(1), 2, "ready")])
        self.assertEqual(
            self.request()["changes"],
            [{"key": key(1), "seq": 3, "value": "ready", "op": op_id(3)}],
        )

    def test_order_is_stored_under_the_reserved_key(self):
        order = [key(3), key(1), key(2)]
        reply = self.request(ops=[write(1, "order", 0, order)])
        record = {"key": "order", "seq": 1, "value": order, "op": op_id(1)}
        self.assertEqual(reply["acks"][0]["record"], record)
        self.assertEqual(self.request()["changes"], [record])

    def test_stale_base_conflicts_with_the_current_record(self):
        self.request(ops=[write(1, key(1), 0, "ready")])
        reply = self.request(since=1, ops=[write(2, key(1), 0, "past")])
        self.assert_reply(reply)
        record = {"key": key(1), "seq": 1, "value": "ready", "op": op_id(1)}
        self.assertEqual(
            reply["acks"], [{"id": op_id(2), "status": "conflict", "record": record}]
        )
        self.assertEqual(reply["changes"], [])
        self.assertEqual(reply["cursor"], 1)
        self.assertEqual(self.request()["changes"], [record])

    def test_conflict_on_a_missing_record_reports_null(self):
        reply = self.request(ops=[write(1, key(1), 4, "ready")])
        self.assertEqual(
            reply["acks"], [{"id": op_id(1), "status": "conflict", "record": None}]
        )
        self.assertEqual(reply["cursor"], 0)

    def test_retry_is_idempotent_regardless_of_base(self):
        first = self.request(ops=[write(1, key(1), 0, "ready")])
        for base in (0, 1, 9):
            with self.subTest(base=base):
                retry = self.request(since=1, ops=[write(1, key(1), base, "ready")])
                self.assertEqual(retry["acks"], first["acks"])
                self.assertEqual(retry["changes"], [])
                self.assertEqual(retry["cursor"], 1)

    def test_retry_of_an_order_write_is_idempotent(self):
        order = [key(1), key(2)]
        first = self.request(ops=[write(1, "order", 0, order)])
        retry = self.request(since=1, ops=[write(1, "order", 0, list(order))])
        self.assertEqual(retry["acks"], first["acks"])
        self.assertEqual(retry["cursor"], 1)

    def test_superseded_retry_conflicts_instead_of_overwriting(self):
        self.request(ops=[write(1, key(1), 0, "ready")])
        self.request(ops=[write(2, key(1), 1, "past")])
        retry = self.request(since=2, ops=[write(1, key(1), 0, "ready")])
        record = {"key": key(1), "seq": 2, "value": "past", "op": op_id(2)}
        self.assertEqual(
            retry["acks"], [{"id": op_id(1), "status": "conflict", "record": record}]
        )
        self.assertEqual(self.request()["changes"], [record])

    def test_op_id_reused_for_another_value_or_key_is_rejected(self):
        self.request(ops=[write(1, key(1), 0, "ready")])
        reused = (write(1, key(1), 1, "past"), write(1, key(2), 0, "ready"))
        for op in reused:
            with self.subTest(op=op):
                # The leading valid op must not survive the rejected request.
                reply = self.request(ops=[write(5, key(5), 0, "ready"), op])
                self.assertEqual(reply, {"protocol": 1, "error": "op_reused"})
        self.assertEqual(
            self.request()["changes"],
            [{"key": key(1), "seq": 1, "value": "ready", "op": op_id(1)}],
        )


class PagingTest(StoreCase):
    def test_changes_are_paged_in_strictly_increasing_order(self):
        for start in range(0, 150, 30):
            reply = self.request(
                ops=[write(n, key(n), 0, "ready") for n in range(start, start + 30)]
            )
            self.assertTrue(all(ack["status"] == "ok" for ack in reply["acks"]))

        first = self.request()
        self.assertEqual([c["seq"] for c in first["changes"]], list(range(1, 101)))
        self.assertEqual(first["cursor"], 100)
        self.assertTrue(first["more"])

        second = self.request(since=first["cursor"])
        self.assertEqual([c["seq"] for c in second["changes"]], list(range(101, 151)))
        self.assertEqual(second["cursor"], 150)
        self.assertFalse(second["more"])

        last = self.request(since=second["cursor"])
        self.assertEqual((last["changes"], last["cursor"]), ([], 150))

    def test_exactly_one_page_reports_no_more(self):
        for start in range(0, 100, 25):
            self.request(
                ops=[write(n, key(n), 0, "past") for n in range(start, start + 25)]
            )
        reply = self.request()
        self.assertEqual(len(reply["changes"]), 100)
        self.assertFalse(reply["more"])

    def test_rewritten_keys_appear_once_at_their_latest_sequence(self):
        self.request(ops=[write(1, key(1), 0, "ready"), write(2, key(2), 0, "ready")])
        self.request(ops=[write(3, key(1), 1, "past")])
        self.assertEqual(
            [(c["key"], c["seq"]) for c in self.request()["changes"]],
            [(key(2), 2), (key(1), 3)],
        )
        self.assertEqual(
            [(c["key"], c["seq"]) for c in self.request(since=2)["changes"]],
            [(key(1), 3)],
        )


class RejectionTest(StoreCase):
    def test_invalid_requests_are_rejected_without_writes(self):
        good = write(1, key(1), 0, "ready")
        order = write(2, "order", 0, [key(1)])

        def params(**changes):
            return {
                "protocol": 1,
                "server": self.server,
                "since": 0,
                "ops": [],
                **changes,
            }

        def missing(field):
            request = params()
            del request[field]
            return request

        cases = {
            "not a dict": [params()],
            "none": None,
            "missing protocol": missing("protocol"),
            "missing server": missing("server"),
            "missing since": missing("since"),
            "missing ops": missing("ops"),
            "path field": params(path="/tmp/other.sqlite3"),
            "protocol 2": params(protocol=2),
            "protocol bool": params(protocol=True),
            "protocol float": params(protocol=1.0),
            "protocol string": params(protocol="1"),
            "server empty": params(server=""),
            "server uppercase": params(server="A" * 32),
            "server short": params(server="a" * 31),
            "server long": params(server="a" * 33),
            "server newline": params(server="a" * 32 + "\n"),
            "server number": params(server=0),
            "since negative": params(since=-1),
            "since bool": params(since=False),
            "since float": params(since=0.0),
            "since string": params(since="0"),
            "since null": params(since=None),
            "since too large": params(since=2**63),
            "ops null": params(ops=None),
            "ops dict": params(ops={}),
            "ops tuple": params(ops=(good,)),
            "too many ops": params(
                ops=[write(n, key(n), 0, "ready") for n in range(33)]
            ),
            "op not a dict": params(ops=["ready"]),
            "op missing value": params(ops=[{"id": op_id(1), "key": key(1), "base": 0}]),
            "op extra field": params(ops=[{**good, "at": 1}]),
            "id short": params(ops=[{**good, "id": "a" * 31}]),
            "id uppercase": params(ops=[{**good, "id": "A" * 32}]),
            "id number": params(ops=[{**good, "id": 1}]),
            "key short": params(ops=[{**good, "key": "a" * 63}]),
            "key uppercase": params(ops=[{**good, "key": "A" * 64}]),
            "key not hex": params(ops=[{**good, "key": "g" * 64}]),
            "key path": params(ops=[{**good, "key": "../sync"}]),
            "key list": params(ops=[{**good, "key": [key(1)]}]),
            "base negative": params(ops=[{**good, "base": -1}]),
            "base bool": params(ops=[{**good, "base": False}]),
            "base float": params(ops=[{**good, "base": 0.0}]),
            "base too large": params(ops=[{**good, "base": 2**63}]),
            "value unknown": params(ops=[{**good, "value": "done"}]),
            "value number": params(ops=[{**good, "value": 1}]),
            "value null": params(ops=[{**good, "value": None}]),
            "value bool": params(ops=[{**good, "value": True}]),
            "value list on a turn": params(ops=[{**good, "value": [key(1)]}]),
            "order decision": params(ops=[{**order, "value": "ready"}]),
            "order empty": params(ops=[{**order, "value": []}]),
            "order too long": params(
                ops=[{**order, "value": [key(n) for n in range(129)]}]
            ),
            "order duplicate": params(ops=[{**order, "value": [key(1), key(1)]}]),
            "order bad id": params(ops=[{**order, "value": [key(1), "x"]}]),
            "order nested": params(ops=[{**order, "value": [[key(1)]]}]),
            "duplicate op id": params(ops=[good, {**good, "key": key(2)}]),
            "duplicate key": params(ops=[good, {**good, "id": op_id(2)}]),
            "valid op before invalid": params(ops=[good, {**order, "value": []}]),
        }
        for name, request in cases.items():
            with self.subTest(name):
                self.assertEqual(
                    self.plugin.sync(self.path, request),
                    {"protocol": 1, "error": "invalid"},
                )
        reply = self.request()
        self.assertEqual((reply["cursor"], reply["changes"]), (0, []))

    def test_limits_are_inclusive(self):
        reply = self.request(
            ops=[write(n, key(n), 0, "ready") for n in range(31)]
            + [write(99, "order", 0, [key(n) for n in range(128)])]
        )
        self.assertEqual(len(reply["acks"]), 32)
        self.assertTrue(all(ack["status"] == "ok" for ack in reply["acks"]))

    def test_wrong_server_is_reported_without_writes(self):
        self.request(ops=[write(1, key(1), 0, "ready")])
        other = "0" * 32 if self.server != "0" * 32 else "1" * 32
        reply = self.request(server=other, ops=[write(2, key(2), 0, "ready")])
        self.assertEqual(reply, {"protocol": 1, "error": "server_changed"})
        self.assertEqual(
            self.request(server=other), {"protocol": 1, "error": "server_changed"}
        )
        self.assertEqual(len(self.request()["changes"]), 1)

    def test_since_beyond_the_cursor_is_a_rollback_without_writes(self):
        self.request(ops=[write(1, key(1), 0, "ready")])
        self.assertEqual(self.request(since=2), {"protocol": 1, "error": "rollback"})
        reply = self.request(since=2, ops=[write(2, key(2), 0, "ready")])
        self.assertEqual(reply, {"protocol": 1, "error": "rollback"})
        self.assertEqual(len(self.request()["changes"]), 1)

    def test_full_store_rejects_new_keys_explicitly(self):
        with mock.patch.object(self.plugin, "MAX_RECORDS", 2):
            self.request(ops=[write(1, key(1), 0, "ready")])
            reply = self.request(
                ops=[write(2, key(2), 0, "ready"), write(3, key(3), 0, "ready")]
            )
            self.assertEqual(reply, {"protocol": 1, "error": "full"})
            self.assertEqual(len(self.request()["changes"]), 1)

            filled = self.request(ops=[write(2, key(2), 0, "ready")])
            self.assertEqual(filled["acks"][0]["status"], "ok")
            self.assertEqual(
                self.request(ops=[write(3, key(3), 0, "ready")]),
                {"protocol": 1, "error": "full"},
            )

            # Existing records stay writable and nothing is evicted.
            updated = self.request(ops=[write(4, key(1), 1, "past")])
            self.assertEqual(updated["acks"][0]["status"], "ok")
            self.assertEqual(
                sorted(change["key"] for change in self.request()["changes"]),
                [key(1), key(2)],
            )


class PersistenceTest(StoreCase):
    def test_state_survives_a_restart(self):
        self.request(ops=[write(1, key(1), 0, "ready")])
        self.request(ops=[write(2, "order", 0, [key(1)])])
        before = self.request()

        self.plugin = load_plugin()
        self.assertEqual(self.discover()["server"], self.server)
        self.assertEqual(self.request(), before)
        reply = self.request(since=2, ops=[write(3, key(1), 1, "past")])
        self.assertEqual(reply["acks"][0]["record"]["seq"], 3)

    def test_polls_leave_the_file_untouched(self):
        self.request(ops=[write(1, key(1), 0, "ready")])

        def snapshot():
            return (
                self.path.read_bytes(),
                self.path.stat().st_mtime_ns,
                sorted(os.listdir(self.directory)),
            )

        before = snapshot()
        self.discover()
        self.request()
        self.request(since=1)
        self.request(since=5)
        self.request(server="f" * 32 if self.server != "f" * 32 else "e" * 32)
        self.assertEqual(snapshot(), before)
        self.assertEqual(before[2], ["sync.sqlite3"])

    def test_store_file_is_owner_only(self):
        self.assertEqual(stat.S_IMODE(self.path.stat().st_mode), 0o600)


class ConcurrencyTest(StoreCase):
    def run_threads(self, count, target):
        results = [None] * count
        barrier = threading.Barrier(count)

        def run(index):
            barrier.wait()
            try:
                results[index] = target(index)
            except Exception as error:  # surfaced by the assertions below
                results[index] = error

        threads = [threading.Thread(target=run, args=(n,)) for n in range(count)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        for result in results:
            self.assertIsInstance(result, dict, result)
        return results

    def test_first_requests_agree_on_one_server_id(self):
        path = self.directory / "fresh.sqlite3"
        replies = self.run_threads(
            8,
            lambda _: self.plugin.sync(
                path, {"protocol": 1, "server": None, "since": 0, "ops": []}
            ),
        )
        self.assertEqual(len({reply["server"] for reply in replies}), 1)

    def test_parallel_writes_to_distinct_keys_get_unique_sequences(self):
        replies = self.run_threads(
            12, lambda n: self.request(ops=[write(n, key(n), 0, "ready")])
        )
        records = [reply["acks"][0]["record"] for reply in replies]
        self.assertTrue(all(reply["acks"][0]["status"] == "ok" for reply in replies))
        self.assertEqual(sorted(r["seq"] for r in records), list(range(1, 13)))
        final = self.request()
        self.assertEqual([c["seq"] for c in final["changes"]], list(range(1, 13)))
        self.assertEqual(final["cursor"], 12)

    def test_only_one_writer_wins_a_race_for_the_same_key(self):
        replies = self.run_threads(
            12,
            lambda n: self.request(
                ops=[write(n, key(1), 0, "ready" if n % 2 else "past")]
            ),
        )
        acks = [reply["acks"][0] for reply in replies]
        winners = [ack for ack in acks if ack["status"] == "ok"]
        self.assertEqual(len(winners), 1)
        self.assertEqual(sum(ack["status"] == "conflict" for ack in acks), 11)
        for ack in acks:
            self.assertEqual(ack["record"], winners[0]["record"])
        final = self.request()
        self.assertEqual(final["changes"], [winners[0]["record"]])
        self.assertEqual(final["cursor"], 1)

    def test_readers_and_writers_interleave(self):
        def work(n):
            if n % 2:
                return self.request()
            return self.request(ops=[write(n, key(n), 0, "past")])

        replies = self.run_threads(12, work)
        for reply in replies:
            seqs = [change["seq"] for change in reply["changes"]]
            self.assertEqual(seqs, sorted(set(seqs)))
        self.assertEqual(self.request()["cursor"], 6)


class Context:
    def __init__(self):
        self.rpcs = {}

    def register_rpc(self, name, handler):
        self.rpcs[name] = handler


class RegistrationTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.home = Path(directory.name) / "profile"
        self.home.mkdir()

        config = types.ModuleType("hermes_cli.config")
        config.get_hermes_home = lambda: self.home
        package = types.ModuleType("hermes_cli")
        package.config = config
        modules = mock.patch.dict(
            sys.modules, {"hermes_cli": package, "hermes_cli.config": config}
        )
        modules.start()
        self.addCleanup(modules.stop)

        self.store = self.home / "plugin-data" / "hermes-activity"
        self.discovery = {"protocol": 1, "server": None, "since": 0, "ops": []}

    def register(self):
        context = Context()
        load_plugin().register(context)
        return context

    def test_registers_one_sync_rpc(self):
        context = self.register()
        self.assertEqual(list(context.rpcs), ["sync"])

    def test_store_lives_in_the_profile_with_private_modes(self):
        handler = self.register().rpcs["sync"]
        self.assertEqual(stat.S_IMODE(self.store.stat().st_mode), 0o700)

        reply = handler(self.discovery)
        self.assertRegex(reply["server"], r"\A[0-9a-f]{32}\Z")
        database = self.store / "sync.sqlite3"
        self.assertEqual(stat.S_IMODE(database.stat().st_mode), 0o600)
        self.assertEqual(os.listdir(self.store), ["sync.sqlite3"])
        self.assertEqual(os.listdir(self.home), ["plugin-data"])
        self.assertEqual(os.listdir(self.home / "plugin-data"), ["hermes-activity"])

    def test_path_is_bound_at_registration(self):
        handler = self.register().rpcs["sync"]
        first_home = self.home
        self.home = first_home.parent / "elsewhere"
        handler(self.discovery)
        self.assertTrue((first_home / "plugin-data" / "hermes-activity").is_dir())
        self.assertFalse(self.home.exists())

    def test_handler_accepts_profile_calls_and_extra_keywords(self):
        handler = self.register().rpcs["sync"]
        server = handler(self.discovery, session_id=None)["server"]
        reply = handler(
            {
                "protocol": 1,
                "server": server,
                "since": 0,
                "ops": [write(1, key(1), 0, "ready")],
            },
            session_id=None,
            request_id="ignored",
        )
        self.assertEqual(reply["acks"][0]["status"], "ok")
        self.assertEqual(reply["cursor"], 1)

    def test_session_scoped_calls_are_rejected_without_writes(self):
        handler = self.register().rpcs["sync"]
        server = handler(self.discovery)["server"]
        request = {
            "protocol": 1,
            "server": server,
            "since": 0,
            "ops": [write(1, key(1), 0, "ready")],
        }
        for session_id in ("session-1", "", 0):
            with self.subTest(session_id=session_id):
                self.assertEqual(
                    handler(request, session_id=session_id),
                    {"protocol": 1, "error": "invalid"},
                )
        self.assertEqual(handler({**request, "ops": []})["changes"], [])

    def test_state_survives_reregistration(self):
        handler = self.register().rpcs["sync"]
        server = handler(self.discovery)["server"]
        handler(
            {
                "protocol": 1,
                "server": server,
                "since": 0,
                "ops": [write(1, key(1), 0, "past")],
            }
        )
        restarted = self.register().rpcs["sync"]
        self.assertEqual(restarted(self.discovery)["server"], server)
        reply = restarted({"protocol": 1, "server": server, "since": 0, "ops": []})
        self.assertEqual(
            reply["changes"],
            [{"key": key(1), "seq": 1, "value": "past", "op": op_id(1)}],
        )

    def test_storage_failure_is_reported_not_raised(self):
        handler = self.register().rpcs["sync"]
        (self.store / "sync.sqlite3").write_bytes(b"not a database" * 100)
        with self.assertLogs(level="ERROR"):
            reply = handler(self.discovery)
        self.assertEqual(reply, {"protocol": 1, "error": "unavailable"})


class ManifestTest(unittest.TestCase):
    def test_manifest_names_the_plugin_and_version(self):
        manifest = (ROOT / "plugin.yaml").read_text(encoding="utf-8")
        self.assertTrue(re.search(r"^name: hermes-activity$", manifest, re.M))
        self.assertTrue(re.search(r"^version: 0\.2\.0$", manifest, re.M))


if __name__ == "__main__":
    unittest.main()
