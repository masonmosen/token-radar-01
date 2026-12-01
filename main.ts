// Token launch radar — entrypoint.
//
// Reads a sealed DefiLlama snapshot, scores every watchlist protocol plus
// the early radar below the floor, and writes the board, the dashboard
// data, the dashboard files, the screenshots and finally the dossier.
//
// Usage:
//   node main.ts --input <snapshot.json or directory> --output <dir>
// Defaults: --input /input (a directory means <dir>/snapshot.json),
// --output $MAKEFUN_OUTPUT_DIR, else /output.

import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
  copyFileSync,
  statSync,
  existsSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MODEL,
  assertSnapshot,
  assertBoard,
  buildBoard,
  type SnapshotDoc,
} from "./lib/model.ts";
import { buildDossier } from "./vendor/makefun-board.ts";

interface Cli {
  input: string;
  output: string;
}

function usageError(message: string): never {
  process.stderr.write(`error: ${message}\n`);
  process.exit(1);
}

function parseCli(argv: string[]): Cli {
  let input = "/input";
  let output = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--input" && i + 1 < argv.length) input = argv[++i];
    else if (arg === "--output" && i + 1 < argv.length) output = argv[++i];
    else if (arg.startsWith("--input=")) input = arg.slice("--input=".length);
    else if (arg.startsWith("--output=")) output = arg.slice("--output=".length);
    else usageError(`unknown argument: ${arg}`);
  }
  return { input, output };
}

function resolveSnapshotPath(input: string): string {
  let path = input;
  if (existsSync(path) && statSync(path).isDirectory()) {
    path = join(path, "snapshot.json");
  }
  if (!existsSync(path)) usageError(`snapshot file not found: ${path}`);
  return path;
}

function readSnapshot(path: string): SnapshotDoc {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    usageError(`cannot read snapshot ${path}: ${(err as Error).message}`);
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text!);
  } catch (err) {
    usageError(`snapshot is not valid JSON: ${(err as Error).message}`);
  }
  try {
    assertSnapshot(doc);
  } catch (err) {
    usageError(`invalid snapshot: ${(err as Error).message}`);
  }
  return doc as SnapshotDoc;
}

const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function copyDirFiltered(srcDir: string, dstDir: string, checkName?: (name: string) => void): string[] {
  mkdirSync(dstDir, { recursive: true });
  const names = readdirSync(srcDir).filter((n) => !n.startsWith(".")).sort();
  for (const name of names) {
    if (checkName) checkName(name);
    const src = join(srcDir, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(dstDir, name));
  }
  return names;
}

function main(): void {
  const cli = parseCli(process.argv.slice(2));
  const snapshotPath = resolveSnapshotPath(cli.input);
  const snapshot = readSnapshot(snapshotPath);
  const outDir = cli.output;

  const { rows, live, earlySize } = buildBoard(snapshot);
  try {
    assertBoard(rows, snapshot.watchlist);
  } catch (err) {
    usageError(`board failed validation: ${(err as Error).message}`);
  }

  // The radar object the dashboard page loads. Rows are compact: the page
  // recomputes farm plans and implied values from these figures.
  const radar = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: MODEL,
    model_version: "radar-2",
    watchlist: [...snapshot.watchlist],
    watchlist_size: snapshot.watchlist.length,
    board_size: rows.length,
    early_size: earlySize,
    live_size: live.length,
    rows: rows.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      mcap_usd: r.mcap_usd,
      listed_at: r.listed_at,
      age_days: r.age_days,
      implied_value_usd: r.implied_value_usd,
      growth_multiplier: r.model.growth_multiplier,
      age_multiplier: r.model.age_multiplier,
      breadth_multiplier: r.model.breadth_multiplier,
    })),
    live,
  };

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "board.json"), JSON.stringify({ rows }, null, 2) + "\n");
  writeFileSync(join(outDir, "data.js"), `window.RADAR=${JSON.stringify(radar)};\n`);

  // Dashboard files (index.html, app.css, app.js), resolved next to this file.
  const repoDir = dirname(fileURLToPath(import.meta.url));
  const dashDir = join(outDir, "dashboard");
  const dashFiles = copyDirFiltered(join(repoDir, "dashboard"), dashDir);
  if (dashFiles.length === 0) usageError("dashboard directory is empty");

  // Screenshots: at least three, with safe file names.
  const shots = copyDirFiltered(join(repoDir, "screenshots"), join(outDir, "screenshots"), (name) => {
    if (!SHOT_NAME.test(name)) usageError(`bad screenshot name: ${name}`);
  });
  if (shots.length < 3) usageError(`need at least 3 screenshots, found ${shots.length}`);

  // Dossier last: it reads everything written above.
  const dossierBytes = buildDossier(outDir, {
    text_max_bytes: 65536,
    screenshots: { max: 4, max_bytes: 524288 },
    dashboard: { max_files: 400, max_bytes: 4194304 },
  });
  writeFileSync(join(outDir, "dossier.json"), dossierBytes);

  const top = rows[0];
  console.log(
    `token radar: ${snapshot.protocols.length} protocols, ` +
      `${snapshot.watchlist.length} watchlist, ${rows.length} rows scored ` +
      `(${earlySize} early), ${live.length} live set aside`,
  );
  if (top) {
    console.log(`top: ${top.name} $${top.implied_value_usd.toLocaleString("en-US")}`);
  }
  console.log(`wrote ${outDir}`);
}

main();
