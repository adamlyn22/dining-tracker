// Deploys of the app shell and the daily data scrape are decoupled (no git-linked auto-deploy),
// so data always comes from GitHub raw — the scraper commits there every morning regardless of
// when this app was last shipped.
const DATA_BASE = "https://raw.githubusercontent.com/adamlyn22/dining-tracker/main";

const MEALS = ["breakfast", "lunch", "dinner"];
const $ = (id) => document.getElementById(id);

// Saved combos, shown at the top of every meal's picker. Macros are the real hoyaeats.com
// published values for each component summed — mayo is the one exception (Georgetown
// publishes no standalone mayo nutrition anywhere; this is the USDA FoodData Central value
// for 1 tbsp regular mayonnaise, added on request, flagged in the sub-label).
const FAVORITES = [
  {
    recipeId: "fav-royal-jacket-sandwich",
    name: "Royal Jacket sandwich",
    station: "Favorites",
    servingSize: "Pretzel bun, turkey, bacon¹, tomato, romaine, boom boom, mayo² — toasted",
    nutrition: { calories: 715, protein: 27, carbs: 55, fat: 44 },
  },
];

let MENU = [];
let NUTRITION = {};
let pickerMeal = null;
let currentHall = "leos";
let pending = null;
let pendingQty = 1;

/* ---------------- data ---------------- */

async function loadData() {
  const date = localDate();
  const cacheKey = `menu-cache-${date}`;
  try {
    const [menuRes, nutritionRes] = await Promise.all([
      fetch(`${DATA_BASE}/data/menu-${date}.json`),
      fetch(`${DATA_BASE}/data/nutrition.json`),
    ]);
    if (!menuRes.ok || !nutritionRes.ok) throw new Error("fetch failed");
    const menu = await menuRes.json();
    const nutrition = await nutritionRes.json();
    localStorage.setItem(cacheKey, JSON.stringify({ menu, nutrition }));
    return { menu, nutrition };
  } catch (e) {
    const cached = localStorage.getItem(cacheKey);
    if (cached) return JSON.parse(cached);
    throw e;
  }
}

/* ---------------- diary ---------------- */

function renderSummary(log) {
  const goal = getGoal();
  const t = logTotals(log);
  const food = Math.round(t.calories);
  const left = goal - food;

  $("cal-goal").textContent = goal;
  $("cal-food").textContent = food;
  $("cal-left").textContent = left;
  $("cal-left").classList.toggle("over", left < 0);

  const fill = $("cal-fill");
  fill.style.width = `${Math.min(100, (food / goal) * 100)}%`;
  fill.classList.toggle("over", left < 0);

  const goals = macroGoals(goal, getMacroOverrides());
  for (const key of ["protein", "carbs", "fat"]) {
    const have = Math.round(t[key]);
    $(`m-${key}`).textContent = `${have} / ${goals[key]} g`;
    $(`f-${key}`).style.width = `${Math.min(100, (have / goals[key]) * 100)}%`;
  }
}

function entryEl(entry) {
  const wrap = document.createElement("div");
  wrap.className = "entry";

  const del = document.createElement("button");
  del.className = "entry-del";
  del.textContent = "Delete";

  const body = document.createElement("div");
  body.className = "entry-body row";
  const qty = entry.quantity === 1 ? "" : `${entry.quantity} servings`;
  body.innerHTML =
    `<div><div class="entry-name"></div>${qty ? `<div class="entry-sub">${qty}</div>` : ""}</div>` +
    `<div class="entry-cal">${Math.round(entry.calories)}</div>`;
  body.querySelector(".entry-name").textContent = entry.name;

  const remove = () => {
    body.style.transform = "translateX(-100%)";
    setTimeout(() => render(deleteLogEntry(entry.id)), 180);
  };
  del.onclick = remove;

  // Swipe left to reveal delete. Pointer events cover both touch and mouse.
  let startX = null, dx = 0;
  body.addEventListener("pointerdown", (e) => { startX = e.clientX; body.style.transition = "none"; });
  body.addEventListener("pointermove", (e) => {
    if (startX === null) return;
    dx = Math.min(0, Math.max(-88, e.clientX - startX));
    body.style.transform = `translateX(${dx}px)`;
  });
  const settle = () => {
    if (startX === null) return;
    body.style.transition = "";
    body.style.transform = dx < -44 ? "translateX(-88px)" : "translateX(0)";
    startX = null; dx = 0;
  };
  body.addEventListener("pointerup", settle);
  body.addEventListener("pointercancel", settle);
  body.addEventListener("pointerleave", settle);

  wrap.append(del, body);
  return wrap;
}

function renderMeals(log) {
  const container = $("meals");
  container.innerHTML = "";

  for (const meal of MEALS) {
    // Entries logged before meals existed have no mealPeriod — show them under breakfast
    // rather than letting them count toward totals while being invisible in every section.
    const entries = log.filter((e) => (e.mealPeriod || "breakfast") === meal);
    const cals = Math.round(entries.reduce((s, e) => s + (e.calories || 0), 0));

    const section = document.createElement("div");
    section.className = "card";
    section.innerHTML =
      `<div class="card-head"><h2>${meal}</h2><span class="meal-cal">${cals}</span></div>`;

    if (!entries.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "Nothing logged";
      section.appendChild(empty);
    } else {
      entries.forEach((e) => section.appendChild(entryEl(e)));
    }

    const add = document.createElement("button");
    add.className = "add-row";
    add.textContent = "Add food";
    add.onclick = () => openPicker(meal);
    section.appendChild(add);

    container.appendChild(section);
  }
}

function renderHalls() {
  const row = $("halls");
  row.innerHTML = "";
  for (const [id, h] of Object.entries(HALLS)) {
    const b = document.createElement("button");
    b.className = "chip" + (id === currentHall ? " on" : "");
    b.textContent = h.name;
    b.onclick = () => { setHall(id); };
    row.appendChild(b);
  }
}

function setHall(id) {
  currentHall = id;
  localStorage.setItem("hall", id);
  renderHalls();
}

// ?hall=leos (from an iPhone Shortcut) wins, then GPS, then the last hall used. GPS only works
// while the app is open, and silently does nothing if permission is denied or you're off campus.
function pickHall() {
  const fromUrl = new URLSearchParams(location.search).get("hall");
  if (HALLS[fromUrl]) return setHall(fromUrl);
  setHall(HALLS[localStorage.getItem("hall")] ? localStorage.getItem("hall") : "leos");
  navigator.geolocation?.getCurrentPosition(
    (p) => { const h = nearestHall(p.coords.latitude, p.coords.longitude); if (h) setHall(h); },
    () => {},
    { enableHighAccuracy: true, timeout: 6000, maximumAge: 60000 }
  );
}

function render(log = getTodayLog()) {
  renderSummary(log);
  renderMeals(log);
}

/* ---------------- picker ---------------- */

function renderPicker(query = "") {
  const list = $("picker-list");
  list.innerHTML = "";
  const q = query.trim().toLowerCase();

  // Favorites aren't tied to a meal period, so they show up in every picker and in search.
  const favMatches = FAVORITES.filter((f) => !q || f.name.toLowerCase().includes(q));

  // Searching looks across the whole day's menu at this hall; browsing stays scoped to the meal you tapped.
  const hallMenu = hallItems(MENU, currentHall);
  let items = q
    ? hallMenu.filter((i) => i.name.toLowerCase().includes(q))
    : hallItems(MENU, currentHall, pickerMeal);
  items = [...favMatches, ...items];

  const seen = new Set();
  items = items.filter((i) => {
    const key = `${i.recipeId}-${i.station}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No matches";
    list.appendChild(empty);
    return;
  }

  const byStation = {};
  items.forEach((i) => (byStation[i.station] ??= []).push(i));

  for (const [station, stationItems] of Object.entries(byStation)) {
    const label = document.createElement("h2");
    label.className = "station";
    label.textContent = station;
    list.appendChild(label);

    const card = document.createElement("div");
    card.className = "card";

    stationItems.forEach((item) => {
      const info = NUTRITION[item.recipeId];
      const btn = document.createElement("button");
      btn.className = "pick";
      btn.innerHTML =
        `<div><div class="pick-name"></div><div class="pick-sub"></div></div>` +
        `<div class="pick-cal">${info?.calories ?? "—"}</div>`;
      btn.querySelector(".pick-name").textContent = item.name;
      btn.querySelector(".pick-sub").textContent = info?.servingSize ?? "";
      btn.onclick = () => info && openQty(item, info);
      card.appendChild(btn);
    });

    list.appendChild(card);
  }
}

function openPicker(meal) {
  pickerMeal = meal;
  $("picker-title").textContent = meal[0].toUpperCase() + meal.slice(1);
  $("search").value = "";
  renderPicker();
  $("picker-list").scrollTop = 0;
  $("picker").classList.add("active");
  $("diary").classList.add("pushed");
}

function closePicker() {
  $("picker").classList.remove("active");
  $("diary").classList.remove("pushed");
}

/* ---------------- quantity sheet ---------------- */

function openQty(item, info) {
  pending = { item, info };
  pendingQty = 1;
  $("qty-item-name").textContent = item.name;
  $("qty-serving").textContent = info.servingSize ? `Serving: ${info.servingSize}` : "";
  updateQty();
  $("qty-sheet").classList.remove("hidden");
}

function updateQty() {
  $("qty-value").textContent = pendingQty;
  const m = computeEntry(pending.info, pendingQty);
  $("qty-macros").textContent =
    `${Math.round(m.calories)} cal · ${m.protein}P · ${m.carbs}C · ${m.fat}F`;
}

/* ---------------- plate photo ---------------- */

let scanRows = [];

// Shrink before upload: phone photos are 3-8 MB, the model doesn't need more than ~1000px.
function photoToJpeg(file, max = 1024) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL("image/jpeg", 0.8).split(",")[1]);
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

function setScanStatus(text) {
  $("scan-status").textContent = text;
}

async function scanPhoto(file) {
  $("scan-sheet").classList.remove("hidden");
  $("scan-list").innerHTML = "";
  $("scan-add").classList.add("hidden");
  $("scan-meal").value = mealForHour(new Date().getHours());
  setScanStatus("Reading your plate…");
  try {
    // Offer every item the hall has today (any meal): you may be eating dinner food at 3pm.
    const seen = new Set();
    const offered = hallItems(MENU, currentHall).filter((i) => !seen.has(i.recipeId) && seen.add(i.recipeId));
    const payload = offered.map((i) => ({ id: i.recipeId, name: i.name, serving: NUTRITION[i.recipeId]?.servingSize }));
    const res = await fetch("/api/identify", {
      method: "POST",
      headers: { "x-token": getToken(), "content-type": "application/json" },
      body: JSON.stringify({ image: await photoToJpeg(file), items: payload }),
    });
    if (!res.ok) throw new Error(res.status === 401 ? "Not signed in (open your setup link once)" : `Server error ${res.status}`);
    const { items } = await res.json();
    const byId = Object.fromEntries(offered.map((i) => [i.recipeId, i]));
    scanRows = items.filter((r) => byId[r.id] && NUTRITION[r.id])
      .map((r) => ({ item: byId[r.id], info: NUTRITION[r.id], qty: r.qty, on: true }));
    if (!scanRows.length) return setScanStatus("Couldn't match anything. Close this and add by hand.");
    setScanStatus("Check what's on your plate");
    renderScanRows();
  } catch (e) {
    setScanStatus(e.message || "Something went wrong");
  }
}

function renderScanRows() {
  const list = $("scan-list");
  list.innerHTML = "";
  scanRows.forEach((row, idx) => {
    const el = document.createElement("div");
    el.className = "scan-row";
    el.innerHTML =
      `<input type="checkbox" ${row.on ? "checked" : ""} aria-label="Include">` +
      `<div class="scan-name"></div>` +
      `<div class="scan-qty"><button aria-label="Less">&minus;</button><span>${row.qty}</span><button aria-label="More">+</button></div>` +
      `<div class="scan-cal">${Math.round(computeEntry(row.info, row.qty).calories)}</div>`;
    el.querySelector(".scan-name").textContent = row.item.name;
    el.querySelector("input").onchange = (e) => { row.on = e.target.checked; renderScanRows(); };
    const [minus, plus] = el.querySelectorAll(".scan-qty button");
    minus.onclick = () => { row.qty = Math.max(0.5, row.qty - 0.5); renderScanRows(); };
    plus.onclick = () => { row.qty += 0.5; renderScanRows(); };
    list.appendChild(el);
  });
  const picked = scanRows.filter((r) => r.on);
  const cals = Math.round(picked.reduce((s, r) => s + computeEntry(r.info, r.qty).calories, 0));
  $("scan-add").textContent = `Add ${picked.length} item${picked.length === 1 ? "" : "s"} · ${cals} cal`;
  $("scan-add").classList.toggle("hidden", !picked.length);
}

/* ---------------- init ---------------- */

async function init() {
  // Setup link looks like https://site/#t=SECRET. Stored once per browser/home-screen app.
  const t = new URLSearchParams(location.hash.slice(1)).get("t");
  if (t) localStorage.setItem("token", t);

  const { menu, nutrition } = await loadData();
  MENU = menu.items;
  NUTRITION = nutrition;
  for (const fav of FAVORITES) {
    NUTRITION[fav.recipeId] = { ...fav.nutrition, servingSize: fav.servingSize };
  }
  pickHall();
  render();

  // Pull the diary and goals from the server (the other browser may have logged), re-render if newer.
  syncKey("settings", getSettings, applySettings).then((changed) => changed && render());
  syncKey(todayKey(), getTodayLog, (v) => localStorage.setItem(todayKey(), JSON.stringify(v)))
    .then((changed) => changed && render());

  $("open-scan").onclick = () => $("scan-input").click();
  $("scan-input").onchange = (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (file) scanPhoto(file);
  };
  $("scan-cancel").onclick = () => $("scan-sheet").classList.add("hidden");
  $("scan-add").onclick = () => {
    for (const r of scanRows.filter((r) => r.on)) {
      addLogEntry(r.item.recipeId, r.item.name, r.info, r.qty, $("scan-meal").value);
    }
    $("scan-sheet").classList.add("hidden");
    render();
  };

  $("picker-back").onclick = closePicker;
  $("search").addEventListener("input", (e) => renderPicker(e.target.value));

  $("qty-minus").onclick = () => { pendingQty = Math.max(0.5, pendingQty - 0.5); updateQty(); };
  $("qty-plus").onclick = () => { pendingQty += 0.5; updateQty(); };
  $("qty-cancel").onclick = () => $("qty-sheet").classList.add("hidden");
  $("qty-confirm").onclick = () => {
    addLogEntry(pending.item.recipeId, pending.item.name, pending.info, pendingQty, pickerMeal);
    $("qty-sheet").classList.add("hidden");
    closePicker();
    render();
  };

  const macroFields = () => ({
    protein: Number($("goal-protein").value),
    carbs: Number($("goal-carbs").value),
    fat: Number($("goal-fat").value),
  });
  // What the sheet was opened showing — anything still equal to this is untouched.
  let goalPrefill = {};

  $("open-settings").onclick = () => {
    const goal = getGoal();
    goalPrefill = macroGoals(goal, getMacroOverrides());
    $("goal-input").value = goal;
    for (const key of ["protein", "carbs", "fat"]) $(`goal-${key}`).value = goalPrefill[key];
    $("goal-sheet").classList.remove("hidden");
  };
  $("goal-cancel").onclick = () => $("goal-sheet").classList.add("hidden");
  $("goal-save").onclick = () => {
    const v = Number($("goal-input").value);
    if (v >= 800 && v <= 6000) setGoal(v);
    saveMacroOverrides(resolveMacroOverrides(goalPrefill, macroFields(), getMacroOverrides()));
    $("goal-sheet").classList.add("hidden");
    render();
  };
}

init();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
