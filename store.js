const DEFAULT_GOAL = 2000;

// Macro goals default to a fixed split of the calorie goal. Any one can be overridden in
// grams; the ones you leave alone keep tracking the calorie goal instead of freezing.
const MACRO_SPLIT = { protein: 0.30, carbs: 0.40, fat: 0.30 };
const CAL_PER_G = { protein: 4, carbs: 4, fat: 9 };
const MACROS = ["protein", "carbs", "fat"];

// Local date, not toISOString(): UTC rolls over at 7pm ET, which put every dinner on tomorrow's
// log and tomorrow's (nonexistent) menu.
function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function todayKey() {
  return `log-${localDate()}`;
}

/* ---------------- halls, meal period ---------------- */

// Coordinates from OpenStreetMap (Leo O'Donovan Dining Hall, Darnall Hall = Epi's, Leavey Center
// = Royal Jacket). Phone GPS indoors is rough, hence the 300m cutoff and the manual chips.
const HALLS = {
  leos: { name: "Leo's", lat: 38.90642, lon: -77.07518 },
  epis: { name: "Epi's", lat: 38.91136, lon: -77.07365 },
  royaljacket: { name: "Royal Jacket", lat: 38.91, lon: -77.07491 },
};
const HALL_RADIUS_M = 300;

function distanceM(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(a));
}

function nearestHall(lat, lon) {
  let best = null, bestD = Infinity;
  for (const [id, h] of Object.entries(HALLS)) {
    const d = distanceM(lat, lon, h.lat, h.lon);
    if (d < bestD) { best = id; bestD = d; }
  }
  return bestD <= HALL_RADIUS_M ? best : null;
}

function mealForHour(hour) {
  return hour < 11 ? "breakfast" : hour < 16 ? "lunch" : "dinner";
}

// Menu items for one hall and meal. "other" = the hall's always-on stations (and all of Royal
// Jacket), so they belong in every meal's list.
function hallItems(menu, hall, meal) {
  return menu.filter((i) => i.locationId === hall && (!meal || i.mealPeriod === meal || i.mealPeriod === "other"));
}

/* ---------------- sync (Netlify Blobs via /api/kv) ---------------- */
// Safari (opened by an iPhone Shortcut) and the home-screen app have separate localStorage on iOS,
// so the log lives on the server too. Last write wins by timestamp; whole-day arrays, one user.

function getToken() {
  return localStorage.getItem("token") || "";
}

async function kvFetch(key, init = {}) {
  const token = getToken();
  if (!token) throw new Error("no token");
  const res = await fetch(`/api/kv?key=${encodeURIComponent(key)}`, {
    ...init,
    headers: { "x-token": token, "content-type": "application/json" },
  });
  if (!res.ok) throw new Error(`kv ${res.status}`);
  return res.json();
}

function localStamp(key) {
  return Number(localStorage.getItem(`ts-${key}`)) || 0;
}

// Write-through: stamp locally, then push best-effort. A failed push is picked up by the next
// syncKey() (local stamp newer than the server's).
function touch(key, value) {
  const ts = Date.now();
  localStorage.setItem(`ts-${key}`, String(ts));
  kvFetch(key, { method: "PUT", body: JSON.stringify({ v: value, ts }) }).catch(() => {});
}

// Reconcile one key. apply(value) writes the server's value into localStorage.
async function syncKey(key, read, apply) {
  try {
    const remote = await kvFetch(key);
    const local = localStamp(key);
    if (remote.ts && remote.ts > local) {
      apply(remote.v);
      localStorage.setItem(`ts-${key}`, String(remote.ts));
      return true;
    }
    if (local > (remote.ts || 0)) touch(key, read());
  } catch (e) { /* offline or no token: local only */ }
  return false;
}


function getGoal() {
  return Number(localStorage.getItem("goal")) || DEFAULT_GOAL;
}

function setGoal(value) {
  localStorage.setItem("goal", String(value));
  touch("settings", getSettings());
}

function getSettings() {
  return { goal: getGoal(), macroGoals: getMacroOverrides() };
}

function applySettings(s) {
  if (s.goal) localStorage.setItem("goal", String(s.goal));
  localStorage.setItem("macroGoals", JSON.stringify(s.macroGoals || {}));
}

function derivedMacroGoals(calorieGoal) {
  const out = {};
  for (const key of MACROS) {
    out[key] = Math.round((calorieGoal * MACRO_SPLIT[key]) / CAL_PER_G[key]);
  }
  return out;
}

function macroGoals(calorieGoal, overrides = {}) {
  const derived = derivedMacroGoals(calorieGoal);
  for (const key of MACROS) {
    if (overrides[key] > 0) derived[key] = overrides[key];
  }
  return derived;
}

function getMacroOverrides() {
  return JSON.parse(localStorage.getItem("macroGoals") || "{}");
}

// An input left exactly as it was prefilled counts as untouched: it keeps whatever
// override state it already had, so a macro you never edited goes on tracking the calorie
// goal instead of freezing at the number that happened to be showing in the sheet.
function resolveMacroOverrides(prefill, values, prior) {
  const next = {};
  for (const key of MACROS) {
    const value = values[key] === prefill[key] ? prior[key] : values[key];
    if (value > 0) next[key] = value;
  }
  return next;
}

function saveMacroOverrides(overrides) {
  localStorage.setItem("macroGoals", JSON.stringify(overrides));
  touch("settings", getSettings());
}

function computeEntry(nutrition, quantity) {
  const scale = (v) => (v == null ? null : Math.round(v * quantity * 10) / 10);
  return {
    calories: scale(nutrition.calories),
    protein: scale(nutrition.protein),
    carbs: scale(nutrition.carbs),
    fat: scale(nutrition.fat),
  };
}

function getTodayLog() {
  return JSON.parse(localStorage.getItem(todayKey()) || "[]");
}

function saveLog(log) {
  localStorage.setItem(todayKey(), JSON.stringify(log));
  touch(todayKey(), log);
}

function addLogEntry(recipeId, name, nutrition, quantity, mealPeriod) {
  const log = getTodayLog();
  log.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    recipeId, name, quantity, mealPeriod,
    ...computeEntry(nutrition, quantity),
    loggedAt: new Date().toISOString(),
  });
  saveLog(log);
  return log;
}

function deleteLogEntry(id) {
  const log = getTodayLog().filter((e) => e.id !== id);
  saveLog(log);
  return log;
}

function logTotals(log) {
  return log.reduce(
    (acc, e) => ({
      calories: acc.calories + (e.calories || 0),
      protein: acc.protein + (e.protein || 0),
      carbs: acc.carbs + (e.carbs || 0),
      fat: acc.fat + (e.fat || 0),
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 }
  );
}
