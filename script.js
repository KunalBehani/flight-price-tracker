const AVSTACK_KEY = "b0b65d8b33c9a908bc5639e62cfb1a30";
const API_BASE    = "https://api.aviationstack.com/v1";

const PRICE_TICK_MS = 30_000;

const MOCK_MIN = 49;
const MOCK_MAX = 899;

async function requestNotifyPermissionIfNeeded() {
  if (!("Notification" in window)) return;
  if (Notification.permission === "default") {
    try { await Notification.requestPermission(); } catch {}
  }
}
function webNotify(title, body) {
  if (!("Notification" in window)) return;
  if (Notification.permission !== "granted") return;
  new Notification(title, { body });
}

const $  = (sel, root=document) => root.querySelector(sel);
const $$ = (sel, root=document) => [...root.querySelectorAll(sel)];
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString() : "—");
const fmtUSD  = (n) => `$${Math.round(n).toLocaleString()}`;

const LS_KEY = "ilb_skytrack_prices_v1";
function loadPriceStore(){
  try { return JSON.parse(localStorage.getItem(LS_KEY) || "{}"); } catch { return {}; }
}
function savePriceStore(store){
  try { localStorage.setItem(LS_KEY, JSON.stringify(store)); } catch {}
}
let PRICE_STORE = loadPriceStore();

function hash32(str){
  let h = 2166136261 >>> 0;
  for (let i=0;i<str.length;i++){
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededUnit(seed){
  let x = seed || 123456789;
  x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
  return ((x >>> 0) % 1_000_000) / 1_000_000;
}

function initialMockPrice(f){
  const key = flightKey(f);
  const seed = hash32(key);
  const u = seededUnit(seed);
  const price = MOCK_MIN + u * (MOCK_MAX - MOCK_MIN);

  const adj = ( (f.airline?.length || 6) % 10 ) * 3;
  return Math.max(MOCK_MIN, Math.min(MOCK_MAX, price + adj));
}
function stepPrice(prev){
  const drift = (Math.random() - 0.5) * 0.24; 
  const next  = prev * (1 + drift);
  return Math.max(MOCK_MIN, Math.min(MOCK_MAX, next));
}


function flightKey(f){
  const code = (f.flightIata || f.flightIcao || "").trim();
  const dep  = f?.dep?.iata || "";
  const arr  = f?.arr?.iata || "";
  return `${code}|${dep}->${arr}`;
}

function renderFlightCard(f, budget){
  const key = flightKey(f);

  let cur = PRICE_STORE[key]?.price;
  if (typeof cur !== "number"){
    cur = initialMockPrice(f);
    PRICE_STORE[key] = { price: cur, ts: Date.now() };
    savePriceStore(PRICE_STORE);
  }

  const el = document.createElement("div");
  el.className = "flight-card";
  el.dataset.key = key;
  el.dataset.price = String(cur);

  if (budget && Number(cur) <= Number(budget)){
    el.classList.add("good-deal");
  }

  el.innerHTML = `
    <div style="font-weight:800;margin-bottom:6px;">
      ${f.airline} · ${f.flightIata || f.flightIcao || "—"}
    </div>
    <div class="muted" style="margin-bottom:8px;">Status: ${f.status}</div>

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:8px;">
      <div>
        <div><strong>Depart</strong> (${f.dep.iata})</div>
        <div class="muted">${f.dep.airport || ""}</div>
        <div class="muted">Sched: ${fmtTime(f.dep.scheduled)}</div>
        <div class="muted">Actual: ${fmtTime(f.dep.actual)}</div>
        ${f.dep.terminal || f.dep.gate ? `<div class="muted">T${f.dep.terminal||""} G${f.dep.gate||""}</div>` : ""}
      </div>
      <div>
        <div><strong>Arrive</strong> (${f.arr.iata})</div>
        <div class="muted">${f.arr.airport || ""}</div>
        <div class="muted">Sched: ${fmtTime(f.arr.scheduled)}</div>
        <div class="muted">Actual: ${fmtTime(f.arr.actual)}</div>
        ${f.arr.terminal || f.arr.gate ? `<div class="muted">T${f.arr.terminal||""} G${f.arr.gate||""}</div>` : ""}
      </div>
    </div>

    <div style="display:flex;align-items:baseline;gap:10px;">
      <div class="price" style="font-size:22px;font-weight:800;">${fmtUSD(cur)}</div>
      <div class="muted" style="font-size:12px;">(mock price)</div>
    </div>
  `;
  return el;
}

function renderEmpty(msg){
  const el = document.createElement("div");
  el.className = "card";
  el.innerHTML = `<p>${msg}</p>`;
  return el;
}

async function fetchFlights({ fromIata, toIata, date }) {
  const base =
    `${API_BASE}/flights` +
    `?access_key=${encodeURIComponent(AVSTACK_KEY)}` +
    `&dep_iata=${encodeURIComponent(fromIata)}` +
    `&arr_iata=${encodeURIComponent(toIata)}` +
    `&limit=100`;

  const urls = [];
  if (date) urls.push(`${base}&flight_date=${encodeURIComponent(date)}`);
  urls.push(base);

  let lastErr = "";
  for (let i = 0; i < urls.length; i++){
    const res  = await fetch(urls[i]);
    const text = await res.text();

    let json = null;
    try { json = JSON.parse(text); } catch {}

    if (res.status === 403) { 
      lastErr = json?.error?.message || "function_access_restricted";
      continue;
    }
    if (!res.ok) {
      const msg = json?.error?.message || res.statusText || "Unknown error";
      throw new Error(`Aviationstack ${res.status}: ${msg}`);
    }

    const data = Array.isArray(json?.data) ? json.data : [];
    return data.map((f) => ({
      airline: f?.airline?.name || f?.airline?.icao || f?.airline?.iata || "—",
      flightIata: f?.flight?.iata || f?.flight_iata || "",
      flightIcao: f?.flight?.icao || f?.flight_icao || "",
      status: f?.flight_status || f?.status || "—",
      dep: {
        iata: f?.departure?.iata || f?.dep_iata || fromIata,
        airport: f?.departure?.airport || "",
        terminal: f?.departure?.terminal || "",
        gate: f?.departure?.gate || "",
        scheduled: f?.departure?.scheduled || f?.departure?.scheduled_time || "",
        actual: f?.departure?.actual || f?.departure?.actual_time || "",
      },
      arr: {
        iata: f?.arrival?.iata || f?.arr_iata || toIata,
        airport: f?.arrival?.airport || "",
        terminal: f?.arrival?.terminal || "",
        gate: f?.arrival?.gate || "",
        scheduled: f?.arrival?.scheduled || f?.arrival?.scheduled_time || "",
        actual: f?.arrival?.actual || f?.arrival?.actual_time || "",
      }
    }));
  }

  throw new Error(
    lastErr
      ? `Aviationstack 403: ${lastErr} (date-based search may not be in your plan).`
      : `Aviationstack: request failed.`
  );
}

function toast(msg){
  let box = $("#toasts");
  if(!box){
    box = document.createElement("div");
    box.id = "toasts";
    Object.assign(box.style, {
      position:"fixed", right:"14px", bottom:"14px", zIndex:9999, display:"grid", gap:"8px",
    });
    document.body.appendChild(box);
  }
  const t = document.createElement("div");
  t.textContent = msg;
  Object.assign(t.style, {
    background:"rgba(20,20,20,.9)", color:"#fff", padding:"10px 12px",
    borderRadius:"10px", boxShadow:"0 6px 20px rgba(0,0,0,.35)", border:"1px solid rgba(255,255,255,.15)",
    maxWidth:"320px", fontSize:"13px"
  });
  box.appendChild(t);
  setTimeout(()=> t.remove(), 4200);
}

let PRICE_TIMER = null;
let CURRENT_KEYS = new Set();
let UNDER_BUDGET_ALERTED = new Set();

function startPriceTicker(budget){
  if (PRICE_TIMER) clearInterval(PRICE_TIMER);
  PRICE_TIMER = setInterval(()=>{

    $$(".flight-card").forEach(card => {
      const key = card.dataset.key;
      let prev = PRICE_STORE[key]?.price;
      if (typeof prev !== "number") return;

      const next = stepPrice(prev);
      PRICE_STORE[key] = { price: next, ts: Date.now() };
      savePriceStore(PRICE_STORE);

  
      card.dataset.price = String(next);
      const priceEl = card.querySelector(".price");
      if (priceEl) priceEl.textContent = fmtUSD(next);

      if (budget) {
        if (next <= Number(budget)) {
          if (!card.classList.contains("good-deal")) {
            card.classList.add("good-deal");
          }
          const ubKey = `ub|${key}|${Math.round(budget)}`;
          if (!UNDER_BUDGET_ALERTED.has(ubKey)) {
            UNDER_BUDGET_ALERTED.add(ubKey);
            toast(`🎉 Under budget: ${fmtUSD(next)} for ${key.split("|")[0]}`);
            webNotify("Under your budget!", `${key.split("|")[0]} now ${fmtUSD(next)}`);
          }
        } else {
          card.classList.remove("good-deal");
        }
      }

      
      if (next < prev) {

        card.animate([{ backgroundColor: "rgba(30, 200, 120, .25)" }, { backgroundColor: "transparent" }], { duration: 600 });
        toast(`🔻 Price dropped: ${key.split("|")[0]} → ${fmtUSD(next)} (was ${fmtUSD(prev)})`);
        webNotify("Price dropped!", `${key.split("|")[0]} now ${fmtUSD(next)} (was ${fmtUSD(prev)})`);
      }
    });
  }, PRICE_TICK_MS);
}

document.getElementById("searchForm").addEventListener("submit", async (e) => {
  e.preventDefault();

  const from   = $("#from").value.trim().toUpperCase();
  const to     = $("#to").value.trim().toUpperCase();
  const date   = $("#date").value;            
  const budget = $("#budget").value.trim();   

  const statusEl  = $("#status");
  const resultsEl = $("#results");
  resultsEl.innerHTML = "";
  statusEl.textContent = "🔎 Looking up flights…";

  if (!from || from.length !== 3 || !to || to.length !== 3){
    statusEl.textContent = "⚠️ Please enter valid 3-letter IATA codes (e.g., LHR, DXB).";
    return;
  }

  requestNotifyPermissionIfNeeded();
  UNDER_BUDGET_ALERTED.clear();
  CURRENT_KEYS.clear();

  try{
    const flights = await fetchFlights({ fromIata: from, toIata: to, date });

    if (!flights.length){
      resultsEl.appendChild(renderEmpty(`No flights found for ${from} → ${to}${date ? " on " + date : ""}.`));
      statusEl.textContent = "❌ No flights returned.";
      if (PRICE_TIMER) clearInterval(PRICE_TIMER);
      return;
    }

    
    flights.slice(0, 60).forEach(f => {
      const card = renderFlightCard(f, budget ? Number(budget) : null);
      resultsEl.appendChild(card);
      CURRENT_KEYS.add(card.dataset.key);
    });

    statusEl.textContent = `✅ Found ${flights.length} flight${flights.length>1?"s":""}. Prices update every ${Math.round(PRICE_TICK_MS/1000)}s.`;


    startPriceTicker(budget ? Number(budget) : null);


    if (date){
      
      const p = document.createElement("p");
      p.className = "muted";
      p.style.margin = "8px 4px 0";
      p.textContent = "Note: On some plans, date filtering may be limited. Showing live flights; mock prices update automatically.";
      document.querySelector(".search-card")?.appendChild(p);
    }
    if (budget){
      const p = document.createElement("p");
      p.className = "muted";
      p.style.margin = "8px 4px 0";
      p.textContent = "Mock prices are simulated for demo purposes and compared with your budget.";
      document.querySelector(".search-card")?.appendChild(p);
    }

  }catch(err){
    console.error(err);
    resultsEl.innerHTML = "";
    statusEl.textContent = `❌ ${String(err.message).replace(AVSTACK_KEY, "•••")}`;
    if (PRICE_TIMER) clearInterval(PRICE_TIMER);
  }
});





