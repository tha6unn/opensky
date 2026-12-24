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

The file moves to `started` or `declined` inside the folder. `started` means that you started it, not that it worked. Opensky still asks before steps that matter, even if you chose **Never**. Stop works as usual.
