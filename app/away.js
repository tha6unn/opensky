// Lets a person start tasks from the folder while they're away from the
// computer. They turn it on here first. Then the program that wrote a task can
// pass on their answer as one small file. Opensky can't tell who wrote it.
const fs = require("node:fs");
const path = require("node:path");

const file = "answer.json";
const largest = 2000;
const longest = 8 * 3600e3;
const fresh = 10 * 60e3;

class Away {
  constructor(inbox, now = Date.now) {
    this.inbox = inbox;
    this.now = now;
    this.since = this.until = 0;
  }
  // Only in memory, so quitting ends it too.
  start() {
    if (!this.inbox.folder) return false;
    this.since = this.now();
    this.until = this.since + longest;
    this.tell();
    return true;
  }
  end() {
    if (!this.until) return false;
    this.since = this.until = 0;
    this.tell();
    return true;
  }
  get on() {
    const now = this.now();
    // A clock that was set back must not make it last longer.
    if (this.until && (now >= this.until || now < this.since)) this.end();
    return !!this.until;
  }
  tell() {
    this.inbox.write("away", {
      on: !!this.until,
      until: this.until ? new Date(this.until).toISOString() : null,
    });
  }
  // The answer that's waiting. One from before it was turned on, or an old one,
  // never counts.
  read() {
    if (!this.on) return null;
    const at = path.join(this.inbox.folder, file);
    try {
      const stat = fs.lstatSync(at);
      if (!stat.isFile()) return null;
      const age = this.now() - stat.mtimeMs;
      if (stat.size > largest || stat.mtimeMs < this.since || age > fresh)
        return (this.take(), null);
      const answer = JSON.parse(fs.readFileSync(at, "utf8"));
      const { act, name, sha256 } = answer ?? {};
      if (act === "stop") return { act };
      if (typeof name !== "string") return null;
      if (act === "carry") return { act, name };
      if (act !== "start" || typeof sha256 !== "string") return null;
      const task = this.inbox.read(name);
      // Exactly the words they approved.
      return task && task.sha256 === sha256.toLowerCase()
        ? { act, name, task }
        : null;
    } catch {
      // Missing, or still being written. An old one is removed above.
      return null;
    }
  }
  // Each answer counts once. If it can't be removed, nothing may happen.
  take() {
    try {
      fs.unlinkSync(path.join(this.inbox.folder, file));
      return true;
    } catch {
      return false;
    }
  }
}

module.exports = { Away, longest, fresh };
