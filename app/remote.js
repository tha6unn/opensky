// Approvals from a paired phone. A service in between only passes messages. It
// can't approve anything, because each approval is signed on the phone, with a
// fingerprint, face or passcode, for the exact words and one use.
const {
  createHash,
  createPublicKey,
  randomBytes,
  verify,
} = require("node:crypto");

const sha256 = (data) => createHash("sha256").update(data).digest();
const hex = (data) => sha256(data).toString("hex");
const fresh = 2 * 3600e3;
const skew = 60e3;
const pairingTime = 5 * 60e3;
const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

// What people compare on both screens. It stands for the phone's key, so
// another key can't take its place. 60 bits.
function phoneCode(key) {
  const digest = sha256("opensky-phone\n" + key);
  const code = Array.from(
    { length: 12 },
    (_, i) => letters[digest[i] & 31],
  ).join("");
  return code.replace(/(.{4})(?=.)/g, "$1 ");
}

// Returns what the phone approved, or null. Everything here can be made up by
// the service except the signature.
function approved(signed, phone, origin) {
  try {
    const [client, authenticator, signature] = [
      "client",
      "authenticator",
      "signature",
    ].map((k) => Buffer.from(signed[k], "base64url"));
    const { type, challenge, origin: from, crossOrigin } = JSON.parse(client);
    if (type !== "webauthn.get" || from !== origin || crossOrigin) return null;
    if (challenge !== sha256(signed.payload).toString("base64url")) return null;
    if (authenticator.length < 37) return null;
    if (!authenticator.subarray(0, 32).equals(sha256(new URL(origin).hostname)))
      return null;
    // Someone was there (1) and proved who they are (4).
    if ((authenticator[32] & 5) !== 5) return null;
    const key = createPublicKey({
      key: Buffer.from(phone.key, "base64url"),
      format: "der",
      type: "spki",
    });
    if (
      key.asymmetricKeyType !== { "-7": "ec", "-257": "rsa" }[phone.algorithm]
    )
      return null;
    const data = Buffer.concat([authenticator, sha256(client)]);
    if (!verify("sha256", data, key, signature)) return null;
    const [app, act, task, words, at, nonce] = signed.payload.split("\n");
    if (app !== "opensky-1" || !["start", "carry"].includes(act)) return null;
    if (!/^[0-9a-f]{32}$/.test(nonce) || !Number.isFinite(+at)) return null;
    return { act, task, words, at: +at, nonce };
  } catch {
    return null;
  }
}

class Remote {
  // `load` and `save` keep { token, phone } in Opensky's own settings.
  constructor({ url, origin, load, save, send = fetch, now = Date.now }) {
    Object.assign(this, { url, origin, load, save, send, now });
    this.pairing = this.asked = 0;
    this.used = new Set();
    this.got = new Set();
    this.states = new Map();
    this.waiting = [];
    this.phones = [];
  }
  static address(value) {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username ? url.href : "";
    } catch {
      return "";
    }
  }
  get on() {
    return !!Remote.address(this.url) && !!Remote.address(this.origin);
  }
  get paired() {
    return this.on && !!this.load().phone;
  }
  // The service knows this computer by the hash of its key.
  identity() {
    let { token } = this.load();
    if (!token) {
      token = randomBytes(32).toString("hex");
      this.save({ ...this.load(), token });
    }
    return hex(token);
  }
  startPairing() {
    this.identity();
    this.pairing = this.now() + pairingTime;
    this.phones = [];
    this.asked = 0;
  }
  // The phone that wants to pair, if there's exactly one.
  candidate() {
    if (this.now() >= this.pairing || this.phones.length !== 1) return null;
    const [phone] = this.phones;
    return { ...phone, code: phoneCode(phone.key) };
  }
  async pair(phone, yes) {
    this.pairing = 0;
    this.phones = [];
    await this.call({ do: "pair", phone: phone.id, yes });
    if (!yes) return;
    const { key, algorithm, name } = phone;
    this.save({ ...this.load(), phone: { key, algorithm, name } });
  }
  report(task, state, text) {
    this.states.set(task, { id: task, state, text });
    this.asked = 0;
  }
  async call(body) {
    const response = await this.send(this.url, {
      method: "POST",
      redirect: "error",
      headers: {
        authorization: "Bearer " + this.load().token,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok)
      throw Error("The approvals service said " + response.status);
    const text = await response.text();
    if (text.length > 400000) throw Error("The answer was too long.");
    return JSON.parse(text);
  }
  // Ask often only when an answer can matter.
  async sync({ away, since }) {
    const now = this.now();
    const pairing = now < this.pairing;
    if (!this.on || this.busy || (!pairing && !this.paired)) return;
    const pause = pairing ? 3000 : away ? 10000 : 60000;
    // The phone hears at once that away mode began or ended.
    if (away === this.told && now - this.asked < pause) return;
    this.asked = now;
    this.told = away;
    this.busy = true;
    const states = [...this.states.values()];
    const got = [...this.got];
    try {
      const { answers, phones } = await this.call({
        do: "sync",
        away: away || null,
        pairing,
        states,
        got,
      });
      // A newer state can have come in meanwhile.
      for (const state of states)
        if (this.states.get(state.id) === state) this.states.delete(state.id);
      for (const id of got) this.got.delete(id);
      this.phones = pairing && Array.isArray(phones) ? phones : [];
      for (const answer of Array.isArray(answers) ? answers : [])
        this.receive(answer, since);
    } catch {
      // Offline, or the service is down. Nothing is lost, and nothing starts.
    } finally {
      this.busy = false;
    }
  }
  receive({ id, act, task, words, title, signed }, since) {
    if (typeof id !== "string" || this.got.has(id)) return;
    if (this.waiting.some((answer) => answer.id === id)) return;
    if (act === "stop" || act === "away:off")
      return void this.waiting.push({ id, act, task });
    const { phone } = this.load();
    const yes = phone && signed && approved(signed, phone, this.origin);
    const now = this.now();
    const valid =
      yes &&
      yes.act === act &&
      yes.task === task &&
      typeof words === "string" &&
      yes.words === hex(words) &&
      !this.used.has(yes.nonce) &&
      since > 0 &&
      yes.at >= since - skew &&
      yes.at <= now + skew &&
      now - yes.at < fresh;
    if (!valid) {
      this.got.add(id);
      // They can approve it again.
      if (typeof task === "string")
        this.report(
          task,
          act === "carry" ? "paused" : "waiting",
          since > 0
            ? "Your PC couldn’t confirm this approval. Approve it again."
            : "Turn on away mode on your PC, then approve again.",
        );
      return;
    }
    this.used.add(yes.nonce);
    this.waiting.push({ id, act, task, words, title: String(title ?? "") });
  }
  // The next answer that counts now. Taking it is final.
  next(act) {
    return this.waiting.find((answer) => act.includes(answer.act));
  }
  take(answer) {
    this.waiting = this.waiting.filter((other) => other !== answer);
    this.got.add(answer.id);
  }
  // Away mode ended. What was approved for it doesn't start later.
  drop() {
    for (const answer of [...this.waiting]) {
      this.take(answer);
      if (answer.act === "start" || answer.act === "carry")
        this.report(
          answer.task,
          answer.act === "carry" ? "paused" : "waiting",
          "Away mode ended before this could start.",
        );
    }
  }
}

module.exports = { Remote, approved, phoneCode, hex };
