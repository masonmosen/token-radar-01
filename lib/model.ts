// Token launch radar — radar-2 scoring model.
//
// A pre-token protocol's implied launch value is its TVL scaled by a base
// multiple and three shape factors: recent growth, an inverted-U age curve
// that peaks two years after listing, and a bonus for operating on more
// than one chain. Every row also carries a seven-step farm plan derived
// only from its category, chains, TVL and age — never from its name.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface SnapshotDoc {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelBlock {
  base_multiple: number;
  growth_pct: number;
  growth_multiplier: number;
  age_multiplier: number;
  breadth_multiplier: number;
  age_days: number | null;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: string;
  age_days: number | null;
  implied_value_usd: number;
  model: ModelBlock;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface BoardBuild {
  rows: BoardRow[];
  live: LiveRow[];
  earlySize: number;
}

// The constants that define radar-2. The same object is shipped in data.js
// as `model`, so the dashboard page can recompute every row from it.
export const MODEL = {
  base_multiple: 0.25,
  growth_weight: 0.9,
  growth_min: -60,
  growth_max: 120,
  age_floor: 0.65,
  age_peak_bonus: 0.55,
  age_peak_days: 730,
  age_spread_days: 650,
  breadth_per_chain: 0.06,
  breadth_cap_chains: 5,
  unknown_age_days: 365,
};

const DAY_MS = 86400000;

function round4(x: number): number {
  return Math.round(x * 10000) / 10000;
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd == null && p.gecko_id == null && p.symbol == null;
}

// A name ending in a version marker ("Foo V2", "Foo v1.5", "Foo 2.0") is a
// versioned pool of an existing product, not a fresh protocol.
const VERSION_TAIL = /(?: [Vv]\d+(?:\.\d+)?|\d+\.\d+)$/;

export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category === "CEX") return false;
  if (VERSION_TAIL.test(p.name ?? "")) return false;
  return true;
}

// Whole days from the listing date to the snapshot date; null when the
// listing date is missing or unparseable. Never negative.
export function daysListed(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const listed = Date.parse(listedAt);
  const at = Date.parse(asOf);
  if (Number.isNaN(listed) || Number.isNaN(at)) return null;
  return Math.max(0, Math.floor((at - listed) / DAY_MS));
}

function clampedGrowth(change7d: number | null): number {
  const g = change7d ?? 0;
  return Math.min(Math.max(g, MODEL.growth_min), MODEL.growth_max);
}

export interface Score {
  implied: number;
  growthPct: number;
  growthMult: number;
  ageMult: number;
  breadthMult: number;
  ageDays: number | null;
}

export function scoreProtocol(p: SnapshotProtocol, asOf: string): Score {
  const growthPct = clampedGrowth(p.change_7d);
  const growthMult = 1 + (growthPct / 100) * MODEL.growth_weight;
  const ageDays = daysListed(p.listed_at ?? null, asOf);
  const ageForCurve = ageDays ?? MODEL.unknown_age_days;
  const z = (ageForCurve - MODEL.age_peak_days) / MODEL.age_spread_days;
  const ageMult = MODEL.age_floor + MODEL.age_peak_bonus * Math.exp(-(z * z));
  const chainCount = p.chains ? p.chains.length : 0;
  const extra = Math.min(Math.max(chainCount - 1, 0), MODEL.breadth_cap_chains);
  const breadthMult = 1 + extra * MODEL.breadth_per_chain;
  const implied = Math.max(
    1,
    Math.round(p.tvl_usd * MODEL.base_multiple * growthMult * ageMult * breadthMult),
  );
  return {
    implied,
    growthPct,
    growthMult: round4(growthMult),
    ageMult: round4(ageMult),
    breadthMult: round4(breadthMult),
    ageDays,
  };
}

// --- farm plan -------------------------------------------------------------

// Gas quotes are keyed by a case-insensitive substring of the chain name.
const CHEAP_GAS_CHAINS = [
  "base", "arbitrum", "optimism", "polygon", "unichain", "ink", "mode",
  "blast", "scroll", "linea", "zksync", "mantle", "katana", "sonic",
  "berachain", "monad", "sei", "sui", "aptos", "hyperliquid",
];

export function gasQuote(chain: string | null | undefined): string {
  const c = (chain ?? "").toLowerCase();
  if (c.includes("ethereum")) return "about $8 of gas";
  if (c.includes("solana")) return "under $0.10 of gas";
  if (c.includes("bitcoin")) return "about $3 of gas";
  for (const cheap of CHEAP_GAS_CHAINS) {
    if (c.includes(cheap)) return "about $1 of gas";
  }
  return "about $2 of gas";
}

// Category kinds, matched by case-insensitive substring in this order.
export function categoryKind(category: string | null | undefined): string {
  const c = (category ?? "").toLowerCase();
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

interface PlanKind {
  action: string;
  weekly: string;
}

const PLAN_KINDS: Record<string, PlanKind> = {
  lend: {
    action: "Supply USDC to the lending market.",
    weekly: "a deposit, a borrow or a repayment",
  },
  dex: {
    action: "Provide liquidity to the main pool.",
    weekly: "a swap, a deposit or a liquidity top-up",
  },
  bridge: {
    action: "Bridge USDC to the destination chain.",
    weekly: "a bridge or a swap on the destination chain",
  },
  stake: {
    action: "Stake the chain's staking asset.",
    weekly: "a stake, a restake or a claim of rewards",
  },
  perp: {
    action: "Deposit USDC as margin and open one small hedge.",
    weekly: "a small trade or a margin top-up",
  },
  predict: {
    action: "Fund the account and place one market position.",
    weekly: "a market position or a settlement claim",
  },
  vault: {
    action: "Deposit into a vault.",
    weekly: "a deposit, a swap or a vote",
  },
  stable: {
    action: "Mint or deposit the stable asset.",
    weekly: "a deposit, a swap or a vote",
  },
  rwa: {
    action: "Mint the yield asset.",
    weekly: "a deposit, a swap or a vote",
  },
  cover: {
    action: "Buy cover.",
    weekly: "a deposit, a swap or a vote",
  },
  other: {
    action: "Deposit USDC.",
    weekly: "a deposit, a swap or a vote",
  },
};

export function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 5000000000) return 250;
  if (tvlUsd >= 1000000000) return 150;
  if (tvlUsd >= 100000000) return 100;
  return 50;
}

export function holdFor(ageDays: number | null): number {
  if (ageDays == null) return 30;
  if (ageDays < 180) return 60;
  if (ageDays < 365) return 45;
  return 30;
}

function renderStep(action: string, cost: string, time: string): string {
  let s = `${action} Cost: ${cost}. Time: ${time}.`;
  if (s.length > 600) s = s.slice(0, 596) + "...";
  else if (s.length < 20) s += " Hold the position and check the protocol's own page.";
  return s;
}

export function farmStepsFor(p: SnapshotProtocol, ageDays: number | null): string[] {
  const capital = capitalFor(p.tvl_usd);
  const hold = holdFor(ageDays);
  const chains = p.chains ?? [];
  const gas1 = gasQuote(chains[0]);
  const kind = PLAN_KINDS[categoryKind(p.category)] ?? PLAN_KINDS.other;
  const steps: string[] = [];
  steps.push(renderStep(
    "Open a fresh wallet for this protocol and store its seed phrase offline, never in a screenshot or a chat.",
    "under $3 of gas for the first transaction",
    "5 minutes",
  ));
  steps.push(renderStep(
    kind.action,
    `$${capital} of capital and ${gas1}`,
    "15 minutes to set up",
  ));
  if (chains.length >= 2) {
    steps.push(renderStep(
      `Repeat the position on ${chains[1]} with half the capital.`,
      `$${capital / 2} of capital and ${gasQuote(chains[1])}`,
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
    `Do one qualifying weekly action, such as ${kind.weekly}, so the wallet stays active.`,
    "about $2 of gas a week",
    "10 minutes a week",
  ));
  steps.push(renderStep(
    `Hold the position for at least ${hold} days so the activity counts in more than one snapshot.`,
    `the $${capital} stays in the position`,
    `${hold} days`,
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

// --- board assembly ----------------------------------------------------------

function byTvlDescSlugAsc(a: SnapshotProtocol, b: SnapshotProtocol): number {
  if (b.tvl_usd !== a.tvl_usd) return b.tvl_usd - a.tvl_usd;
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}

function byImpliedDescSlugAsc(
  a: { implied: number; slug: string },
  b: { implied: number; slug: string },
): number {
  if (b.implied !== a.implied) return b.implied - a.implied;
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}

export function buildBoard(snapshot: SnapshotDoc): BoardBuild {
  const asOf = snapshot.as_of;
  const floor = snapshot.floor_usd;
  const watch = snapshot.watchlist ?? [];
  const watchSet = new Set(watch);
  const bySlug = new Map<string, SnapshotProtocol>();
  for (const p of snapshot.protocols) bySlug.set(p.slug, p);

  // Early radar: rankable protocols below the floor, biggest TVL first.
  const early = snapshot.protocols
    .filter((p) => isRankable(p) && p.tvl_usd < floor && !watchSet.has(p.slug))
    .sort(byTvlDescSlugAsc)
    .slice(0, 400);

  const chosen: SnapshotProtocol[] = [];
  for (const slug of watch) {
    const p = bySlug.get(slug);
    if (p) chosen.push(p);
  }
  for (const p of early) chosen.push(p);

  const scored = chosen.map((p) => {
    const s = scoreProtocol(p, asOf);
    return { p, s };
  });
  scored.sort((a, b) =>
    byImpliedDescSlugAsc({ implied: a.s.implied, slug: a.p.slug }, { implied: b.s.implied, slug: b.p.slug }),
  );

  const rows: BoardRow[] = scored.map(({ p, s }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category ?? null,
    chains: [...(p.chains ?? [])],
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d ?? null,
    mcap_usd: p.mcap_usd ?? null,
    listed_at: p.listed_at ?? null,
    gecko_id: p.gecko_id ?? null,
    symbol: p.symbol ?? null,
    token_status: "pre-token",
    age_days: s.ageDays,
    implied_value_usd: s.implied,
    model: {
      base_multiple: MODEL.base_multiple,
      growth_pct: s.growthPct,
      growth_multiplier: s.growthMult,
      age_multiplier: s.ageMult,
      breadth_multiplier: s.breadthMult,
      age_days: s.ageDays,
    },
    farm_steps: farmStepsFor(p, s.ageDays),
  }));

  // Live set: protocols that already have a token, set aside from ranking.
  const live: LiveRow[] = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== "CEX")
    .sort((a, b) => {
      const ma = a.mcap_usd ?? -1;
      const mb = b.mcap_usd ?? -1;
      if (mb !== ma) return mb - ma;
      if (b.tvl_usd !== a.tvl_usd) return b.tvl_usd - a.tvl_usd;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    })
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category ?? null,
      chains: [...(p.chains ?? [])],
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd ?? null,
      change_7d: p.change_7d ?? null,
    }));

  return { rows, live, earlySize: early.length };
}

// --- validation --------------------------------------------------------------

export function assertSnapshot(snapshot: unknown): asserts snapshot is SnapshotDoc {
  if (!snapshot || typeof snapshot !== "object") throw new Error("snapshot is not an object");
  const s = snapshot as Partial<SnapshotDoc>;
  if (typeof s.as_of !== "string" || !s.as_of) throw new Error("snapshot.as_of is missing");
  if (typeof s.source !== "string" || !s.source) throw new Error("snapshot.source is missing");
  if (typeof s.floor_usd !== "number" || !(s.floor_usd > 0)) {
    throw new Error("snapshot.floor_usd is missing or not positive");
  }
  if (!Array.isArray(s.protocols) || s.protocols.length === 0) {
    throw new Error("snapshot.protocols is missing or empty");
  }
  if (!Array.isArray(s.watchlist)) throw new Error("snapshot.watchlist is missing");
  for (const p of s.protocols) {
    if (typeof p.slug !== "string" || !p.slug) throw new Error("protocol without a slug");
    if (typeof p.name !== "string" || !p.name) throw new Error(`protocol ${p.slug} without a name`);
    if (!Array.isArray(p.chains)) throw new Error(`protocol ${p.slug} without a chains array`);
    if (typeof p.tvl_usd !== "number" || !(p.tvl_usd > 0)) {
      throw new Error(`protocol ${p.slug} without a positive tvl_usd`);
    }
  }
}

export function assertBoard(rows: BoardRow[], watchlist: string[]): void {
  if (rows.length === 0) throw new Error("board has no rows");
  for (const slug of watchlist) {
    if (!rows.some((r) => r.slug === slug)) {
      throw new Error(`watchlist slug missing from board: ${slug}`);
    }
  }
  rows.forEach((r, i) => {
    if (r.rank !== i + 1) throw new Error(`rank out of order at ${r.slug}: ${r.rank} != ${i + 1}`);
  });
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd > rows[i - 1].implied_value_usd) {
      throw new Error(`implied value rises at ${rows[i].slug}`);
    }
  }
  if (rows.length >= 2 && rows[0].implied_value_usd === rows[rows.length - 1].implied_value_usd) {
    throw new Error("every row shares one implied value");
  }
  for (const r of rows) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      throw new Error(`bad implied value at ${r.slug}: ${r.implied_value_usd}`);
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      throw new Error(`bad farm step count at ${r.slug}: ${r.farm_steps.length}`);
    }
    for (const s of r.farm_steps) {
      if (s.length < 20 || s.length > 600) {
        throw new Error(`bad farm step length at ${r.slug}: ${s.length}`);
      }
    }
  }
}
