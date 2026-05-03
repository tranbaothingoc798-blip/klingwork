/**
 * scripts/backfill-spend.js
 *
 * Rebuilds spend.csv from scratch by scanning all clip_library.json files
 * and merging in manually-known historical rows that aren't recoverable from
 * the output directory alone.
 *
 * Run: deno run -A scripts/backfill-spend.js
 */

import { existsSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname  = path.dirname(fileURLToPath(import.meta.url));
const ROOT       = path.join(__dirname, '..');
const OUTPUT_DIR = path.join(ROOT, 'output');
const SPEND_FILE = path.join(ROOT, 'spend.csv');

const FALLBACK_TS = '2026-05-02T02:38:50.000Z';
const MODEL       = 'kling-3.0/video';
const HEADERS     = 'timestamp,brief_id,combo_id,clip_id,model,mode,duration_seconds,task_id,status,estimated_cost_usd';

const RATES = { std: 0.10, pro: 0.20, '4k': 0.40 };
function rate(mode) { return RATES[mode?.toLowerCase()] ?? RATES.std; }

// ── Manual entries ────────────────────────────────────────────────────────────
// Rows that cannot be recovered from clip_library.json alone:
//   - The one pro-mode task fired before API fixes (only the 5s clip completed)
//   - The 6 round-1 regen firings (setup_seg1 + M2_seg1 only regenerated once;
//     the other 4 clips also had a round-1 firing that the library can't tell
//     apart from round-2 since both are recorded as a single "regenerated" entry)
//
// Timestamps are approximate (derived from file mtimes of surrounding clips).
const MANUAL_ENTRIES = [
  // Brief   Combo  ClipId                      Mode  Dur  TaskId                            Status      Timestamp
  ['B04', 'A', 'C1_mechanism_M2_seg2',     'pro', 5,  'pro-run-C1_mechanism_M2_seg2',   'done',        '2026-05-02T01:45:00.000Z'],

  // Round-1 regens — fired for all 6 flagged clips
  ['B04', 'A', 'C1_mechanism_M2_seg2',     'std', 5,  'regen1-C1_mechanism_M2_seg2',    'regenerated', '2026-05-02T02:00:00.000Z'],
  ['B04', 'A', 'C1_payoff_seg1',           'std', 7,  'regen1-C1_payoff_seg1',          'regenerated', '2026-05-02T02:01:00.000Z'],
  ['B04', 'A', 'C1_payoff_seg3',           'std', 7,  'regen1-C1_payoff_seg3',          'regenerated', '2026-05-02T02:02:00.000Z'],
  ['B04', 'A', 'C1_setup_seg1',            'std', 7,  'regen1-C1_setup_seg1',           'regenerated', '2026-05-02T02:03:00.000Z'],
  ['B04', 'A', 'C1_mechanism_M2_seg1',     'std', 6,  'regen1-C1_mechanism_M2_seg1',    'regenerated', '2026-05-02T02:04:00.000Z'],
  ['B04', 'A', 'C1_cta_CTA1',             'std', 6,  'regen1-C1_cta_CTA1',             'regenerated', '2026-05-02T02:05:00.000Z'],
];

function manualRow([briefId, comboId, clipId, mode, dur, taskId, status, ts]) {
  const cost = (dur * rate(mode)).toFixed(4);
  return [ts, briefId, comboId, clipId, MODEL, mode, dur, taskId, status, cost].join(',');
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function getMtime(filePath) {
  try   { return statSync(filePath).mtime.toISOString(); }
  catch { return null; }
}

function pickTimestamp(clip, comboDir, forRegen = false) {
  if (forRegen) {
    if (clip.regenerated_at) return clip.regenerated_at;
    const mp4 = path.join(comboDir, 'clips', `${clip.clip_id}.mp4`);
    return getMtime(mp4) ?? FALLBACK_TS;
  }
  if (clip.generated_at) return clip.generated_at;
  if (clip.locked_at)    return clip.locked_at;
  const mp4 = path.join(comboDir, 'clips', `${clip.clip_id}.mp4`);
  if (clip.status === 'regenerated') return FALLBACK_TS;
  return getMtime(mp4) ?? FALLBACK_TS;
}

function makeRow(ts, briefId, comboId, clip, taskId, status, mode = 'std') {
  const duration = clip.duration ?? clip.estimated_seconds ?? 5;
  const cost     = (duration * rate(mode)).toFixed(4);
  return [ts, briefId, comboId, clip.clip_id, MODEL, mode, duration, taskId, status, cost].join(',');
}

function rowTimestamp(row) { return row.split(',')[0]; }

// ── Build all rows ────────────────────────────────────────────────────────────
const taskIds = new Set();
const tuples  = new Set();
const allRows = [];

function addRow(row) {
  const cols    = row.split(',');
  const taskId  = cols[7];
  const tuple   = `${cols[1]}|${cols[2]}|${cols[3]}|${cols[0]}`;
  if (taskIds.has(taskId) || tuples.has(tuple)) return false;
  taskIds.add(taskId);
  tuples.add(tuple);
  allRows.push(row);
  return true;
}

// 1. Manual entries first (so their task IDs are registered for dedup)
for (const entry of MANUAL_ENTRIES) addRow(manualRow(entry));

// 2. Scan output directory
if (!existsSync(OUTPUT_DIR)) {
  console.error(`output/ directory not found at ${OUTPUT_DIR}`);
  Deno.exit(1);
}

for (const briefId of readdirSync(OUTPUT_DIR)) {
  const briefDir = path.join(OUTPUT_DIR, briefId);
  if (!statSync(briefDir).isDirectory()) continue;

  for (const comboId of readdirSync(briefDir)) {
    const comboDir = path.join(briefDir, comboId);
    if (!statSync(comboDir).isDirectory()) continue;

    const libPath = path.join(comboDir, 'clip_library.json');
    if (!existsSync(libPath)) continue;

    const library = JSON.parse(readFileSync(libPath, 'utf8'));

    for (const clip of library) {
      const mp4Path   = path.join(comboDir, 'clips', `${clip.clip_id}.mp4`);
      const hasTaskId = Boolean(clip.task_id || clip.kie_task_id);
      const isDone    = clip.status === 'done' || clip.status === 'regenerated';
      const hasMp4    = existsSync(mp4Path);
      if (!hasTaskId && !isDone && !hasMp4) continue;

      // Original generation row
      const origTaskId = clip.task_id ?? `backfilled-orig-${clip.clip_id}`;
      const origTs     = pickTimestamp(clip, comboDir, false);
      addRow(makeRow(origTs, briefId, comboId, clip, origTaskId, 'done'));

      // Regen row (most recent regen — round 2 for clips regenerated twice)
      if (clip.status === 'regenerated') {
        const regenTaskId = clip.kie_task_id ?? `backfilled-regen-${clip.clip_id}`;
        const regenTs     = pickTimestamp(clip, comboDir, true);
        addRow(makeRow(regenTs, briefId, comboId, clip, regenTaskId, 'regenerated'));
      }
    }
  }
}

// ── Sort and write ────────────────────────────────────────────────────────────
allRows.sort((a, b) => rowTimestamp(a).localeCompare(rowTimestamp(b)));
writeFileSync(SPEND_FILE, HEADERS + '\n' + allRows.join('\n') + '\n', 'utf8');

// ── Summary ───────────────────────────────────────────────────────────────────
const total = allRows.reduce((s, r) => s + Number(r.split(',')[9]), 0);
const timestamps = allRows.map(rowTimestamp).sort();

console.log(`\nspend.csv rebuilt — ${allRows.length} rows`);
console.log(`Total cost  : $${total.toFixed(4)}`);
console.log(`Earliest    : ${timestamps[0]}`);
console.log(`Latest      : ${timestamps[timestamps.length - 1]}`);
console.log(`\nspend.csv → ${SPEND_FILE}\n`);
