import { buildRequest, parseResponse, DEFAULT_MODEL } from "../../lib/identify.mjs";

// Plate photo -> menu items + portions via Gemini (free tier). Key lives in the Netlify env
// (GEMINI_API_KEY), never in the repo or the browser.
export const config = { path: "/api/identify" };

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export default async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const token = process.env.SYNC_TOKEN;
  if (!token || req.headers.get("x-token") !== token) return json({ error: "unauthorized" }, 401);
  const key = process.env.GEMINI_API_KEY;
  if (!key) return json({ error: "GEMINI_API_KEY not set" }, 500);

  const { image, items } = await req.json();
  if (typeof image !== "string" || image.length > 3_000_000 || !Array.isArray(items) || items.length > 600) {
    return json({ error: "bad body" }, 400);
  }

  const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify(buildRequest(image, items)),
  });
  if (!res.ok) return json({ error: `gemini ${res.status}`, detail: (await res.text()).slice(0, 300) }, 502);
  return json({ items: parseResponse(await res.json(), items) });
};
