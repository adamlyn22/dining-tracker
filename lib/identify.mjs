// Pure helpers for the plate-photo function, split out so they're testable without Netlify or
// a Gemini key. The model only ever picks ids from the list it was given; all nutrition comes from
// the published hoyaeats numbers on the client.

export const DEFAULT_MODEL = "gemini-3.5-flash-lite";

export function buildRequest(image, items) {
  const list = items.map((i) => `${i.id} | ${i.name} | ${i.serving || "1 serving"}`).join("\n");
  const prompt =
    "This is a photo of food on a plate at a university dining hall. Below is the list of menu " +
    "items available at this hall (id | name | serving size). Identify which listed items are on " +
    "the plate, and estimate each one's portion as a multiple of its listed serving size, in " +
    "steps of 0.5. Use only ids from the list. Skip anything you cannot match with reasonable " +
    "confidence; return an empty list if the photo is not food.\n\n" + list;
  return {
    contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: "image/jpeg", data: image } }] }],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          items: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: { id: { type: "STRING" }, qty: { type: "NUMBER" } },
              required: ["id", "qty"],
            },
          },
        },
        required: ["items"],
      },
    },
  };
}

// Keep only ids we offered, dedupe, snap qty to 0.5 steps within 0.5..4.
export function parseResponse(json, items) {
  const text = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  let parsed;
  try { parsed = JSON.parse(text); } catch { return []; }
  const allowed = new Set(items.map((i) => String(i.id)));
  const seen = new Set();
  const out = [];
  for (const r of parsed?.items || []) {
    const id = String(r.id);
    if (!allowed.has(id) || seen.has(id)) continue;
    seen.add(id);
    const qty = Math.min(4, Math.max(0.5, Math.round((Number(r.qty) || 1) * 2) / 2));
    out.push({ id, qty });
  }
  return out;
}
