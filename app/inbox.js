// Tasks another program wrote for a person to read and start. A program only
// leaves a file. Nothing here runs one, and a task is shown before it can start.
const fs = require("node:fs");
const path = require("node:path");
const { visible } = require("./controls/question");

// Distinctive, so a folder with other files in it is left alone.
const named = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,80}\.task\.txt$/u;
const largest = 8000;
// It comes first, so a task never matches a built-in command, a workflow or a
// browser command. Those skip the AI, and some of them skip the questions.
const rule =
  "Do this task on my computer. Stop and leave it to me before any password, sign-in, payment or public post.";

function inboxFolder(value) {
  return value && path.isAbsolute(value) ? path.normalize(value) : "";
}

class Inbox {
  constructor(folder) {
    this.folder = inboxFolder(folder);
  }

  read(name) {
    if (!named.test(name)) return null;
    try {
      const file = path.join(this.folder, name);
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || !stat.size || stat.size > largest) return null;
      const bytes = fs.readFileSync(file);
      if (bytes.length > largest) return null;
      const text = new TextDecoder("utf-8", { fatal: true })
        .decode(bytes)
        .replace(/\r\n?/g, "\n")
        .trim();
      return text ? { id: name, text: rule + "\n\n" + text } : null;
    } catch {
      // Gone, still being written or not text. The next look can differ.
      return null;
    }
  }

  // The first one by name, so a number in front decides the order.
  next() {
    if (!this.folder) return null;
    let names;
    try {
      names = fs.readdirSync(this.folder).sort();
    } catch {
      return null;
    }
    for (const name of names) {
      const task = this.read(name);
      if (task) return task;
    }
    return null;
  }

  // Put the file away before anything starts, so a task can never run twice.
  // It must still say what the person read.
  take(task, place) {
    if (this.read(task.id)?.text !== task.text) return false;
    try {
      const folder = path.join(this.folder, place);
      fs.mkdirSync(folder, { recursive: true });
      const from = path.join(this.folder, task.id);
      fs.renameSync(from, path.join(folder, Date.now() + " " + task.id));
      return true;
    } catch {
      return false;
    }
  }
}

// Line breaks are kept as they are. Everything else that hides is spelled out.
const shown = (text) => visible(text).replaceAll("↵\n", "\n");

// Another program wrote the task, so it can't skip the questions.
const taskReview = (request, level) =>
  request?.inbox && level === "never" ? "matters" : level;

module.exports = { Inbox, inboxFolder, shown, taskReview, rule, largest };
