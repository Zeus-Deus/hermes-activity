# Hermes Activity

Activity is a standalone Desktop plugin. Keep the ordinary Chats pane, session lifecycle and message history owned by Hermes. Never write to the user's database, DOM, theme or gateway configuration. Persist local plugin preferences, review receipts, order and the retry queue through `ctx.storage`. The optional sync companion owns a separate profile-scoped SQLite file for opaque review and order metadata only. Never transfer chat text or connection secrets.

- `src/queue.mjs` handles the first snapshot, status and turn receipts. Add a regression test for each transition in `tests/`. Opening or marking read is not settling. A stale action must not hide a new turn.
- `src/sources.mjs` binds every read and open to an agent route. Never infer ownership from a name, fall back to the currently selected connection, or create a bot conversation. Missing data is not proof of completion.
- `src/desktop.mjs` registers the pane, command and shortcut. Use the public SDK, theme tokens and localised labels. Keep native controls in the same order as Chats.
- `node build.mjs` assembles `plugin.js` without a package manager. Keep module imports on one line; only React and the public SDK may remain in the artifact. Never edit generated output directly.

Run `node --test tests/*.test.mjs`, `node --check plugin.js` and `node build.mjs --check`. Then load the exact artifact into an isolated upstream dev Desktop, not a personal instance. See README for the UI test. Check both local and remote profiles, repeated opens, hot unload and cold restart. Use synthetic data only in captures; keep private logs and test homes outside Git.

Before publishing, review all staged files, screen pixels and commit metadata. Use a public noreply identity, no generated attribution, and no credentials, local paths or test endpoint details. Update the README checksum whenever the artifact changes. Publish only the reviewed branch when explicitly requested. Verify the public artifact matches the tested one.
