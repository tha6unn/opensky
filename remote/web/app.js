"use strict";
{
  const $ = (id) => document.getElementById(id);
  // Everything from the service is text, never markup.
  const h = (name, props, ...children) => {
    const [tag, ...classes] = name.split(".");
    const node = document.createElement(tag || "div");
    if (classes.length) node.className = classes.join(" ");
    for (const [key, value] of Object.entries(props ?? {}))
      if (key.startsWith("on")) node[key] = value;
      else if (value != null) node.setAttribute(key, value);
    node.append(...children.flat().filter((child) => child || child === ""));
    return node;
  };
  const bytes = (text) => new TextEncoder().encode(text);
  const digest = async (data) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const hex = (data) =>
    [...data].map((n) => n.toString(16).padStart(2, "0")).join("");
  const encode = (data) =>
    btoa(String.fromCharCode(...new Uint8Array(data)))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
  const decode = (text) =>
    Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
      c.charCodeAt(0),
    );
  const random = (size) => crypto.getRandomValues(new Uint8Array(size));
  // The same code as in Opensky's app/remote.js.
  const codeOf = async (key) => {
    const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const data = await digest(bytes("opensky-phone\n" + key));
    return [...data.slice(0, 12)]
      .map((n) => letters[n & 31])
      .join("")
      .replace(/(.{4})(?=.)/g, "$1 ");
  };
  // Characters that hide could make the words look different from what runs.
  const visible = (text) =>
    text.replace(
      /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\u2028\u2029\u3164\u115f\u1160]/gu,
      (c) =>
        c === "\n"
          ? c
          : `[U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}]`,
    );
  const kept = (name) => {
    try {
      return localStorage.getItem(name) ?? "";
    } catch {
      return "";
    }
  };
  let token = kept("token");
  let state = null;
  let tab = "Approvals";
  let code = "";
  let working = false;
  let drawn = "";

  async function call(body) {
    let response;
    try {
      response = await fetch(self.OPENSKY_SERVICE, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(token && { authorization: "Bearer " + token }),
        },
        body: JSON.stringify(body),
        cache: "no-store",
      });
    } catch {
      throw Error("Can’t reach the service. Check your connection.");
    }
    const data = await response.json().catch(() => ({}));
    if (response.ok) return data;
    throw Object.assign(Error(data.error || "Something went wrong."), {
      status: response.status,
    });
  }
  function problem(text) {
    $("error").textContent = text;
    $("error").hidden = !text;
  }
  // One thing at a time, so a second tap can't answer something else.
  async function attempt(run) {
    if (working) return;
    working = true;
    problem("");
    draw(true);
    try {
      await run();
    } catch (error) {
      problem(
        error?.name === "NotAllowedError"
          ? "Not confirmed. Nothing was sent."
          : error.message,
      );
    }
    working = false;
    await refresh();
    draw(true);
  }

  const ios =
    /iPhone|iPad/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const installed =
    navigator.standalone === true ||
    matchMedia("(display-mode: standalone)").matches;

  const join = () =>
    attempt(async () => {
      if (!window.PublicKeyCredential)
        throw Error(
          "This browser can’t confirm approvals. Try Chrome or Safari.",
        );
      const made = await navigator.credentials.create({
        publicKey: {
          rp: { name: "Opensky approvals", id: location.hostname },
          user: {
            id: random(16),
            name: "Opensky approvals",
            displayName: "Opensky approvals",
          },
          challenge: random(32),
          pubKeyCredParams: [
            { type: "public-key", alg: -7 },
            { type: "public-key", alg: -257 },
          ],
          authenticatorSelection: {
            authenticatorAttachment: "platform",
            residentKey: "preferred",
            userVerification: "required",
          },
          attestation: "none",
        },
      });
      const spki = made.response.getPublicKey?.();
      if (!spki) throw Error("This browser is too old to confirm approvals.");
      const key = encode(spki);
      const answer = await call({
        do: "join",
        name: ios ? "iPhone or iPad" : "Android phone",
        credential: encode(made.rawId),
        key,
        algorithm: made.response.getPublicKeyAlgorithm(),
      });
      code = await codeOf(key);
      token = answer.token;
      localStorage.setItem("token", token);
      localStorage.setItem("code", code);
    });

  const decide = (task, act) =>
    attempt(async () => {
      let signed;
      if (act === "start" || act === "carry") {
        // It covers these exact words, once.
        const payload = [
          "opensky-1",
          act,
          task.id,
          hex(await digest(bytes(task.words))),
          Date.now(),
          hex(random(16)),
        ].join("\n");
        const { response } = await navigator.credentials.get({
          publicKey: {
            challenge: await digest(bytes(payload)),
            rpId: location.hostname,
            allowCredentials: [
              { type: "public-key", id: decode(state.credential) },
            ],
            userVerification: "required",
          },
        });
        signed = {
          payload,
          client: encode(response.clientDataJSON),
          authenticator: encode(response.authenticatorData),
          signature: encode(response.signature),
        };
      }
      await call({ do: "answer", task: task?.id, act, signed });
    });

  const notify = () =>
    attempt(async () => {
      const worker = await navigator.serviceWorker.ready;
      const now = await worker.pushManager.getSubscription();
      if (state.push && now) {
        await now.unsubscribe();
        await call({ do: "push", subscription: null });
        return;
      }
      if ((await Notification.requestPermission()) !== "granted")
        throw Error(
          "Allow notifications for this app in your phone’s settings.",
        );
      const subscription =
        now ??
        (await worker.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decode(state.pushKey),
        }));
      await call({ do: "push", subscription: subscription.toJSON() });
    });

  const time = (value) => {
    const date = new Date(value);
    const today = date.toDateString() === new Date().toDateString();
    return date.toLocaleString([], {
      ...(!today && { month: "short", day: "numeric" }),
      hour: "numeric",
      minute: "2-digit",
    });
  };
  const button = (label, act, primary) => {
    const node = h(
      primary ? "button.b.p" : "button.b",
      { onclick: act },
      label,
    );
    node.disabled = working;
    return node;
  };
  const labels = {
    waiting: ["Wants to start", "i"],
    approved: ["Next in line", "i"],
    working: ["Working", "i"],
    asking: ["Has a question on your PC", "w"],
    notice: ["Paused", "w"],
    paused: ["Paused", "w"],
    reply: ["Answered", "o"],
    done: ["Finished", "o"],
    note: ["Ended", "i"],
    missed: ["Ended", "w"],
    declined: ["Declined", "s"],
    stopped: ["Stopped", "s"],
  };
  const tag = (task) => {
    const [text, color] = labels[task.state] ?? ["Unknown", "w"];
    return h(`span.tag.${color}`, null, text);
  };
  const card = (task, buttons, words = true) =>
    h(
      ".card",
      null,
      h(
        ".who",
        null,
        h("b", { dir: "auto" }, visible(task.project)),
        h("span", null, time(task.updated_at)),
      ),
      h("p", { dir: "auto" }, h("strong", null, visible(task.title))),
      tag(task),
      words && h("p.words", { dir: "auto" }, visible(task.words)),
      task.result && h("p.why", { dir: "auto" }, visible(task.result)),
      buttons.length && h(buttons.length > 1 ? ".two" : ".one", null, buttons),
    );
  const list = (title, cards, count) =>
    cards.length
      ? [
          h("h2", null, title, count ? h("span", null, " " + count) : null),
          ...cards,
        ]
      : [];
  const pages = {
    Approvals() {
      const by = (...states) =>
        state.tasks
          .filter((task) => states.includes(task.state))
          .sort((a, b) => a.created_at.localeCompare(b.created_at));
      const waiting = by("waiting");
      const active = by("working", "asking", "approved");
      const last = [...state.tasks]
        .filter(
          (task) => !["waiting", "declined", "approved"].includes(task.state),
        )
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
      const over = last && !active.includes(last) && last.state !== "stopped";
      return [
        ...(state.pc.on && !state.pc.away
          ? [
              h(
                "p.why",
                null,
                "Away mode is off, so approved tasks can’t start. Turn it on in Opensky’s menu on your PC.",
              ),
            ]
          : []),
        ...list(
          "Waiting for you",
          waiting.map((task) =>
            card(task, [
              button("Decline", () => decide(task, "decline")),
              button("Approve", () => decide(task, "start"), true),
            ]),
          ),
          waiting.length,
        ),
        ...list(
          "On your PC",
          active.map((task) =>
            card(task, [button("Stop", () => decide(task, "stop"))], false),
          ),
        ),
        ...list(
          "Last task",
          over
            ? [
                card(
                  last,
                  [button("Carry on", () => decide(last, "carry"))],
                  false,
                ),
                h(
                  "p.why",
                  null,
                  "If it stopped for a sign-in, sign in on your PC first. Then carry on.",
                ),
              ]
            : [],
        ),
        waiting.length || active.length || over
          ? null
          : h(
              ".empty",
              null,
              h("h2", null, "Nothing is waiting"),
              "Your phone tells you when a project needs you.",
            ),
      ];
    },
    History() {
      const past = state.tasks
        .filter(
          (task) =>
            !["waiting", "approved", "working", "asking"].includes(task.state),
        )
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      return past.length
        ? past.map((task) => card(task, [], true))
        : [h(".empty", null, h("h2", null, "Nothing has run yet"))];
    },
    Settings() {
      const toggle = (label, small, on, act) => {
        const node = h(
          "button.sw",
          { role: "switch", "aria-checked": String(on), onclick: act },
          h("span", null, label, h("small", null, small)),
          h("i"),
        );
        node.disabled = working;
        return node;
      };
      const canNotify = "PushManager" in window && state.pushKey;
      return [
        h(
          ".card",
          null,
          canNotify
            ? toggle(
                "Notifications",
                "For new requests, pauses and results",
                state.push,
                notify,
              )
            : h("p.why", null, "This browser can’t show notifications."),
          state.pc.away
            ? toggle(
                "Away mode",
                `On until ${time(state.pc.away)}. You can only turn it on at your PC.`,
                true,
                () => decide(null, "away:off"),
              )
            : h("p.why", null, "Away mode is off. Turn it on at your PC."),
        ),
        h("h2", null, "This phone"),
        h(
          ".card",
          null,
          "Paired with your PC. You confirm each approval with your fingerprint, face or passcode, and your PC checks it before anything starts.",
        ),
      ];
    },
  };
  function start() {
    if (ios && !installed)
      return [
        h(
          ".card",
          null,
          h("p", null, h("strong", null, "Add it to your Home Screen first")),
          h(
            "ol",
            null,
            h("li", null, "Open this page in Safari and tap Share."),
            h("li", null, "Choose Add to Home Screen."),
            h("li", null, "Open Approvals from your Home Screen."),
          ),
        ),
      ];
    return [
      h(
        ".card",
        null,
        h("p", null, h("strong", null, "Pair this phone with your PC")),
        h(
          "p.why",
          null,
          "On your PC, open Opensky’s menu and choose Pair a phone. Then tap the button here. Your phone asks for your fingerprint, face or passcode.",
        ),
        h(".one", null, button("Pair this phone", join, true)),
      ),
    ];
  }
  const compare = () => [
    h(
      ".card",
      null,
      h("p", null, h("strong", null, "Compare this code on your PC")),
      h("p.words.code", null, kept("code") || code),
      h(
        "p.why",
        null,
        "If the same code shows there, choose Pair on your PC. If it’s different, choose Don’t pair.",
      ),
    ),
  ];
  function draw(force) {
    // Leave the page alone while nothing changed, so buttons don't move.
    const next = JSON.stringify([state, tab, token, working]);
    if (!force && next === drawn) return;
    drawn = next;
    const paired = !!state?.approved;
    $("nav").hidden = !paired;
    $("pc").hidden = !paired;
    $("title").textContent = paired ? tab : "Approvals";
    if (paired) {
      $("pc").replaceChildren(
        h(state.pc.on ? "span.dot" : "span.dot.off"),
        state.pc.on
          ? state.pc.away
            ? "Your PC is ready"
            : "Your PC is on, away mode is off"
          : "Your PC isn’t connected",
      );
      const waiting = state.tasks.filter((task) => task.state === "waiting");
      $("nav").replaceChildren(
        ...Object.keys(pages).map((name) =>
          h(
            "button",
            {
              "aria-current": name === tab ? "page" : null,
              onclick() {
                tab = name;
                scrollTo(0, 0);
                draw();
              },
            },
            name === "Approvals" && waiting.length
              ? `${name} (${waiting.length})`
              : name,
          ),
        ),
      );
    }
    $("main").replaceChildren(
      ...(!token
        ? start()
        : !state
          ? [h(".empty", null, "Connecting")]
          : paired
            ? pages[tab]()
            : compare()
      ).filter(Boolean),
    );
  }
  let asking = false;
  async function refresh() {
    if (!token || asking) return;
    asking = true;
    try {
      state = await call({ do: "list" });
      if (!working && $("error").dataset.kind === "connection") problem("");
      $("error").dataset.kind = "";
    } catch (error) {
      if (error.status === 401) {
        // Another phone took its place, or the PC said no.
        token = "";
        state = null;
        localStorage.removeItem("token");
        problem("This phone isn’t paired any more.");
      } else if ($("error").hidden) {
        $("error").dataset.kind = "connection";
        problem(error.message);
      }
    }
    asking = false;
    if (!working) draw();
  }
  navigator.serviceWorker?.register("/sw.js").catch(() => {});
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
  setInterval(() => {
    if (!document.hidden && !working) refresh();
  }, 5000);
  draw();
  refresh();
}
