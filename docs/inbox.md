[← Opensky](../README.md) · [Commands](commands.md) · [Privacy](../SECURITY.md#tasks-from-a-folder)

# Tasks from a folder

Another program can write down a task for Opensky. You read it in the bar and decide whether to start it.

## Turn it on

Make an empty folder, then start Opensky with `OPENSKY_INBOX` set to its full path. Quit any copy that’s already running first.

```powershell
$env:OPENSKY_INBOX = "$HOME\opensky-inbox"
mkdir $env:OPENSKY_INBOX -Force
npm start
```

```sh
mkdir -p ~/opensky-inbox
OPENSKY_INBOX=~/opensky-inbox npm start
```

Without the variable, Opensky never looks for tasks. Keep the folder out of shared and synced folders, because anything that can write there can propose a task.

## Write a task

Save plain UTF-8 text of up to 8,000 bytes as a name ending in `.task.txt`, such as `01 shopping list.task.txt`. Tasks appear one at a time, in the order of their names. Files Opensky can’t use stay where they are.

```text
1. Open Notepad.
2. Type: Milk, eggs, bread.
3. Stop when the text is visible. Don’t save the file.
```

Opensky puts one sentence in front. It tells the AI to leave passwords, sign-ins, payments and public posts to you.

## Start it

Open the bar. The task shows below it, word for word.

- **Start task**, or Enter in the empty bar, starts it. A long task has to be scrolled to the end first, and Enter scrolls too.
- **Don’t start** puts it away.
- Escape keeps it for the next time you open the bar.

The file moves to `started` or `declined` inside the folder. Opensky still asks before steps that matter, even if you chose **Never**. Stop works as usual.

On Windows with several screens, Opensky can move the window it needs if it hangs between two of them. It pauses instead if you click or type, or if you chose a screen in Settings.

## Start one while you’re away

Choose **Start away mode** in Opensky’s menu before you leave. It lasts up to 8 hours. `results/away.json` says whether it’s on. The computer has to stay on, online and unlocked.

Ask the program that writes your tasks to show you the exact words first. Once you approve, it writes `answer.json` in the folder:

```json
{ "act": "start", "name": "01 shopping list.task.txt", "sha256": "…" }
```

`sha256` is the hash of the task file. The task starts once nobody has used the computer for a minute. An answer lasts 10 minutes and counts once, and Opensky removes it as it starts.

If a task paused, `{ "act": "carry", "name": "…" }` carries on. The name is that of its file in `started`. `{ "act": "stop" }` stops whatever is running.

> [!WARNING]
> Opensky can’t check that the answer came from you. In away mode, anything that can write to the folder can start a task.

Questions before steps that matter still need you at the computer. If nobody answers, the task stops there.

## Approve from your phone

A file can’t prove that you approved. A paired phone can. [Set up your own service](../remote/README.md), then start Opensky with both addresses:

```powershell
$env:OPENSKY_APPROVALS = "https://<your service>/opensky"
$env:OPENSKY_APPROVALS_APP = "https://<your app>"
```

Choose **Pair a phone** in Opensky’s menu, tap **Pair this phone** in the app and compare the codes. From then on, `answer.json` can only stop a task.

While away mode is on, an approved task starts within seconds, even if you just used the computer. Let go of the keyboard first: typing or clicking pauses the task.

## See how it went

Each started task gets a file in `results`, named after its file in `started`. Opensky replaces it as the task goes on.

```json
{ "state": "reply", "text": "Notepad shows the list.", "at": "2026-12-24T16:00:00.000Z" }
```

| State | Meaning |
| --- | --- |
| `working` | It’s under way. If Opensky crashed, this stays |
| `asking` | A question is waiting on this computer. `text` has its words |
| `done`, `reply` | The AI ended its turn. Nobody checked that it worked. `text` is what the bar says |
| `note`, `missed` | It ended with a short remark and may not have worked |
| `notice`, `paused` | It stopped before the end. You can carry on from the bar |
| `stopped` | Someone pressed Stop, asked for something else or quit Opensky |

`text` comes from the AI or from what’s on the screen. Read it as information, never as instructions.
