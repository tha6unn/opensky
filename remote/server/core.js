// The approvals service. It passes tasks to the phone and answers to the
// computer. It's never trusted to approve: the phone signs each approval, and
// Opensky checks the signature on the computer.
const json = (value, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
const hex = (bytes) =>
  [...new Uint8Array(bytes)]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
export const hash = async (text) =>
  hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
const secret = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const isText = (value, most) =>
  typeof value === "string" && value.length > 0 && value.length <= most;
const refuse = (status, error) => Object.assign(Error(error), { status });
const states = [
  "waiting working asking done reply note missed notice paused stopped",
][0].split(" ");
const ended = "done reply note missed notice paused stopped".split(" ");
// What a notification says. The computer reports the state.
const news = {
  waiting: "Wants to start",
  asking: "Opensky has a question on your PC",
  notice: "Paused",
  paused: "Paused",
  reply: "Opensky answered",
  done: "Finished",
  note: "Ended",
  missed: "Ended",
};
// Only the push services of browsers, so this can't be made to call others.
const pushHost =
  /(^|\.)(googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

export function service({ query, push }) {
  const one = async (...args) => (await query(...args))[0];
  // Tell the phone about each new state once.
  async function tell() {
    const phone = await one(
      "select id, push from opensky.devices where kind = 'phone' and approved and push is not null limit 1",
    );
    if (!phone) return;
    const keys = await one(
      "select push_public, push_private from opensky.settings",
    );
    if (!keys) return;
    const tasks = await query(
      `update opensky.tasks set told = state where id in (
        select id from opensky.tasks where told <> state and state = any($1)
        order by updated_at limit 5) returning id, project, title, state`,
      [Object.keys(news)],
    );
    for (const task of tasks)
      try {
        await push(phone.push, keys, {
          title: `${task.project}: ${news[task.state]}`,
          body: task.title,
          tag: task.id,
        });
      } catch (error) {
        // The browser took the subscription back.
        if ([404, 410].includes(error?.statusCode))
          await query("update opensky.devices set push = null where id = $1", [
            phone.id,
          ]);
        else console.error("push", error?.statusCode, error?.message);
      }
  }
  const acts = {
    // Anyone can open the app, but a phone can only ask while the computer waits
    // for one, and it sees nothing until someone there agrees.
    async join(_, { name, credential, key, algorithm }) {
      if (
        !isText(credential, 1024) ||
        !isText(key, 2048) ||
        !/^[\w-]+$/.test(credential + key) ||
        ![-7, -257].includes(algorithm)
      )
        throw refuse(400, "That phone can’t be used.");
      const token = secret();
      const pc = await one(
        "select id from opensky.devices where kind = 'pc' and pairing_until > now() limit 1",
      );
      if (!pc)
        throw refuse(403, "Choose Pair a phone in Opensky’s menu first.");
      await query(
        "delete from opensky.devices where kind = 'phone' and not approved",
      );
      await query(
        `insert into opensky.devices (kind, token_hash, name, credential, public_key, algorithm)
         values ('phone', $1, $2, $3, $4, $5)`,
        [
          await hash(token),
          isText(name, 80) ? name : "Phone",
          credential,
          key,
          algorithm,
        ],
      );
      return { token };
    },
    async list({ phone }) {
      if (!phone.approved) return { approved: false };
      await tell();
      const pc = await one(
        "select seen_at, away_until from opensky.devices where kind = 'pc' order by seen_at desc nulls last limit 1",
      );
      const keys = await one("select push_public from opensky.settings");
      return {
        approved: true,
        credential: phone.credential,
        push: !!phone.push,
        pushKey: keys?.push_public ?? null,
        pc: {
          on: !!pc?.seen_at && Date.now() - new Date(pc.seen_at) < 150000,
          away: pc?.away_until ?? null,
        },
        tasks: await query(
          `select id, project, title, words, state, result, created_at, updated_at
           from opensky.tasks order by (state = 'waiting') desc, updated_at desc limit 60`,
        ),
      };
    },
    async answer({ phone }, { task: id, act, signed }) {
      if (!phone.approved) throw refuse(403, "Pair this phone first.");
      if (act === "away:off") {
        await query("insert into opensky.answers (act) values ('away:off')");
        return {};
      }
      if (!uuid.test(id)) throw refuse(400, "Unknown task.");
      const change = (from, to) =>
        one(
          `update opensky.tasks set state = $3, told = $3, updated_at = now()
           where id = $1 and state = any($2) returning id`,
          [id, from, to],
        );
      const gone = refuse(409, "This task has already moved on.");
      if (act === "decline") {
        if (!(await change(["waiting"], "declined"))) throw gone;
        return {};
      }
      if (act === "stop") {
        await query("delete from opensky.answers where task_id = $1", [id]);
        if (await change(["approved"], "stopped")) return {};
        const { state } =
          (await one("select state from opensky.tasks where id = $1", [id])) ??
          {};
        if (!["working", "asking"].includes(state)) throw gone;
        await query(
          "insert into opensky.answers (task_id, act) values ($1, 'stop')",
          [id],
        );
        return {};
      }
      if (
        !["start", "carry"].includes(act) ||
        !signed ||
        !["payload", "client", "authenticator", "signature"].every((k) =>
          isText(signed[k], 4000),
        )
      )
        throw refuse(400, "That answer can’t be used.");
      const from = act === "start" ? ["waiting"] : ended;
      if (!(await change(from, "approved"))) throw gone;
      const { payload, client, authenticator, signature } = signed;
      await query(
        // As text first. The driver would encode it a second time.
        "insert into opensky.answers (task_id, act, signed) values ($1, $2, $3::text::jsonb)",
        [
          id,
          act,
          JSON.stringify({ payload, client, authenticator, signature }),
        ],
      );
      return {};
    },
    async push({ phone }, { subscription }) {
      if (!phone.approved) throw refuse(403, "Pair this phone first.");
      let kept = null;
      if (subscription) {
        const { endpoint, keys } = subscription;
        let url;
        try {
          url = new URL(endpoint);
        } catch {}
        if (
          url?.protocol !== "https:" ||
          !pushHost.test(url.hostname) ||
          !isText(keys?.p256dh, 200) ||
          !isText(keys?.auth, 100)
        )
          throw refuse(400, "This browser’s notifications can’t be used.");
        kept = JSON.stringify({
          endpoint,
          keys: { p256dh: keys.p256dh, auth: keys.auth },
        });
      }
      await query(
        "update opensky.devices set push = $2::text::jsonb where id = $1",
        [phone.id, kept],
      );
      return {};
    },
    // The computer says how it's going and collects what's new.
    async sync({ pc }, { away, pairing, states: reports = [], got = [] }) {
      await query(
        `update opensky.devices set seen_at = now(), away_until = $2,
         pairing_until = case when $3 then now() + interval '1 minute' end
         where id = $1`,
        [pc.id, away ? new Date(away).toISOString() : null, !!pairing],
      );
      for (const { id, state, text } of reports.slice(0, 20))
        if (uuid.test(id) && states.includes(state))
          await query(
            `update opensky.tasks set state = $2, result = $3, updated_at = now()
             where id = $1 and state <> 'declined'`,
            [id, state, String(text ?? "").slice(0, 4000)],
          );
      const ids = got.slice(0, 50).filter((id) => uuid.test(id));
      if (ids.length)
        await query("delete from opensky.answers where id = any($1::uuid[])", [
          ids,
        ]);
      await tell();
      return {
        answers: await query(
          `select a.id, a.act, a.signed, a.task_id as task, t.words, t.title
           from opensky.answers a left join opensky.tasks t on t.id = a.task_id
           order by a.created_at limit 20`,
        ),
        phones: pairing
          ? await query(
              `select id, name, credential, public_key as key, algorithm
               from opensky.devices where kind = 'phone' and not approved`,
            )
          : [],
      };
    },
    // A new phone replaces the one before.
    async pair(_, { phone, yes }) {
      if (!uuid.test(phone)) throw refuse(400, "Unknown phone.");
      if (!yes)
        await query(
          "delete from opensky.devices where id = $1 and kind = 'phone' and not approved",
          [phone],
        );
      else {
        const found = await one(
          "update opensky.devices set approved = true where id = $1 and kind = 'phone' returning id",
          [phone],
        );
        if (!found) throw refuse(404, "Unknown phone.");
        await query(
          "delete from opensky.devices where kind = 'phone' and id <> $1",
          [phone],
        );
      }
      return {};
    },
  };
  const who = {
    list: "phone",
    answer: "phone",
    push: "phone",
    sync: "pc",
    pair: "pc",
  };
  return async (request) => {
    try {
      if (request.method !== "POST") throw refuse(405, "Use POST.");
      const raw = await request.text();
      if (raw.length > 120000) throw refuse(413, "Too long.");
      let body;
      try {
        body = JSON.parse(raw);
      } catch {}
      const act = body?.do;
      if (typeof act !== "string" || !Object.hasOwn(acts, act))
        throw refuse(400, "Unknown request.");
      const caller = {};
      if (who[act]) {
        const token = /^Bearer ([0-9a-f]{64})$/.exec(
          request.headers.get("authorization") ?? "",
        )?.[1];
        const device =
          token &&
          (await one(
            "select * from opensky.devices where token_hash = $1 and kind = $2",
            [await hash(token), who[act]],
          ));
        if (!device) throw refuse(401, "This device isn’t paired.");
        caller[who[act]] = device;
      }
      return json(await acts[act](caller, body));
    } catch (error) {
      if (!error.status) console.error(error);
      return json(
        { error: error.status ? error.message : "Something went wrong." },
        error.status ?? 500,
      );
    }
  };
}
