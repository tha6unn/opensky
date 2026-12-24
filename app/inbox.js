// Tasks another program wrote for a person to read and start. A program only
// leaves a file. Nothing here runs one, and a task is shown before it can start.
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { visible } = require("./controls/question");

// Distinctive, so a folder with other files in it is left alone.
const named = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,80}\.task\.txt$/u;
const largest = 8000;
const longest = 4000;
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
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      return text ? { id: name, text: rule + "\n\n" + text, sha256 } : null;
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
  // It must still say what the person read. Returns the name it got.
  take(task, place) {
    if (this.read(task.id)?.text !== task.text) return "";
    try {
      const folder = path.join(this.folder, place);
      fs.mkdirSync(folder, { recursive: true });
      const from = path.join(this.folder, task.id);
      const name = Date.now() + " " + task.id;
      fs.renameSync(from, path.join(folder, name));
      return name;
    } catch {
      return "";
    }
  }

  // A task from a paired phone never waits in the folder. It's only kept with
  // the others that started.
  put(id, words) {
    const text = words.trim();
    if (!text || Buffer.byteLength(text) > largest) return null;
    try {
      const folder = path.join(this.folder, "started");
      fs.mkdirSync(folder, { recursive: true });
      const name = `${Date.now()} ${id}.task.txt`;
      fs.writeFileSync(path.join(folder, name), text, { flag: "wx" });
      return { name, text: rule + "\n\n" + text };
    } catch {
      return null;
    }
  }

  // Tell the program that wrote a task how it's going. It only gets the words
  // the bar or a question shows, never a picture. A full disk or a file that's
  // being read must not get in the way of the task.
  report(name, state, words = "") {
    return this.write(name.replace(/\.task\.txt$/, ""), {
      state,
      text: String(words).slice(0, longest),
      at: new Date().toISOString(),
    });
  }
  write(name, value) {
    const folder = path.join(this.folder, "results");
    const file = path.join(folder, name + ".json");
    const data = JSON.stringify(value);
    try {
      fs.mkdirSync(folder, { recursive: true });
      const staged = file + ".part";
      fs.writeFileSync(staged, data, { mode: 0o600 });
      fs.renameSync(staged, file);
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
