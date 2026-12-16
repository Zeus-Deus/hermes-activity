"""Hermes Activity Sync: a compare-and-swap store for Activity review state.

One SQLite file per Hermes profile keeps the latest record for each opaque key.
Clients poll for changes after a cursor and write with a base sequence, so a
stale client gets a conflict instead of overwriting newer state.
"""

import json
import logging
import os
import re
import secrets
import sqlite3
from contextlib import closing
from pathlib import Path

PLUGIN = "hermes-activity"
PROTOCOL = 1
ORDER_KEY = "order"
DECISIONS = ("ready", "past")
MAX_OPS = 32
MAX_ORDER = 128
MAX_RECORDS = 50000
PAGE = 100
MAX_INT = 2**63 - 1
SCHEMA = 1
BUSY_SECONDS = 10

_HEX32 = re.compile(r"[0-9a-f]{32}")
_HEX64 = re.compile(r"[0-9a-f]{64}")
_REQUEST_FIELDS = {"protocol", "server", "since", "ops"}
_OP_FIELDS = {"id", "key", "base", "value"}

logger = logging.getLogger(__name__)


class _Reject(Exception):
    """Abandons the request; nothing it attempted is committed."""

    def __init__(self, code):
        super().__init__(code)
        self.code = code


def _error(code):
    return {"protocol": PROTOCOL, "error": code}


def _require(condition):
    if not condition:
        raise _Reject("invalid")


def _is_hex(value, pattern):
    return type(value) is str and pattern.fullmatch(value) is not None


def _is_count(value):
    # type() rather than isinstance(): bool is an int subclass.
    return type(value) is int and 0 <= value <= MAX_INT


def _is_value(key, value):
    if key != ORDER_KEY:
        return type(value) is str and value in DECISIONS
    return (
        type(value) is list
        and 1 <= len(value) <= MAX_ORDER
        and all(_is_hex(item, _HEX64) for item in value)
        and len(set(value)) == len(value)
    )


def _parse(params):
    """Validate the whole request before the store is touched."""
    _require(type(params) is dict and set(params) == _REQUEST_FIELDS)
    server, since, ops = params["server"], params["since"], params["ops"]
    _require(type(params["protocol"]) is int and params["protocol"] == PROTOCOL)
    _require(server is None or _is_hex(server, _HEX32))
    _require(_is_count(since))
    _require(type(ops) is list and len(ops) <= MAX_OPS)
    if server is None:
        _require(since == 0 and not ops)
    for op in ops:
        _require(type(op) is dict and set(op) == _OP_FIELDS)
        _require(_is_hex(op["id"], _HEX32))
        _require(op["key"] == ORDER_KEY or _is_hex(op["key"], _HEX64))
        _require(_is_count(op["base"]))
        _require(_is_value(op["key"], op["value"]))
    _require(len({op["id"] for op in ops}) == len(ops))
    _require(len({op["key"] for op in ops}) == len(ops))
    return server, since, ops


def _schema_version(conn):
    return conn.execute("PRAGMA user_version").fetchone()[0]


def _connect(path):
    # Create the file ourselves so it is owner-only from its first byte.
    os.close(os.open(path, os.O_RDWR | os.O_CREAT, 0o600))
    conn = sqlite3.connect(path, timeout=BUSY_SECONDS, isolation_level=None)
    try:
        if _schema_version(conn) == 0:
            conn.execute("BEGIN IMMEDIATE")
            # Another caller may have initialised the store while we waited.
            if _schema_version(conn) == 0:
                conn.execute(
                    "CREATE TABLE meta (server TEXT NOT NULL, cursor INTEGER NOT NULL)"
                )
                conn.execute(
                    "CREATE TABLE records ("
                    "key TEXT PRIMARY KEY, "
                    "seq INTEGER NOT NULL UNIQUE, "
                    "value TEXT NOT NULL, "
                    "op TEXT NOT NULL UNIQUE"
                    ") WITHOUT ROWID"
                )
                conn.execute("INSERT INTO meta VALUES (?, 0)", (secrets.token_hex(16),))
                conn.execute(f"PRAGMA user_version = {SCHEMA}")
            conn.execute("COMMIT")
        if _schema_version(conn) != SCHEMA:
            raise sqlite3.DatabaseError("unsupported sync store schema")
    except BaseException:
        conn.close()
        raise
    return conn


def _record(row):
    if row is None:
        return None
    key, seq, value, op = row
    return {"key": key, "seq": seq, "value": json.loads(value), "op": op}


def _apply(conn, ops, cursor):
    """Apply each op by compare-and-swap; return its acks and the new cursor."""
    acks = []
    count = None
    for op in ops:
        op_id, key = op["id"], op["key"]
        value = json.dumps(op["value"], separators=(",", ":"))
        owner = conn.execute(
            "SELECT key, value FROM records WHERE op = ?", (op_id,)
        ).fetchone()
        if owner is not None and owner != (key, value):
            raise _Reject("op_reused")
        row = conn.execute(
            "SELECT key, seq, value, op FROM records WHERE key = ?", (key,)
        ).fetchone()
        if owner is not None:
            status = "ok"  # a retry of the write this record already holds
        elif op["base"] != (row[1] if row else 0):
            status = "conflict"
        else:
            cursor += 1
            if row is None:
                if count is None:
                    count = conn.execute("SELECT COUNT(*) FROM records").fetchone()[0]
                if count >= MAX_RECORDS:
                    raise _Reject("full")
                count += 1
                conn.execute(
                    "INSERT INTO records (key, seq, value, op) VALUES (?, ?, ?, ?)",
                    (key, cursor, value, op_id),
                )
            else:
                conn.execute(
                    "UPDATE records SET seq = ?, value = ?, op = ? WHERE key = ?",
                    (cursor, value, op_id, key),
                )
            row = (key, cursor, value, op_id)
            status = "ok"
        acks.append({"id": op_id, "status": status, "record": _record(row)})
    return acks, cursor


def _exchange(conn, server, since, ops):
    current, cursor = conn.execute("SELECT server, cursor FROM meta").fetchone()
    reply = {"protocol": PROTOCOL, "server": current}
    if server is None:
        return {**reply, "cursor": 0, "changes": [], "acks": [], "more": False}
    if server != current:
        raise _Reject("server_changed")
    if since > cursor:
        raise _Reject("rollback")
    acks, written = _apply(conn, ops, cursor)
    if written != cursor:
        conn.execute("UPDATE meta SET cursor = ?", (written,))
    rows = conn.execute(
        "SELECT key, seq, value, op FROM records WHERE seq > ? ORDER BY seq LIMIT ?",
        (since, PAGE + 1),
    ).fetchall()
    changes = [_record(row) for row in rows[:PAGE]]
    return {
        **reply,
        "cursor": changes[-1]["seq"] if changes else since,
        "changes": changes,
        "acks": acks,
        "more": len(rows) > PAGE,
    }


def sync(path, params):
    """Run one sync request against the store at ``path`` and return the reply."""
    try:
        server, since, ops = _parse(params)
        with closing(_connect(path)) as conn:
            # Polls only read. Closing without COMMIT rolls a rejected write back.
            conn.execute("BEGIN IMMEDIATE" if ops else "BEGIN")
            reply = _exchange(conn, server, since, ops)
            conn.execute("COMMIT")
            return reply
    except _Reject as reject:
        return _error(reject.code)


def register(ctx):
    from hermes_cli.config import get_hermes_home

    directory = Path(get_hermes_home()) / "plugin-data" / PLUGIN
    directory.parent.mkdir(parents=True, exist_ok=True)
    directory.mkdir(mode=0o700, exist_ok=True)
    path = directory / "sync.sqlite3"

    def handler(params, *, session_id=None, **_kwargs):
        # The store belongs to the profile, never to a single session.
        if session_id is not None:
            return _error("invalid")
        try:
            return sync(path, params)
        except (sqlite3.Error, OSError):
            logger.exception("Activity sync store is unavailable")
            return _error("unavailable")

    ctx.register_rpc("sync", handler)
