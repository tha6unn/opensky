import postgres from "npm:postgres@3.4.7";
import webpush from "npm:web-push@3.6.7";
import { service } from "./core.js";

const app = Deno.env.get("OPENSKY_APP") ?? "https://opensky-approvals.vercel.app";
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, {
  max: 2,
  prepare: false,
});
// The keys for notifications are made here once, so nobody has to copy them.
const made = webpush.generateVAPIDKeys();
await sql`insert into opensky.settings (push_public, push_private)
  values (${made.publicKey}, ${made.privateKey}) on conflict do nothing`;
const handle = service({
  query: (text: string, values: unknown[] = []) =>
    sql.unsafe(text, values as never[]),
  push: (subscription: never, keys: Record<string, string>, message: unknown) =>
    webpush.sendNotification(subscription, JSON.stringify(message), {
      vapidDetails: {
        subject: app,
        publicKey: keys.push_public,
        privateKey: keys.push_private,
      },
      TTL: 3600,
      urgency: "high",
      timeout: 8000,
    }),
});
const headers = {
  "access-control-allow-origin": app,
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "POST",
  "access-control-max-age": "86400",
  vary: "origin",
};
Deno.serve(async (request) => {
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers });
  const response = await handle(request);
  for (const [name, value] of Object.entries(headers))
    response.headers.set(name, value);
  return response;
});
