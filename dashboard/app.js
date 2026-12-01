"use strict";
// Token Radar dashboard — renders window.RADAR (data.js) into #board.
// Model radar-2: implied value = TVL x 0.25 x growth x age x breadth.
// The page recomputes every row from the snapshot figures and checks the
// result against the number board.json carries.

// Pure: recompute a row's implied launch value from its figures and the
// model constants. Must match the value the pipeline wrote for the row.
function impliedOf(row, model) {
  const m = model || {};
  const base = m.base_multiple == null ? 0.25 : m.base_multiple;
  const gw = m.growth_weight == null ? 0.9 : m.growth_weight;
  const gmin = m.growth_min == null ? -60 : m.growth_min;
  const gmax = m.growth_max == null ? 120 : m.growth_max;
  const afloor = m.age_floor == null ? 0.65 : m.age_floor;
  const abonus = m.age_peak_bonus == null ? 0.55 : m.age_peak_bonus;
  const apeak = m.age_peak_days == null ? 730 : m.age_peak_days;
  const aspread = m.age_spread_days == null ? 650 : m.age_spread_days;
  const bper = m.breadth_per_chain == null ? 0.06 : m.breadth_per_chain;
  const bcap = m.breadth_cap_chains == null ? 5 : m.breadth_cap_chains;
  const unk = m.unknown_age_days == null ? 365 : m.unknown_age_days;
  const g = Math.min(Math.max(row.change_7d == null ? 0 : row.change_7d, gmin), gmax);
  const gm = 1 + (g / 100) * gw;
  let age = row.age_days;
  if (age == null) age = unk;
  const z = (age - apeak) / aspread;
  const am = afloor + abonus * Math.exp(-(z * z));
  const extra = Math.min(Math.max((row.chains ? row.chains.length : 0) - 1, 0), bcap);
  const bm = 1 + extra * bper;
  return Math.max(1, Math.round(row.tvl_usd * base * gm * am * bm));
}

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const entry of Object.entries(attrs)) {
      const k = entry[0];
      const v = entry[1];
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k === "html") node.innerHTML = v;
      else if (k === "style") node.style.cssText = v;
      else if (k.slice(0, 2) === "on" && typeof v === "function") {
        node.addEventListener(k.slice(2), v);
      } else if (v != null) node.setAttribute(k, v);
    }
  }
  if (children != null) {
    const list = Array.isArray(children) ? children : [children];
    for (const c of list) {
      if (c == null || c === false) continue;
      node.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
  }
  return node;
}

// --- formatting -------------------------------------------------------------

function money(n) {
  if (n == null) return "—";
  return "$" + Math.round(n).toLocaleString("en-US");
}

function pct(x) {
  if (x == null) return "—";
  const sign = x > 0 ? "+" : "";
  return sign + x.toFixed(2) + "%";
}

function ageText(days) {
  if (days == null) return "—";
  if (days < 30) return days + "d";
  if (days < 365) return Math.round(days / 30) + "mo";
  return (days / 365).toFixed(1) + "y";
}

function esc(s) {
  return String(s == null ? "" : s);
}

// --- app state --------------------------------------------------------------

const RADAR = window.RADAR;
const ROWS = RADAR.rows || [];
const LIVE = RADAR.live || [];
const WATCH = new Set(RADAR.watchlist || []);
const MODEL = RADAR.model || {};
const MAX_IMPLIED = ROWS.reduce((m, r) => Math.max(m, r.implied_value_usd || 0), 0);

const state = {
  q: "",
  cat: "",
  chain: "",
  wl: false,
  tab: "board",
  sel: "",
  sort: "rank",
};

function applyHash(h) {
  state.q = h.q || "";
  state.cat = h.cat || "";
  state.chain = h.chain || "";
  state.wl = !!h.wl;
  state.tab = h.tab === "live" ? "live" : "board";
  state.sel = h.sel || "";
  state.sort = h.sort || "rank";
}

function writeHash() {
  const p = new URLSearchParams();
  if (state.q) p.set("q", state.q);
  if (state.cat) p.set("cat", state.cat);
  if (state.chain) p.set("chain", state.chain);
  if (state.wl) p.set("wl", "1");
  if (state.tab === "live") p.set("tab", "live");
  if (state.sel) p.set("sel", state.sel);
  if (state.sort && state.sort !== "rank") p.set("sort", state.sort);
  const s = p.toString();
  history.replaceState(null, "", s ? "#" + s : location.pathname + location.search);
}

// --- filtering and sorting --------------------------------------------------

function visibleRows() {
  const q = state.q.trim().toLowerCase();
  let list = ROWS.filter((r) => {
    if (state.wl && !WATCH.has(r.slug)) return false;
    if (state.cat && r.category !== state.cat) return false;
    if (state.chain && !(r.chains || []).includes(state.chain)) return false;
    if (q) {
      const hay = [r.name, r.category, (r.chains || []).join(" ")].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const key = state.sort;
  const byNum = (f) => (a, b) => (f(b) == null ? -1 : f(b)) - (f(a) == null ? -1 : f(a));
  if (key === "tvl") list = list.slice().sort(byNum((r) => r.tvl_usd));
  else if (key === "change") list = list.slice().sort(byNum((r) => r.change_7d));
  else if (key === "age") list = list.slice().sort(byNum((r) => r.age_days));
  else if (key === "implied") list = list.slice().sort(byNum((r) => r.implied_value_usd));
  else list = list.slice().sort((a, b) => a.rank - b.rank);
  return list;
}

function countsBy(rows, pick) {
  const counts = new Map();
  for (const r of rows) {
    for (const v of pick(r)) counts.set(v, (counts.get(v) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
}

// --- farm plan (pure slice) -------------------------------------------------

function chainOf(row) {
  return (row.chains && row.chains[0]) || "";
}

function gasFor(chain) {
  const c = (chain || "").toLowerCase();
  if (c.includes("ethereum")) return "about $8 of gas";
  if (c.includes("solana")) return "under $0.10 of gas";
  if (c.includes("bitcoin")) return "about $3 of gas";
  const cheap = [
    "base", "arbitrum", "optimism", "polygon", "unichain", "ink", "mode",
    "blast", "scroll", "linea", "zksync", "mantle", "katana", "sonic",
    "berachain", "monad", "sei", "sui", "aptos", "hyperliquid",
  ];
  for (const name of cheap) {
    if (c.includes(name)) return "about $1 of gas";
  }
  return "about $2 of gas";
}

function kindOf(category) {
  const c = (category || "").toLowerCase();
  if (c.includes("lend") || c.includes("cdp") || c.includes("collateral")) return "lend";
  if (c.includes("dex") || c.includes("yield") || c.includes("leveraged farm")) return "dex";
  if (c.includes("bridge")) return "bridge";
  if (c.includes("staking") || c.includes("restak")) return "stake";
  if (c.includes("perpetual") || c.includes("derivative")) return "perp";
  if (c.includes("prediction")) return "predict";
  if (c.includes("curator") || c.includes("allocator")) return "vault";
  if (c.includes("stable")) return "stable";
  if (c.includes("rwa")) return "rwa";
  if (c.includes("insurance")) return "cover";
  return "other";
}

function planFor(kind) {
  switch (kind) {
    case "lend":
      return { action: "Supply USDC to the lending market.", weekly: "a deposit, a borrow or a repayment" };
    case "dex":
      return { action: "Provide liquidity to the main pool.", weekly: "a swap, a deposit or a liquidity top-up" };
    case "bridge":
      return { action: "Bridge USDC to the destination chain.", weekly: "a bridge or a swap on the destination chain" };
    case "stake":
      return { action: "Stake the chain's staking asset.", weekly: "a stake, a restake or a claim of rewards" };
    case "perp":
      return { action: "Deposit USDC as margin and open one small hedge.", weekly: "a small trade or a margin top-up" };
    case "predict":
      return { action: "Fund the account and place one market position.", weekly: "a market position or a settlement claim" };
    case "vault":
      return { action: "Deposit into a vault.", weekly: "a deposit, a swap or a vote" };
    case "stable":
      return { action: "Mint or deposit the stable asset.", weekly: "a deposit, a swap or a vote" };
    case "rwa":
      return { action: "Mint the yield asset.", weekly: "a deposit, a swap or a vote" };
    case "cover":
      return { action: "Buy cover.", weekly: "a deposit, a swap or a vote" };
    default:
      return { action: "Deposit USDC.", weekly: "a deposit, a swap or a vote" };
  }
}

function capitalFor(tvlUsd) {
  if (tvlUsd >= 5000000000) return 250;
  if (tvlUsd >= 1000000000) return 150;
  if (tvlUsd >= 100000000) return 100;
  return 50;
}

function holdFor(ageDays) {
  if (ageDays == null) return 30;
  if (ageDays < 180) return 60;
  if (ageDays < 365) return 45;
  return 30;
}

function renderStep(action, cost, time) {
  let s = action + " Cost: " + cost + ". Time: " + time + ".";
  if (s.length > 600) s = s.slice(0, 596) + "...";
  else if (s.length < 20) s += " Hold the position and check the protocol's own page.";
  return s;
}

function farmSteps(row) {
  const capital = capitalFor(row.tvl_usd);
  const hold = holdFor(row.age_days);
  const chains = row.chains || [];
  const gas1 = gasFor(chains[0]);
  const kind = planFor(kindOf(row.category));
  const steps = [];
  steps.push(renderStep(
    "Open a fresh wallet for this protocol and store its seed phrase offline, never in a screenshot or a chat.",
    "under $3 of gas for the first transaction",
    "5 minutes",
  ));
  steps.push(renderStep(kind.action, "$" + capital + " of capital and " + gas1, "15 minutes to set up"));
  if (chains.length >= 2) {
    steps.push(renderStep(
      "Repeat the position on " + chains[1] + " with half the capital.",
      "$" + capital / 2 + " of capital and " + gasFor(chains[1]),
      "10 minutes to set up",
    ));
  } else {
    steps.push(renderStep(
      "Run the first transaction on the main chain and confirm the position shows in the protocol's own app.",
      gas1,
      "10 minutes",
    ));
  }
  steps.push(renderStep(
    "Do one qualifying weekly action, such as " + kind.weekly + ", so the wallet stays active.",
    "about $2 of gas a week",
    "10 minutes a week",
  ));
  steps.push(renderStep(
    "Hold the position for at least " + hold + " days so the activity counts in more than one snapshot.",
    "the $" + capital + " stays in the position",
    hold + " days",
  ));
  steps.push(renderStep(
    "Check the protocol's own points or rewards page every week and note each snapshot date it announces.",
    "no fee to check, and never pay to claim",
    "10 minutes a week",
  ));
  steps.push(renderStep(
    "Write the wallet, the dates and every transaction in a farm log, and unwind if TVL falls by a third in one week.",
    "nothing but the log",
    "5 minutes",
  ));
  return steps;
}

function readHash() {
  const params = new URLSearchParams((location.hash || "").replace(/^#/, ""));
  return {
    q: params.get("q") || "",
    cat: params.get("cat") || "",
    chain: params.get("chain") || "",
    wl: params.get("wl") === "1",
    tab: params.get("tab") === "live" ? "live" : "board",
    sel: params.get("sel") || "",
    sort: params.get("sort") || "rank",
  };
}

// --- rendering ---------------------------------------------------------------

let refs = {};

function header() {
  return el("header", { class: "masthead" }, [
    el("div", { class: "masthead-inner" }, [
      el("div", { class: "brand" }, ["TOKEN ", el("span", { class: "mark", text: "RADAR" })]),
      el("div", { class: "tag", text: "DefiLlama protocol index" }),
      el("div", { class: "meta" }, [
        el("div", {}, ["Snapshot ", el("b", { text: RADAR.as_of })]),
        el("div", {}, ["Model ", el("b", { text: "radar-2" }), " · Floor ", el("b", { text: money(RADAR.floor_usd) })]),
      ]),
    ]),
  ]);
}

function lede() {
  const chains = new Set();
  for (const r of ROWS) for (const c of r.chains || []) chains.add(c);
  const facts = [
    ["Watchlist covered", String(RADAR.watchlist_size)],
    ["Pre-token rows scored", String(RADAR.board_size)],
    ["Early rows below the floor", String(RADAR.early_size)],
    ["Chains covered", String(chains.size)],
    ["Live-token protocols set aside", String(RADAR.live_size)],
    ["Snapshot", RADAR.as_of],
  ];
  return el("section", { class: "lede" }, [
    el("div", {}, [
      el("h1", { text: RADAR.watchlist_size + " watchlist protocols, ranked by implied value" }),
      el("p", { text: "The watchlist is the floor: every protocol on it is ranked by its implied launch value. The early radar adds every other rankable pre-token protocol below the floor, so the board covers the whole pre-token field instead of only the names already on a list." }),
      el("p", { text: "Implied value is TVL times a base multiple, shaped by recent growth, an age curve and a chain-breadth bonus. Protocols that already have a token are set aside in the live table and never ranked." }),
    ]),
    el("div", { class: "facts" }, facts.map(([k, v]) => el("div", { class: "fact" }, [
      el("div", { class: "k", text: k }),
      el("div", { class: "v", text: v }),
    ]))),
  ]);
}

function option(value, label) {
  return el("option", { value: value, text: label });
}

function controls() {
  const catCounts = countsBy(ROWS, (r) => [r.category || "—"]);
  const chainCounts = countsBy(ROWS, (r) => r.chains || []);
  const search = el("input", {
    type: "search",
    placeholder: "Search name, category or chain…",
    "aria-label": "Search protocols",
    value: state.q,
    oninput: (e) => { state.q = e.target.value; writeHash(); renderTables(); },
  });
  const catSel = el("select", {
    "aria-label": "Filter by category",
    onchange: (e) => { state.cat = e.target.value; writeHash(); renderTables(); },
  }, [
    option("", "All categories"),
    ...catCounts.map(([c, n]) => option(c, c + " (" + n + ")")),
  ]);
  catSel.value = state.cat;
  const chainSel = el("select", {
    "aria-label": "Filter by chain",
    onchange: (e) => { state.chain = e.target.value; writeHash(); renderTables(); },
  }, [
    option("", "All chains"),
    ...chainCounts.map(([c, n]) => option(c, c + " (" + n + ")")),
  ]);
  chainSel.value = state.chain;
  const wlBox = el("label", {}, [
    el("input", {
      type: "checkbox",
      checked: state.wl ? "checked" : null,
      onchange: (e) => { state.wl = e.target.checked; writeHash(); renderTables(); },
    }),
    " Watchlist only",
  ]);
  const tabs = el("div", { class: "tabs", role: "tablist" }, [
    el("button", {
      role: "tab",
      "aria-selected": state.tab === "board" ? "true" : "false",
      text: "Pre-token",
      onclick: () => { state.tab = "board"; writeHash(); renderTables(); },
    }),
    el("button", {
      role: "tab",
      "aria-selected": state.tab === "live" ? "true" : "false",
      text: "Live token",
      onclick: () => { state.tab = "live"; writeHash(); renderTables(); },
    }),
  ]);
  const count = el("span", { class: "count" });
  refs.search = search;
  refs.catSel = catSel;
  refs.chainSel = chainSel;
  refs.wlBox = wlBox;
  refs.tabs = tabs;
  refs.count = count;
  return el("div", { class: "controls" }, [search, catSel, chainSel, wlBox, tabs, count]);
}

function sortHeader(label, key) {
  const th = el("th", {
    class: state.sort === key ? "sorted" : "",
    text: label + (state.sort === key ? " ↓" : ""),
    onclick: () => { state.sort = key; writeHash(); renderTables(); },
  });
  return th;
}

function boardTable(rows) {
  const head = el("thead", {}, [el("tr", {}, [
    sortHeader("Rank", "rank"),
    el("th", { text: "Protocol" }),
    sortHeader("TVL", "tvl"),
    sortHeader("7d", "change"),
    sortHeader("Age", "age"),
    sortHeader("Implied value", "implied"),
    el("th", { text: "Token" }),
  ])]);
  const body = el("tbody", {}, rows.map((r) => {
    const chg = r.change_7d;
    const chgCls = chg == null ? "" : chg > 0 ? "pos" : chg < 0 ? "neg" : "";
    const width = MAX_IMPLIED ? Math.max(2, Math.round((r.implied_value_usd / MAX_IMPLIED) * 100)) : 0;
    const tr = el("tr", { class: r.rank <= 3 ? "top3" : "", onclick: () => openDetail(r.slug) }, [
      el("td", { class: "rank num", text: "#" + r.rank }),
      el("td", { class: "proto" }, [
        el("b", { text: r.name }),
        el("span", { class: "slug", text: r.slug + (WATCH.has(r.slug) ? " · watchlist" : "") }),
      ]),
      el("td", { class: "num", text: money(r.tvl_usd) }),
      el("td", { class: "num " + chgCls, text: pct(chg) }),
      el("td", { class: "num", text: ageText(r.age_days) }),
      el("td", { class: "imp-cell" }, [
        el("div", { class: "num", text: money(r.implied_value_usd) }),
        el("div", { class: "imp-bar", style: "width:" + width + "%" }),
      ]),
      el("td", {}, [el("span", { class: "badge", text: "Pre-token" })]),
    ]);
    return tr;
  }));
  if (rows.length === 0) {
    return el("div", { class: "empty", text: "No protocols match these filters." });
  }
  return el("table", { class: "board" }, [head, body]);
}

function liveTable() {
  const head = el("thead", {}, [el("tr", {}, [
    el("th", { text: "Status" }),
    el("th", { text: "Protocol" }),
    el("th", { text: "TVL" }),
    el("th", { text: "7d" }),
    el("th", { text: "Market cap" }),
    el("th", { text: "Token" }),
  ])]);
  const body = el("tbody", {}, LIVE.map((r) => {
    const chg = r.change_7d;
    const chgCls = chg == null ? "" : chg > 0 ? "pos" : chg < 0 ? "neg" : "";
    return el("tr", {}, [
      el("td", {}, [el("span", { class: "badge live", text: "Live" })]),
      el("td", { class: "proto" }, [
        el("b", { text: r.name }),
        el("span", { class: "slug", text: r.slug }),
      ]),
      el("td", { class: "num", text: money(r.tvl_usd) }),
      el("td", { class: "num " + chgCls, text: pct(chg) }),
      el("td", { class: "num", text: money(r.mcap_usd) }),
      el("td", {}, [el("span", { class: "badge live", text: "Live" })]),
    ]);
  }));
  return el("table", { class: "board" }, [head, body]);
}

function modelPanel() {
  const m = MODEL;
  const cells = [
    ["Base multiple", "TVL × " + (m.base_multiple == null ? "0.25" : m.base_multiple)],
    ["Growth weight", "7d change × " + (m.growth_weight == null ? "0.9" : m.growth_weight) + ", clamped " + (m.growth_min == null ? "-60" : m.growth_min) + "…+" + (m.growth_max == null ? "120" : m.growth_max) + "%"],
    ["Age curve", "peaks " + (m.age_peak_days == null ? "730" : m.age_peak_days) + " days after listing"],
    ["Breadth bonus", "+" + (m.breadth_per_chain == null ? "0.06" : m.breadth_per_chain) + " per extra chain, up to " + (m.breadth_cap_chains == null ? "5" : m.breadth_cap_chains)],
  ];
  return el("section", { class: "panel" }, [
    el("h2", {}, ["How the model works ", el("span", { class: "sub", text: "radar-2" })]),
    el("div", { class: "model-panel" }, [
      el("p", { text: "Implied value = TVL × 0.25 × growth × age × breadth. Growth is the seven-day TVL change, weighted 0.9 and clamped to −60…+120%. The age curve is an inverted U: it starts at 0.65, rises to 1.20 two years after listing, then fades — protocols that have survived two years without a token are the most likely to launch one. The breadth bonus adds 0.06 for every extra chain a protocol runs on, up to five extra chains." }),
      el("p", { text: "Unknown listing dates are treated as 365 days old. The board ranks pre-token protocols only; anything with a market cap, a Gecko id or a symbol is set aside in the live table." }),
      el("div", { class: "model-grid" }, cells.map(([k, v]) => el("div", { class: "model-cell" }, [
        el("div", { class: "k", text: k }),
        el("div", { class: "v", text: v }),
      ]))),
    ]),
  ]);
}

function openDetail(slug) {
  state.sel = slug;
  writeHash();
  renderDrawer();
}

function closeDetail() {
  state.sel = "";
  writeHash();
  renderDrawer();
}

function renderDrawer() {
  const drawer = refs.drawer;
  if (!drawer) return;
  const row = ROWS.find((r) => r.slug === state.sel);
  if (!row) {
    drawer.hidden = true;
    drawer.replaceChildren();
    return;
  }
  const recomputed = impliedOf(row, MODEL);
  const matches = recomputed === row.implied_value_usd;
  const growthPct = row.change_7d == null ? 0 : Math.min(Math.max(row.change_7d, -60), 120);
  const breakdown = [
    ["Base multiple", "× " + (MODEL.base_multiple == null ? "0.25" : MODEL.base_multiple)],
    ["Seven-day growth", pct(growthPct) + " → × " + (row.growth_multiplier == null ? "—" : row.growth_multiplier)],
    ["Age", (row.age_days == null ? "unknown (treated as 365 days)" : row.age_days + " days") + " · no token"],
    ["Chain count", String((row.chains || []).length) + " → breadth × " + (row.breadth_multiplier == null ? "—" : row.breadth_multiplier)],
    ["Age multiplier", "× " + (row.age_multiplier == null ? "—" : row.age_multiplier)],
    ["Growth multiplier", "× " + (row.growth_multiplier == null ? "—" : row.growth_multiplier)],
    ["Breadth multiplier", "× " + (row.breadth_multiplier == null ? "—" : row.breadth_multiplier)],
  ];
  const steps = farmSteps(row);
  drawer.replaceChildren(
    el("button", { class: "close", text: "Close ✕", onclick: closeDetail }),
    el("h2", { text: row.name }),
    el("p", { class: "sub", text: "Rank #" + row.rank + " · " + (row.category || "—") + " · " + (row.chains || []).join(", ") }),
    el("h3", { text: "Implied-value breakdown" }),
    el("ul", { class: "breakdown" }, [
      ...breakdown.map(([k, v]) => el("li", {}, [el("span", { text: k }), el("span", { class: "v", text: v })])),
      el("li", { class: "total" }, [el("span", { text: "Implied value" }), el("span", { class: "v", text: money(row.implied_value_usd) })]),
    ]),
    el("p", {}, [
      "This page recomputes the row from the snapshot figures: ",
      el("span", { class: matches ? "match-ok" : "match-bad", text: matches ? "matches board.json" : "differs from board.json" }),
      " (" + money(recomputed) + " vs " + money(row.implied_value_usd) + ").",
    ]),
    el("h3", { text: "Seven-step farm plan" }),
    el("ol", { class: "steps" }, steps.map((s) => {
      const cut = s.indexOf(" Cost: ");
      if (cut < 0) return el("li", { text: s });
      return el("li", {}, [
        document.createTextNode(s.slice(0, cut) + ". "),
        el("span", { class: "cost-time", text: s.slice(cut + 1) }),
      ]);
    })),
  );
  drawer.hidden = false;
}

function renderTables() {
  const list = visibleRows();
  refs.count.textContent = state.tab === "live"
    ? LIVE.length + " live-token protocols"
    : list.length + " of " + ROWS.length + " rows";
  refs.boardWrap.replaceChildren(
    state.tab === "live" ? liveTable() : boardTable(list),
  );
  refs.tabs.querySelectorAll("button").forEach((b, i) => {
    b.setAttribute("aria-selected", (i === 0) === (state.tab === "board") ? "true" : "false");
  });
  renderDrawer();
}

function build() {
  applyHash(readHash());
  const mount = document.getElementById("board");
  const boardWrap = el("section", { class: "panel" }, []);
  const drawer = el("div", {
    class: "drawer",
    role: "dialog",
    "aria-label": "Protocol detail",
    hidden: "hidden",
  });
  refs.boardWrap = boardWrap;
  refs.drawer = drawer;
  const shell = el("div", { class: "shell" }, [
    lede(),
    controls(),
    boardWrap,
    modelPanel(),
    el("p", { class: "foot", text: "Snapshot " + RADAR.as_of + " · Source: " + RADAR.source + " · Model radar-2" }),
  ]);
  mount.replaceChildren(header(), shell, drawer);
  renderTables();
}

window.addEventListener("hashchange", () => {
  applyHash(readHash());
  if (refs.search) refs.search.value = state.q;
  if (refs.catSel) refs.catSel.value = state.cat;
  if (refs.chainSel) refs.chainSel.value = state.chain;
  renderTables();
});

build();
