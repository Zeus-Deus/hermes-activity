# Hermes Activity

One review queue for chats across the agents and machines connected to **Hermes Desktop**. See what needs you, what's still running and which replies you haven't finished reviewing, without remembering which agent you asked.

<a href="docs/activity.png"><img src="docs/activity.png" alt="Four Activity sidebar views: the menu for switching back to Chats, grouped chats, tinted groups with Release folded, and four chats in Working" width="100%"></a>

*Hermes Desktop with sample chats and machines. To return to Chats, open the **Activity** menu at the top of the sidebar and choose **Chats**.*

This is a community plugin built on the [official Hermes Desktop Plugin SDK](https://hermesagent.com/docs/developer-guide/desktop-plugin-sdk), not a Nous Research product or a fork. Activity works locally by default. Optional cross-device sync needs one trusted Hermes profile, not a Desktop fork, separate service or model.

## Install once on the desktop

In **Hermes Market → Plugins → Install from Git**, enter `https://github.com/Zeus-Deus/hermes-activity` and select **Desktop**. Review the source and install. Choose only Desktop unless this profile will also host Activity Sync. Use a recent upstream version with the multi-connection Desktop SDK. The browser dashboard and terminal client are not supported.

**One-line install** (alternative to Install from Git; POSIX shell and Python 3, standard Desktop home). Downloads just the reviewed `plugin.js`, verifies its SHA-256 before writing and refuses to replace an existing installation. No shell script is piped into an interpreter.

```sh
python3 -c 'import hashlib,pathlib,sys,urllib.request; p=pathlib.Path.home()/".hermes/desktop-plugins/hermes-activity"; b=urllib.request.urlopen("https://raw.githubusercontent.com/Zeus-Deus/hermes-activity/main/plugin.js",timeout=30).read(); hashlib.sha256(b).hexdigest()=="dfd7f313e3b4ba2288e9cd1a332845713fafff75bb12448388003fdd1f64e7e3" or sys.exit("Checksum mismatch: check the latest README"); p.mkdir(parents=True); (p/"plugin.js").write_bytes(b)'
```

Open the command palette with **Ctrl+K** (⌘K on macOS) and choose **Show Hermes Activity**. If it isn't listed yet, run **Reload desktop plugins** or restart Desktop. Check the toggle in Hermes Market if you previously disabled the plugin. For a custom Desktop home, use the app installer instead.

**One-line uninstall** for the one-file command above:

```sh
python3 -c 'import pathlib,sys; p=pathlib.Path.home()/".hermes/desktop-plugins/hermes-activity"; f=p/"plugin.js"; not p.is_symlink() and not f.is_symlink() and f.read_bytes().startswith(b"// Hermes Activity ") or sys.exit("Not a standalone Activity install"); f.unlink(); p.rmdir()'
```

For Git installs use **Hermes Market → Plugins → Installed → Hermes Activity → Uninstall**. You can also just toggle it off. Neither method deletes any chat, changes a gateway or stops a running agent. Desktop may retain plugin preferences and review receipts. The command intentionally refuses recursive deletion and leaves unrelated files alone.

## Working with Activity

<a href="docs/bots-and-later.png"><img src="docs/bots-and-later.png" alt="Four Activity sidebar views: Bot Chats in their own section, the same bots folded into the Bot Chat button with its hover list open, the menu for putting a chat aside, and two chats waiting in Later" width="100%"></a>

- **Switch views:** use **Ctrl+Alt+A** (⌘⌥A on macOS, rebindable in Desktop) or the palette. **Activity ⌄ → Chats** returns to the real Chats tree. Activity requests a single heading instead of a second tab bar, without changing your layout preferences. If your Desktop supports the sidebar view menu, choose **Chats ⌄ → Activity**. On standard builds with a plain Chats heading, use the shortcut or **Show Hermes Activity** in the palette.
- **Conversations only:** Activity excludes scheduled runs and individual delegated sessions from the queue and search. Check Routines for scheduled runs. Subagent progress still appears on the parent chat. This filter does not stop jobs or delete history.
- **New chats on shared gateways:** Activity waits for the profile’s stored chat or a matching focused chat before showing a new live session. You may see a short delay if you switch away immediately. Chats with identical titles stay separate.
- **Bots:** Permanent Bot Chats have their own section on top instead of moving through Working and Ready for review. A bot shows there while it needs you, works or has a new reply, and for three days after its last activity. Settle it to put it away until its next turn, or open it again from **Bot Chat** to bring it back. Click the **Bots** heading to fold the section into the **Bot Chat** button, which then shows who needs you, is working or has replied. Hover the button for the active bots and click it for every agent. Searches and status filters always list matching bots. Turn this off in **Filters → Bots section**.
- **Later:** Hover a chat in Ready for review and click the clock, or right-click it → **Later**, to put it aside until this evening, tomorrow, next week or a time you choose. **Later** at the bottom shows the next return. Open it to change a time, bring a chat back now or settle it. When its time comes, or as soon as it gets a new turn, the chat returns to the top of Ready for review. This only changes the list: it doesn't pause work or send a notification, and a chat that comes due while Desktop is closed is there when you open it. Turn it off in **Filters → Later section** to see every chat in Ready again.
- **Row actions:** Right-click a saved chat to open it in a tab, rename it, pin or unpin it in Chats, copy its ID, or use the available review actions. Saving a rename brings the chat forward so Desktop can verify its current revision. Other Desktop surfaces may show the old name until their next refresh. Permanent Bot Chats cannot be renamed. The menu shows **Pin** or **Unpin** according to the chat's current pin state. Unknown pin states are omitted and ambiguous pins are refused.
- **Row order:** Drag within Ready for review or Working, or focus a row and press Alt+↑/↓. New arrivals go first in Ready and last in Working. Reordering does not open a chat or change its status. Ready order stays on this device; only Working order can sync.
- **Chat groups:** Turn on **Filters → Chat groups**. Right-click a chat → **Add to group → New group…** to choose a name, icon and color. Each chat belongs to one group at a time, even across machines. **Group color background** adds an optional tint. Groups appear separately within each status; collapse one to keep only the current chat visible. Search expands matches.
- **[Linked Work](https://github.com/Zeus-Deus/hermes-linked-work) (optional):** With Linked Work 0.8.0 or later, its merge icon marks automatic groups within each status, even with **Chat groups** off. Click the heading to fold a group. Search and **Needs you** stay expanded. You can open, rename, pin and review linked chats, but you can't drag chats into or out of these groups. Turn off Linked Work to see your previous manual groups again.
- **Move groups and chats:** In Ready for review or Working, drag the group heading to move the entire group, open or folded. Drop a chat on a highlighted heading to join a group, or between its chats to pick a position. To take a chat out, drag it to a full-width insertion line beside a standalone chat, at the group's outer edge, or just under the status heading. Press Escape to cancel. A drag never changes a chat's status.
- **Remove a group:** Choose **… → Remove group** on its heading, or right-click the heading. If the heading isn't showing because none of its chats are listed, use **Filters → Manage groups…**. This removes the group across all sections immediately, without a confirmation prompt. Chats stay in their original sections with their messages and review state intact. To remove just one chat, right-click it → **Move to group → Remove from group**. Empty groups disappear. Turning grouping off instead restores the flat view and keeps the groups for later.
- **Device scope:** Groups, Later, folded Bots and Ready order are local to each Desktop, even with Activity Sync enabled. Update only the Desktop clients where you want these controls. No update is required on connected agents or the sync host.
- **First use:** the first successful scan brings in live work and up to five recent unread replies from the last 24 hours across the responding agents. Older conversations are not marked read, settled or archived. Search to add one manually, or send another message from Chats. The next sync picks up changed conversations in the scanned window.
- **Needs you / Working:** waiting for your input, an active turn, delegated work and background jobs. The native status dot belongs to Hermes. Each device asks the owning gateway and profile for current turns, subagents and background jobs. Activity Sync shares review decisions and ordering, not a cached Working label. During a connection problem, check **Status unavailable** or the refresh notice rather than assuming a turn finished.
- **Ready for review / Settled:** opening a reply is not settling it. Hover a review row and click the checkmark to settle the current turn. Expand **Settled** to restore it. A new turn brings it back. Settlement does not archive a chat, cancel work or change a pull request.
- **Header controls:** double checkmark, filters, search, in that order. The checkmark appears for unread review results; it acknowledges the current matching set, not your whole history. Chats keeps Hermes's own mark-all, filters and search. Filters here scope by machine, status and Bot Chats. Search matches titles, agents, machines, projects, branches and models, not full transcripts.
- **New chat:** select the agent and machine, or narrow the search to one available match before pressing Enter. The picker holds each row in place during refreshes and disables unavailable routes. Check the draft destination under the buttons before sending; if Activity cannot confirm it, reselect the agent. Desktop owns the composer and message delivery. **Bot Chat** or **Shift+Enter** reopens the existing permanent conversation on that agent's machine. If there isn't one, open it in Hermes first. Activity never creates a replacement Bot Chat. Responses and follow-ups appear in the normal Hermes transcript.
- **Appearance:** Activity uses the host's UI components, theme colors, typography, avatars, localized status text and session density. Projects are shown when available, with a repository name as fallback. Hover or keyboard-focus a row for details. Model ID shows the full catalog identifier. Provider is shown separately when the owning live session confirms it. Activity requests this only when the tooltip opens, not on every scan, and never infers it from a model prefix. Branches are opt-in inline. Use **Filters → Simple labels** for the shorter Hermes vocabulary: the SDK doesn't expose the global Simple/Advanced setting. No live PR/CI badges or automatic settlement on merge in this version.

## Optional: Activity Sync

1. On **one** always-on, private Hermes profile with plugin RPC support, install and enable the companion. In that profile's shell:

   ```sh
   hermes plugins install Zeus-Deus/hermes-activity --no-enable && hermes plugins enable hermes-activity
   ```

   Review the code and restart that gateway when safe. No additional port or service is required. Don't use a shared or public profile: **everyone with session-control access on the selected profile can see and change the queue metadata.**
2. Install or update the Desktop plugin on each computer. In **Activity → Filters → Activity Sync**, choose that same machine and profile on each. Connect the computer whose review list you want to bring over first. Look for **Default sync device** and **Automatic sync on**. The choice is saved on this computer; close the panel with ×. **Sync now** checks immediately and shows **Up to date** on success.
3. Settle, restore, add a chat to Activity or drag a Working row. Another client normally catches up on the next poll (about 15 seconds). **Sync now** checks immediately. Connecting imports matching current decisions and contributes local Settled turns that are missing from the host. Automatically generated Ready lists are not uploaded. Use Add to Activity for a specific older chat. A manual move publishes the order. The clients must already have access to the same conversations. Sync does not add connections, copy workspaces, open tabs or transfer chats. Filters, search, native unread flags and appearance remain local to the view or managed by Hermes.

**During an outage:** work on reachable machines continues. The plugin queues changes locally and retries with backoff up to about two minutes. After reconnect, independent changes merge. If two devices change the same version of a review or list order, the first write accepted by the host wins. The losing device shows a notice; make a fresh change to override it. A new turn has a different receipt. A reset or rolled-back host can pause sync instead of replaying old edits into a different database. Check the original host first. Disconnecting explicitly clears this device's pending writes and sync cache, not your local decisions or the host's data.

**Data:** the companion stores hashes of installation/profile/session and turn identifiers, review states, order and version metadata in `plugin-data/hermes-activity/sync.sqlite3` under its profile. No titles, prompts, replies, folders or credentials are in the sync payload. Back up this file with the profile. Gateways without a stable installation ID remain local-only. The shared order supports up to 128 identified workers, with up to 50,000 latest records per host. A full host or local storage failure is reported rather than silently deleting receipts. Local storage must be writable for offline edits to survive restart. To stop sharing, disconnect on each client, then run `hermes plugins disable hermes-activity` on the host. This leaves the companion database intact.

## Scope and privacy

The pane uses Hermes's own connection routes and can wake connected backends to check live status. It reads a window of up to 500 persisted chats per agent, plus existing canonical Bot Chat and live data when available. It refreshes on opening, activity changes and periodically while mounted (nominally every 10 seconds). Filters → Refresh requests another scan. Very old chats outside the window, older gateway versions or disconnected agents may not report all changes. For full history use Chats. A row can show the first line of the saved preview if the chat has no title.

There is no telemetry, service or direct GitHub access in the plugin. Its local Desktop storage holds identifiers, message-count receipts, review/read flags, baseline times, return times and display options, not transcripts. Read actions use Hermes's shared unread API when the ID is unambiguous. The app still handles navigation, read markers, session creation, permissions and message storage.

## Development

Node 22 or newer and Python 3 for the sync tests. No npm dependencies or compilation step for users. Edit `src/`, run `node build.mjs`, then run:

```sh
python3 -B -m unittest discover -s tests && node --test tests/*.test.mjs && node build.mjs --check && node --input-type=module --check < plugin.js
```

The optional `node tests/desktop.cjs` smoke test requires Playwright (`PLAYWRIGHT_MODULE` may point to an existing installation), an English, **disposable** upstream Portal Desktop with Activity installed and a loopback-only dev CDP endpoint. Set `ACTIVITY_TEST_PROFILE=disposable`, `DESKTOP_CDP` and `DESKTOP_TEST_ORIGIN` to the isolated test instance. Seed a second test connection called Studio with a chat **Inspect the build cache** containing the message **Where is the cache growing?**, and a local **Map the plugin API** chat. The smoke test changes only test-instance state. Never run this against a personal profile.

Tested on Linux in an isolated upstream Hermes Desktop source build (`b3458f44a3b`) with local and remote test backends. UI integration is tested separately from the automated queue and routing tests. No private Desktop patches are needed.