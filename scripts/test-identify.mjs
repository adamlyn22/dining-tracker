import assert from "node:assert";
import { buildRequest, parseResponse } from "../lib/identify.mjs";

const items = [{ id: "10", name: "Rice", serving: "1 cup" }, { id: "11", name: "Chicken", serving: "4 oz" }];
const req = buildRequest("QUJD", items);
assert(req.contents[0].parts[0].text.includes("10 | Rice | 1 cup"));
assert.strictEqual(req.contents[0].parts[1].inline_data.data, "QUJD");

const reply = (obj) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] });
// Unknown id dropped, duplicate dropped, qty snapped to .5 and clamped to .5..4.
assert.deepStrictEqual(
  parseResponse(reply({ items: [{ id: "10", qty: 1.3 }, { id: "99", qty: 1 }, { id: "10", qty: 2 }, { id: 11, qty: 9 }] }), items),
  [{ id: "10", qty: 1.5 }, { id: "11", qty: 4 }]);
assert.deepStrictEqual(parseResponse({ candidates: [] }, items), []);
assert.deepStrictEqual(parseResponse({ candidates: [{ content: { parts: [{ text: "not json" }] } }] }, items), []);
console.log("identify checks passed");
