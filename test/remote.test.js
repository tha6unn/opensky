const {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
} = require("node:crypto");
const test = require("node:test");
const assert = require("node:assert/strict");
const { Remote, approved, phoneCode, hex } = require("../app/remote");

const origin = "https://approvals.example";
const sha = (data) => createHash("sha256").update(data).digest();
const task = "0b0e7a52-5f3c-4c1e-9b0a-3c5d5a1f2e10";
const words = "Open Calculator.";
// A phone with a screen lock, in software.
function phone({ site = origin, flags = 5 } = {}) {
  const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const key = pair.publicKey
    .export({ format: "der", type: "spki" })
    .toString("base64url");
  const answer = (fields = {}) => {
    const { act, id, text, at, nonce } = {
      act: "start",
      id: task,
      text: words,
      at: Date.now(),
      nonce: randomBytes(16).toString("hex"),
      ...fields,
    };
    const payload = ["opensky-1", act, id, hex(text), at, nonce].join("\n");
    const client = Buffer.from(
      JSON.stringify({
        type: "webauthn.get",
        challenge: sha(payload).toString("base64url"),
        origin: site,
      }),
    );
    const authenticator = Buffer.concat([
      sha(new URL(site).hostname),
      Buffer.from([flags, 0, 0, 0, 1]),
    ]);
    const data = Buffer.concat([authenticator, sha(client)]);
    return {
      payload,
      client: client.toString("base64url"),
      authenticator: authenticator.toString("base64url"),
      signature: sign("sha256", data, pair.privateKey).toString("base64url"),
    };
  };
  return { id: "p1", key, algorithm: -7, name: "Phone", answer };
}
function computer(paired, clock = { now: Date.now() }) {
  let kept = paired
    ? { token: "a".repeat(64), phone: { key: paired.key, algorithm: -7 } }
    : {};
  const calls = [];
  const replies = [];
  const remote = new Remote({
    url: "https://service.example/opensky",
    origin,
    load: () => kept,
    save: (next) => (kept = next),
    now: () => clock.now,
    async send(url, { body, headers, redirect }) {
      assert.equal(redirect, "error");
      assert.match(headers.authorization, /^Bearer [0-9a-f]{64}$/);
      calls.push(JSON.parse(body));
      const reply = replies.shift() ?? { answers: [], phones: [] };
      return { ok: true, text: async () => JSON.stringify(reply) };
    },
  });
  return { remote, calls, replies, clock, kept: () => kept };
}

test("only a paired phone can sign, for this site and with a screen lock", () => {
  const mine = phone();
  assert.equal(approved(mine.answer(), mine, origin).task, task);
  assert.equal(approved(phone().answer(), mine, origin), null);
  for (const options of [
    { site: "https://other.example" },
    { flags: 1 },
    { flags: 4 },
  ]) {
    const other = phone(options);
    assert.equal(approved(other.answer(), other, origin), null);
  }
  const changed = mine.answer();
  changed.payload = changed.payload.replace("start", "carry");
  assert.equal(approved(changed, mine, origin), null);
  assert.equal(approved({}, mine, origin), null);
  assert.equal(approved(mine.answer({ act: "erase" }), mine, origin), null);
});

test("an approval counts once, for the exact words and in this away mode", async () => {
  const mine = phone();
  const since = Date.now() - 600e3;
  const start = (signed, more) => ({
    id: randomBytes(4).toString("hex"),
    act: "start",
    task,
    words,
    signed,
    ...more,
  });
  const good = mine.answer();
  const cases = [
    [start(good), since, true],
    [start(mine.answer(), { words: "Open Paint." }), since, false],
    [start(mine.answer(), { task: randomBytes(4).toString("hex") }), since],
    [start(mine.answer({ act: "carry" })), since, false],
    [start(phone().answer()), since, false],
    [start(undefined), since, false],
    [start(mine.answer({ at: since - 120e3 })), since, false],
    [start(mine.answer({ at: Date.now() + 600e3 })), since, false],
    // Away mode is off.
    [start(mine.answer()), 0, false],
  ];
  for (const [answer, from, ok = false] of cases) {
    const { remote } = computer(mine);
    remote.receive(answer, from);
    assert.equal(!!remote.next(["start", "carry"]), ok, JSON.stringify(answer));
    // The phone hears why.
    assert.equal(remote.states.size, ok ? 0 : 1);
  }
  const { remote } = computer(mine);
  remote.receive(start(good), since);
  remote.take(remote.next(["start"]));
  remote.receive(start(good), since);
  assert.equal(remote.next(["start"]), undefined);
});

test("the computer collects answers and says how tasks go", async () => {
  const mine = phone();
  const { remote, calls, replies, clock } = computer(mine);
  const since = clock.now - 1000;
  replies.push({
    answers: [
      { id: "a1", act: "start", task, words, signed: mine.answer() },
      { id: "a2", act: "stop", task },
    ],
  });
  await remote.sync({ away: clock.now + 1000, since });
  // Not again right away.
  await remote.sync({ away: clock.now + 1000, since });
  assert.equal(calls.length, 1);
  remote.take(remote.next(["stop"]));
  remote.take(remote.next(["start"]));
  remote.report(task, "working", "");
  remote.report(task, "reply", "1,000");
  await remote.sync({ away: clock.now + 1000, since });
  assert.deepEqual(calls[1].got.sort(), ["a1", "a2"]);
  assert.deepEqual(calls[1].states, [
    { id: task, state: "reply", text: "1,000" },
  ]);
  clock.now += 11e3;
  await remote.sync({ away: clock.now + 1000, since });
  assert.deepEqual([calls[2].got, calls[2].states], [[], []]);
});

test("nothing is lost while the service can't be reached", async () => {
  const { remote, clock } = computer(phone());
  const { send } = remote;
  remote.send = async () => ({ ok: false, status: 500 });
  remote.report(task, "reply", "Done");
  await remote.sync({ away: 1, since: 1 });
  assert.equal(remote.states.size, 1);
  remote.send = send;
  clock.now += 11e3;
  await remote.sync({ away: 1, since: 1 });
  assert.equal(remote.states.size, 0);
});

test("what was approved for away mode doesn't start after it", () => {
  const mine = phone();
  const { remote } = computer(mine);
  remote.receive(
    { id: "a1", act: "start", task, words, signed: mine.answer() },
    Date.now() - 1000,
  );
  remote.drop();
  assert.equal(remote.next(["start"]), undefined);
  assert.equal(remote.states.get(task).state, "waiting");
});

test("a phone pairs only after someone compared the code here", async () => {
  const mine = phone();
  const { remote, calls, replies, clock, kept } = computer();
  await remote.sync({});
  assert.equal(calls.length, 0);
  assert.equal(remote.identity(), hex(kept().token));
  remote.startPairing();
  const { id, key, algorithm, name } = mine;
  replies.push({ answers: [], phones: [{ id, key, algorithm, name }] });
  await remote.sync({});
  assert.equal(calls[0].pairing, true);
  const found = remote.candidate();
  assert.match(found.code, /^([A-Z2-9]{4} ){2}[A-Z2-9]{4}$/);
  assert.notEqual(found.code, phoneCode(phone().key));
  assert.equal(remote.paired, false);
  await remote.pair(found, true);
  assert.equal(kept().phone.key, key);
  // Two at once are unclear, and the time is limited.
  remote.startPairing();
  remote.phones = [mine, phone()];
  assert.equal(remote.candidate(), null);
  remote.phones = [mine];
  clock.now += 6 * 60e3;
  assert.equal(remote.candidate(), null);
});

test("approvals are off without a secure address", async () => {
  for (const url of [undefined, "", "http://service.example", "nonsense"]) {
    const { remote, calls } = computer(phone());
    remote.url = url;
    assert.equal(remote.on, false);
    await remote.sync({ away: 1, since: 1 });
    assert.equal(calls.length, 0);
  }
});

test("the service hears at once that away mode began or ended", async () => {
  const sent = [];
  let kept = { token: "ab".repeat(32), phone: { key: "k", algorithm: -7 } };
  const remote = new Remote({
    url: "https://service.example/opensky",
    origin: "https://app.example",
    load: () => kept,
    save: (next) => (kept = next),
    now: () => 1e12,
    send: async (_, { body }) => {
      sent.push(JSON.parse(body).away);
      return { ok: true, text: async () => '{"answers":[],"phones":[]}' };
    },
  });
  for (const away of [false, false, 5e12, 5e12, false])
    await remote.sync({ away, since: 1 });
  assert.deepEqual(sent, [null, 5e12, null]);
});
