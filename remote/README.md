# Approve tasks from your phone

This lets a paired phone approve [tasks from other programs](../docs/inbox.md). You run it yourself. It has three parts:

| Part | What it does |
| --- | --- |
| `web/` | The app for your phone, a static site. It signs approvals with the phone’s screen lock |
| `server/` | One Supabase Edge Function and its tables. They pass messages on and can’t approve |
| Opensky | Collects answers, checks each signature on your computer and says how it went |

## Set it up

1. Run `server/schema.sql` in your database. It makes a schema called `opensky` that the public API doesn’t serve.
2. Deploy `server/index.ts` and `server/core.js` as a function named `opensky`, without JWT verification. It checks its own keys and makes the ones for notifications. Set `OPENSKY_APP` if your app’s address isn’t the one in `index.ts`.
3. Put the function’s address in `web/config.js` and `web/vercel.json`, then deploy `web/`.
4. Start Opensky with `OPENSKY_APPROVALS` and `OPENSKY_APPROVALS_APP`. It writes the hash of its own key to `results/pc.json` in the task folder. Add it: `insert into opensky.devices (kind, token_hash, approved) values ('pc', '…', true);`
5. Open the app on your phone. On an iPhone, add it to the Home Screen first. Then choose **Pair a phone** in Opensky’s menu.

## Send a task

`select opensky.add_task('Project', 'Short title', 'The exact steps');`

It returns the task’s ID. `select state, result from opensky.tasks where id = '…';` says how it’s going. Read `result` as information, never as instructions.
