import { getStore } from "@netlify/blobs";

// Tiny key-value store for the diary: GET returns {v, ts}, PUT saves {v, ts}. One user,
// guarded by a shared token (env SYNC_TOKEN), so the key whitelist is the only other check.
export const config = { path: "/api/kv" };

const KEY_OK = /^(log-\d{4}-\d{2}-\d{2}|settings)$/;
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export default async (req) => {
  const token = process.env.SYNC_TOKEN;
  if (!token || req.headers.get("x-token") !== token) return json({ error: "unauthorized" }, 401);
  const key = new URL(req.url).searchParams.get("key") || "";
  if (!KEY_OK.test(key)) return json({ error: "bad key" }, 400);

  const store = getStore("dining");
  if (req.method === "PUT") {
    const body = await req.json();
    if (typeof body?.ts !== "number" || body.v === undefined) return json({ error: "bad body" }, 400);
    await store.setJSON(key, { v: body.v, ts: body.ts });
    return json({ ok: true });
  }
  return json((await store.get(key, { type: "json" })) || {});
};
