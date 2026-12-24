const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const test = require("node:test");
const assert = require("node:assert/strict");
const { Inbox } = require("../app/inbox");
const { Away, longest, fresh } = require("../app/away");

const id = "1.task.txt";
const hash = (text) => createHash("sha256").update(text).digest("hex");
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-away-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = { now: Date.now() };
  const away = new Away(new Inbox(dir), () => clock.now);
  const at = path.join(dir, "answer.json");
  const answer = (value, time = clock.now) => {
    fs.writeFileSync(
      at,
      typeof value === "string" ? value : JSON.stringify(value),
    );
    fs.utimesSync(at, time / 1000, time / 1000);
  };
  const put = (text) => fs.writeFileSync(path.join(dir, id), text);
  const status = () =>
    JSON.parse(fs.readFileSync(path.join(dir, "results/away.json"), "utf8"));
  return { dir, clock, away, at, answer, put, status };
}

test("an answer starts nothing unless someone turned on away mode first", (t) => {
  const { clock, away, at, answer, put, status } = setup(t);
  put("Open Notepad.");
  const yes = { act: "start", name: id, sha256: hash("Open Notepad.") };
  answer(yes);
  assert.equal(away.read(), null);
  clock.now += 5000;
  assert.equal(away.start(), true);
  assert.equal(status().on, true);
  // It was there before.
  assert.equal(away.read(), null);
  assert(!fs.existsSync(at));
  clock.now += 5000;
  answer(yes);
  assert.match(away.read().task.text, /Open Notepad\.$/);
  // It counts once.
  assert.equal(away.take(), true);
  assert.equal(away.take(), false);
  assert.equal(away.read(), null);
  away.end();
  assert.deepEqual(status(), { on: false, until: null });
  assert.equal(new Away(new Inbox("")).start(), false);
});

test("only the exact words that were approved can start", (t) => {
  const { away, answer, put } = setup(t);
  away.start();
  put("Open Notepad.");
  const sha256 = hash("Open Notepad.");
  for (const value of [
    { act: "start", name: id },
    { act: "start", name: id, sha256: hash("Open Paint.") },
    { act: "start", name: "../" + id, sha256 },
    { act: "start", name: [id], sha256 },
    { act: "approve", name: id, sha256 },
    { name: id, sha256 },
    null,
    "{",
  ]) {
    answer(value);
    assert.equal(away.read(), null, JSON.stringify(value));
  }
  answer({ act: "start", name: id, sha256: sha256.toUpperCase() });
  assert.equal(away.read().act, "start");
  put("Open Paint.");
  assert.equal(away.read(), null);
});

test("an answer gets old, and away mode ends by itself", (t) => {
  const { clock, away, at, answer, status } = setup(t);
  away.start();
  const carry = { act: "carry", name: "123 " + id };
  answer(carry);
  assert.deepEqual(away.read(), carry);
  clock.now += fresh + 1000;
  assert.equal(away.read(), null);
  assert(!fs.existsSync(at));
  clock.now = away.until;
  answer({ act: "stop" });
  assert.equal(away.read(), null);
  assert.equal(status().on, false);
  // A clock that goes back doesn't make it last longer.
  away.start();
  clock.now -= longest;
  assert.equal(away.on, false);
});

test("a link or a folder is never an answer", (t) => {
  if (process.platform === "win32") return t.skip("needs permission there");
  const { dir, away, at } = setup(t);
  away.start();
  fs.writeFileSync(path.join(dir, "other"), '{"act":"stop"}');
  fs.symlinkSync(path.join(dir, "other"), at);
  assert.equal(away.read(), null);
  fs.unlinkSync(at);
  fs.mkdirSync(at);
  assert.equal(away.read(), null);
});
