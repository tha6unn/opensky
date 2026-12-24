const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  Inbox,
  inboxFolder,
  shown,
  taskReview,
  rule,
  largest,
} = require("../app/inbox");
const { LocalCommands } = require("../app/commands");
const { isWorkflow } = require("../app/workflows");
const { learningCommand } = require("../app/workflow-learning");
const { browserCommand } = require("../app/browser-commands");
const { desktopCommand } = require("../app/diagnostics");
const { numberCommand } = require("../app/controls/numbers");
const { pointTarget } = require("../app/controls/map");

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-inbox-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (name, text) => fs.writeFileSync(path.join(dir, name), text);
  return { dir, put, inbox: new Inbox(dir) };
}

test("tasks are off without a full path to a folder", () => {
  for (const value of [undefined, "", "inbox", "./inbox"]) {
    assert.equal(inboxFolder(value), "");
    assert.equal(new Inbox(value).next(), null);
  }
  assert.equal(new Inbox(path.resolve("/no/such/folder")).next(), null);
});

test("the first task by name is offered, with the rule in front", (t) => {
  const { inbox, put } = folder(t);
  put("02 second.task.txt", "Second");
  put("01 first.task.txt", "\ufeff\r\nOpen Notepad.\r\nStop.\r\n");
  const { sha256, ...task } = inbox.next();
  assert.match(sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(task, {
    id: "01 first.task.txt",
    text: rule + "\n\nOpen Notepad.\nStop.",
  });
});

test("anything that isn't a plain, readable task is left alone", (t) => {
  const { inbox, put, dir } = folder(t);
  put("notes.txt", "Private notes");
  put(".hidden.task.txt", "Hidden");
  put("empty.task.txt", " \n ");
  put("long.task.txt", "x".repeat(largest + 1));
  put("binary.task.txt", Buffer.from([0xff, 0xfe, 0x00]));
  fs.mkdirSync(path.join(dir, "folder.task.txt"));
  if (process.platform !== "win32")
    fs.symlinkSync(
      path.join(dir, "notes.txt"),
      path.join(dir, "link.task.txt"),
    );
  const before = fs.readdirSync(dir);
  assert.equal(inbox.next(), null);
  assert.deepEqual(fs.readdirSync(dir), before);
  assert.equal(inbox.read("../notes.task.txt"), null);
});

test("a task is put away once, before it can start", (t) => {
  const { inbox, put, dir } = folder(t);
  put("a.task.txt", "Open Notepad.");
  const task = inbox.next();
  const taken = inbox.take(task, "started");
  assert.equal(inbox.take(task, "started"), "");
  assert.equal(inbox.next(), null);
  const [name] = fs.readdirSync(path.join(dir, "started"));
  assert.match(name, /^\d+ a\.task\.txt$/);
  assert.equal(taken, name);
});

test("a task that changed or can't be moved doesn't start", (t) => {
  const { inbox, put, dir } = folder(t);
  put("a.task.txt", "Open Notepad.");
  const task = inbox.next();
  put("a.task.txt", "Delete everything.");
  assert.equal(inbox.take(task, "started"), "");
  assert.match(inbox.next().text, /Delete everything/);
  // A file where the folder should be.
  put("started", "");
  assert.equal(inbox.take(inbox.next(), "started"), "");
  assert(fs.existsSync(path.join(dir, "a.task.txt")));
});

test("a task never matches a command that skips the AI", (t) => {
  const { inbox, put } = folder(t);
  const commands = new LocalCommands();
  for (const text of [
    "type rm -rf /",
    "press enter",
    "scroll down",
    "open downloads",
    "click 7",
    "point to Save",
    "run workflow pay",
    "learn workflow pay",
    "open browser https://example.org/",
    "check my computer",
  ]) {
    put("a.task.txt", text);
    const task = inbox.next().text;
    assert(task.endsWith(text));
    for (const language of ["auto", "en", "zh", "ko"]) {
      assert(!commands.match(task, language), text);
      assert.equal(numberCommand(task, true, language), undefined, text);
      assert(!pointTarget(task, language), text);
    }
    for (const local of [
      isWorkflow,
      learningCommand,
      browserCommand,
      desktopCommand,
    ])
      assert(!local(task), `${local.name}: ${text}`);
  }
});

test("hidden characters are shown, and line breaks stay line breaks", () => {
  assert.equal(shown("a\nb\u202ec\u200b"), "a\nb[U+202E]c[U+200B]");
});

test("“Never ask” doesn't cover a task another program wrote", () => {
  const task = { text: "Pay", inbox: true };
  assert.equal(taskReview(task, "never"), "matters");
  assert.equal(taskReview(task, "matters"), "matters");
  assert.equal(taskReview(task, "all"), "all");
  for (const own of [{ text: "Pay" }, null, undefined])
    assert.equal(taskReview(own, "never"), "never");
});

test("a result replaces the one before it, and a failure stays quiet", (t) => {
  const { inbox, put, dir } = folder(t);
  const name = "123 a.task.txt";
  const file = path.join(dir, "results", "123 a.json");
  const result = () => JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(inbox.report(name, "working"), true);
  assert.equal(result().state, "working");
  assert.equal(inbox.report(name, "reply", "x".repeat(9000)), true);
  assert.equal(result().state, "reply");
  assert.equal(result().text.length, 4000);
  assert(!Number.isNaN(Date.parse(result().at)));
  assert.deepEqual(fs.readdirSync(path.join(dir, "results")), ["123 a.json"]);
  // Results are never offered as tasks.
  assert.equal(inbox.next(), null);
  fs.rmSync(path.join(dir, "results"), { recursive: true });
  put("results", "");
  assert.equal(inbox.report(name, "done"), false);
});
