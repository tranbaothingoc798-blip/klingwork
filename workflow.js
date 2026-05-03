#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
dotenv.config();

import { extractBrief }          from './lib/extract.js';
import { splitBeats }            from './lib/split.js';
import { buildClipLibrary }      from './lib/library.js';
import { calibrateClips }        from './lib/calibrate.js';
import { uploadRefs }            from './lib/upload.js';
import { generateClips }         from './lib/generate.js';
import { generateCharacterRefs } from './lib/character.js';
import { getSpendSummary }       from './lib/spend.js';
import { buildCombos }           from './lib/combos.js';
import { buildReview }           from './lib/review.js';
import { confirm }               from './lib/prompt.js';
import { validateExtracted }     from './lib/validate.js';
import { writeJSON, ensureDir }  from './lib/utils.js';

// ── CLI args ──────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      a[key] = (argv[i + 1] && !argv[i + 1].startsWith('--')) ? argv[++i] : true;
    }
  }
  return a;
}

const args = parseArgs(process.argv.slice(2));

// ── Brief ID resolution ───────────────────────────────────────────────────────
// Priority: --brief-id flag > derived from --brief filename > 'B04' default
// e.g. brief-01.pdf → B01, brief-04.pdf → B04, vigomd-brief.pdf → fallback 'B04'
function deriveBriefId(briefPath) {
  if (!briefPath || typeof briefPath !== 'string') return null;
  const base = path.basename(briefPath, path.extname(briefPath)).toLowerCase();
  const m    = base.match(/(?:^|[^0-9])0*([1-9][0-9]*)(?:[^0-9]|$)/);
  return m ? `B${m[1].padStart(2, '0')}` : null;
}

const BRIEF_ID = (args['brief-id'] ?? deriveBriefId(args.brief) ?? 'B04').toUpperCase();

// Base output dir (all briefs land under output/<BRIEF_ID>/)
const OUTPUT    = `./output/${BRIEF_ID}`;

// Combo-specific output dir
const COMBO_DIR = args.combo ? path.join(OUTPUT, args.combo.toUpperCase()) : OUTPUT;

ensureDir(`${COMBO_DIR}/clips`);

// ── Route ─────────────────────────────────────────────────────────────────────
if (args.spend !== undefined) {
  printSpend(args.spend === true ? 'all' : args.spend);
  process.exit(0);
} else if (args['critique-only']) {
  await critiqueOnlyMode();
} else if (args['regen-character']) {
  await regenCharacterMode();
} else if (args.regen) {
  await regenMode();
} else if (args.resplit) {
  await resplitMode();
} else {
  await fullRun();
}

// ═════════════════════════════════════════════════════════════════════════════
// FULL PIPELINE
// ═════════════════════════════════════════════════════════════════════════════
async function fullRun() {
  const skipExtract = !!args['skip-extract'];

  if (!skipExtract && !args.brief) {
    console.error(
      `Usage: deno run -A workflow.js --brief ./brief-01.pdf \\\n` +
      `         [--brief-id B01] [--combo A] [--skip-extract]\n` +
      `         [--skip-calibration] [--recalibrate]\n` +
      `         [--skip-character-gen [--c1 ./refs/c1.jpg] ...]\n\n` +
      `  --brief-id    Override the brief ID derived from the filename (e.g. B01)\n` +
      `  --skip-extract  Load existing output/${BRIEF_ID}/extracted.json; skip PDF extraction`
    );
    process.exit(1);
  }

  // ── Step 1: Extract (or load existing) ────────────────────────────────────
  let extracted;
  if (skipExtract) {
    const ep = `${OUTPUT}/extracted.json`;
    if (!existsSync(ep)) {
      console.error(`[${BRIEF_ID}] --skip-extract: ${ep} not found. Run without --skip-extract first.`);
      process.exit(1);
    }
    extracted = JSON.parse(readFileSync(ep, 'utf8'));
    console.log(`\n[${BRIEF_ID}] Step 1 — Loaded existing extracted.json (--skip-extract).`);
  } else {
    console.log(`\n[${BRIEF_ID}] Step 1 — Extracting brief...\n`);
    try {
      extracted = await extractBrief(path.resolve(args.brief));
    } catch (err) {
      console.error(`[${BRIEF_ID}] Extraction failed:`, err.message);
      process.exit(1);
    }
    writeJSON(`${OUTPUT}/extracted.json`, extracted);
    console.log(JSON.stringify(extracted, null, 2));
    console.log(`\n[${BRIEF_ID}] extracted.json written to ${OUTPUT}/extracted.json`);
  }

  // ── Extraction validation ──────────────────────────────────────────────────
  const validationErrors = validateExtracted(extracted);
  if (validationErrors.length) {
    console.error(`\n[${BRIEF_ID}] ✗ Extraction validation failed — ${validationErrors.length} issue${validationErrors.length === 1 ? '' : 's'}:\n`);
    for (const e of validationErrors) console.error(`  • ${e}`);
    console.error('\nFix the brief and re-run.\n');
    process.exit(1);
  }
  console.log(`[${BRIEF_ID}] ✓ Extraction validated.\n`);

  // Validate --combo + required creator image
  if (args.combo) validateComboArgs(extracted, args);

  if (!skipExtract) {
    try {
      await confirm('Verify extraction above. Continue?');
    } catch {
      console.log(`[${BRIEF_ID}] Halted.`); process.exit(0);
    }
  }

  // ── Step 2: Split beats ────────────────────────────────────────────────────
  console.log(`\n[${BRIEF_ID}] Step 2 — Splitting beats into clips...`);
  let clipsPlanned;
  try {
    clipsPlanned = splitBeats(extracted);
  } catch (err) {
    if (err.oversizedSentence) {
      console.error(`\n[${BRIEF_ID}] ✗ HALT — oversized sentence detected:`);
      console.error(err.message);
      try {
        await confirm('\nTo continue accepting this long clip, press y:');
      } catch {
        console.log(`[${BRIEF_ID}] Halted. Edit the brief or adjust split logic.`); process.exit(1);
      }
      clipsPlanned = splitBeatsForce(extracted);
    } else {
      console.error(`[${BRIEF_ID}] Split failed:`, err.message); process.exit(1);
    }
  }
  writeJSON(`${OUTPUT}/clips_planned.json`, clipsPlanned);
  console.log(`[${BRIEF_ID}] clips_planned.json written.`);

  // ── Step 2.5: Character reference generation ───────────────────────────────
  await characterGenStep(extracted);

  // ── Step 3: Build clip library ─────────────────────────────────────────────
  console.log(`\n[${BRIEF_ID}] Step 3 — Building deduped clip library...`);
  const library = buildClipLibrary(extracted, clipsPlanned, args.combo?.toUpperCase() ?? null);
  writeJSON(`${COMBO_DIR}/clip_library.json`, library);
  console.log(`[${BRIEF_ID}] clip_library.json — ${library.length} unique clips.`);

  // ── Step 3.5: Manual Duration Calibration ─────────────────────────────────
  await calibrateStep(library);

  // ── Steps 4–9 ──────────────────────────────────────────────────────────────
  await runFromStep4(extracted, library);
}

// ═════════════════════════════════════════════════════════════════════════════
// RESPLIT MODE
// ═════════════════════════════════════════════════════════════════════════════
async function resplitMode() {
  const extractedPath    = `${OUTPUT}/extracted.json`;
  const clipsPlannedPath = `${OUTPUT}/clips_planned.json`;

  for (const p of [extractedPath, clipsPlannedPath]) {
    if (!existsSync(p)) {
      console.error(`[${BRIEF_ID}] ${p} not found — run the full pipeline first.`);
      process.exit(1);
    }
  }

  console.log(`\n[${BRIEF_ID}] --resplit — loading edited clips_planned.json...`);
  const extracted    = JSON.parse(readFileSync(extractedPath, 'utf8'));
  const clipsPlanned = JSON.parse(readFileSync(clipsPlannedPath, 'utf8'));

  // Rebuild library
  const library = buildClipLibrary(extracted, clipsPlanned, args.combo?.toUpperCase() ?? null);

  // Preserve matching lock entries; drop stale ones
  const lockPath = `${OUTPUT}/durations.lock.json`;
  if (existsSync(lockPath)) {
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    const currentIds = new Set(library.map(c => c.clip_id));
    let dropped = 0;
    for (const id of Object.keys(lock)) {
      if (!currentIds.has(id)) { delete lock[id]; dropped++; }
    }
    if (dropped) console.log(`[${BRIEF_ID}] Dropped ${dropped} stale lock entr${dropped === 1 ? 'y' : 'ies'}.`);
    writeFileSync(lockPath, JSON.stringify(lock, null, 2), 'utf8');
  }

  writeJSON(`${COMBO_DIR}/clip_library.json`, library);
  console.log(`[${BRIEF_ID}] Rebuilt library — ${library.length} clips.`);

  // Re-enter calibration for any new/unlocked clips
  await calibrateStep(library);
  await runFromStep4(extracted, library);
}

// ═════════════════════════════════════════════════════════════════════════════
// REGEN MODE  (Step 9 equivalent — re-fire flagged clips only)
// ═════════════════════════════════════════════════════════════════════════════
async function regenMode() {
  const flaggedPath = `${COMBO_DIR}/flagged.json`;
  if (!existsSync(flaggedPath)) {
    console.error(`[${BRIEF_ID}] No flagged.json found. Download it from review.html first.`);
    process.exit(1);
  }

  const { flagged_clips } = JSON.parse(readFileSync(flaggedPath, 'utf8'));
  if (!flagged_clips?.length) { console.log(`[${BRIEF_ID}] No clips flagged for regen.`); return; }

  const refsPath = `${OUTPUT}/refs.json`;
  if (!existsSync(refsPath)) {
    console.error(`[${BRIEF_ID}] refs.json not found — re-run full pipeline first.`); process.exit(1);
  }
  const refUrlCache = JSON.parse(readFileSync(refsPath, 'utf8'));

  const libraryPath = `${COMBO_DIR}/clip_library.json`;
  const library = JSON.parse(readFileSync(libraryPath, 'utf8'));

  console.log(`[${BRIEF_ID}] Regen — ${flagged_clips.length} flagged: ${flagged_clips.join(', ')}`);

  const toRegen = library.map(c => ({
    ...c,
    status: flagged_clips.includes(c.clip_id) ? 'pending' : c.status,
  }));

  const creatorPaths = {};
  for (const n of ['1','2','3','4']) {
    if (args[`c${n}`]) creatorPaths[`C${n}`] = args[`c${n}`];
  }

  // Load creator profiles for podcast prompt support in regen mode
  let regenCreatorProfiles = {};
  const regenExtractedPath = `${OUTPUT}/extracted.json`;
  if (existsSync(regenExtractedPath)) {
    try { regenCreatorProfiles = JSON.parse(readFileSync(regenExtractedPath, 'utf8')).creators ?? {}; } catch {}
  }
  const { updated, cache: updatedCache } = await generateClips(toRegen, creatorPaths, refUrlCache, COMBO_DIR, regenCreatorProfiles);
  writeJSON(refsPath, updatedCache);
  for (const c of updated) {
    if (flagged_clips.includes(c.clip_id) && c.status === 'done') c.status = 'regenerated';
  }

  writeJSON(libraryPath, updated);

  const combosPath = `${COMBO_DIR}/combos.json`;
  const combos = existsSync(combosPath) ? JSON.parse(readFileSync(combosPath, 'utf8')) : {};
  buildReview(updated, combos, COMBO_DIR, String(Date.now()));
  console.log(`[${BRIEF_ID}] ✓ Regen complete. Refresh review.html.`);
}

// ═════════════════════════════════════════════════════════════════════════════
// SHARED: Steps 4 – 9
// ═════════════════════════════════════════════════════════════════════════════
async function runFromStep4(extracted, library) {
  // ── Step 4: Cost preview ───────────────────────────────────────────────────
  console.log(`\n[${BRIEF_ID}] ${BRIEF_ID} — Wave 1 deduped clip library`);
  printCostPreview(library);
  try {
    await confirm('Continue?');
  } catch {
    console.log(`[${BRIEF_ID}] Halted after Step 4.`); process.exit(0);
  }

  // ── Step 5: Upload reference images ───────────────────────────────────────
  console.log(`\n[${BRIEF_ID}] Step 5 — Uploading reference images...`);
  const creatorNeeded = args.combo
    ? new Set([extracted.wave1[args.combo.toUpperCase()].creator])
    : null; // upload all provided

  const refArgs = {};
  for (const n of ['1','2','3','4']) {
    const key = `c${n}`;
    if (!args[key]) continue;
    const creator = `C${n}`;
    if (creatorNeeded && !creatorNeeded.has(creator)) continue;
    refArgs[creator] = args[key];
  }

  let refUrlCache;
  try {
    refUrlCache = await uploadRefs(refArgs);
  } catch (err) {
    console.error(`[${BRIEF_ID}] Upload failed:`, err.message); process.exit(1);
  }
  writeJSON(`${OUTPUT}/refs.json`, refUrlCache);

  // ── Step 6: Fire Kling jobs ────────────────────────────────────────────────
  console.log(`\n[${BRIEF_ID}] Step 6 — Firing Kling jobs...`);
  const { updated: updatedLibrary, cache: updatedCache } = await generateClips(library, refArgs, refUrlCache, COMBO_DIR, extracted.creators);
  writeJSON(`${OUTPUT}/refs.json`, updatedCache);
  writeJSON(`${COMBO_DIR}/clip_library.json`, updatedLibrary);

  // ── Step 7: Combo recipes ──────────────────────────────────────────────────
  console.log(`\n[${BRIEF_ID}] Step 7 — Generating combo recipes...`);
  const combos = buildCombos(extracted, updatedLibrary, args.combo?.toUpperCase() ?? null);
  writeJSON(`${COMBO_DIR}/combos.json`, combos);

  // ── Step 8: Review dashboard ───────────────────────────────────────────────
  console.log(`\n[${BRIEF_ID}] Step 8 — Generating review dashboard...`);
  buildReview(updatedLibrary, combos, COMBO_DIR);

  console.log(`\n[${BRIEF_ID}] ✓ Done. Open ${COMBO_DIR}/review.html to review clips.`);
}

// ═════════════════════════════════════════════════════════════════════════════
// CALIBRATION STEP (3.5)
// ═════════════════════════════════════════════════════════════════════════════
async function calibrateStep(library) {
  if (args['skip-calibration']) {
    console.log(`\n[${BRIEF_ID}] --skip-calibration: using auto estimates for all clips.`);
    for (const clip of library) {
      if (clip.status !== 'locked') {
        clip.duration = clip.estimated_seconds;
        clip.status = 'locked';
      }
    }
    writeJSON(`${COMBO_DIR}/clip_library.json`, library);
    return;
  }

  console.log(`\n[${BRIEF_ID}] Step 3.5 — Manual Duration Calibration`);
  console.log('Read each clip aloud and lock its actual duration.\n');

  const result = await calibrateClips(library, OUTPUT, {
    recalibrate: !!args.recalibrate,
  });

  // Persist updated durations to clip_library.json after calibration
  writeJSON(`${COMBO_DIR}/clip_library.json`, library);

  if (result.halted) {
    if (result.reason === 'quit') {
      // Progress saved — pipeline halted cleanly
    }
    // For 'needs_resplit', calibrateClips already printed the halt message
    process.exit(result.reason === 'quit' ? 0 : 1);
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// CHARACTER GEN STEP (2.5)
// ═════════════════════════════════════════════════════════════════════════════
async function characterGenStep(extracted) {
  if (args['skip-character-gen']) {
    console.log(`\n[${BRIEF_ID}] --skip-character-gen: using existing ref images.`);
    return;
  }

  console.log(`\n[${BRIEF_ID}] Step 2.5 — Character reference generation...`);
  const noLlm = !!args['no-llm'];
  try {
    await generateCharacterRefs(extracted, BRIEF_ID, {
      regenCreator: args['regen-character'] || null,
      skipCritique: noLlm || !!args['no-critique'],
      noLlm,
      maxRegen:     args['max-regen'] ? parseInt(args['max-regen'], 10) : 2,
    });
  } catch (err) {
    console.error(`[${BRIEF_ID}] Character gen failed:`, err.message);
    process.exit(1);
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// CRITIQUE ONLY MODE  (Phase 1.5 on existing candidates, no image regen)
// ═════════════════════════════════════════════════════════════════════════════
async function critiqueOnlyMode() {
  const creatorId = typeof args['critique-only'] === 'string'
    ? args['critique-only'].toUpperCase()
    : null;

  if (!creatorId) {
    console.error(`[${BRIEF_ID}] --critique-only requires a creator ID, e.g. --critique-only C4`);
    process.exit(1);
  }

  const extractedPath = `${OUTPUT}/extracted.json`;
  if (!existsSync(extractedPath)) {
    console.error(`[${BRIEF_ID}] extracted.json not found — run the full pipeline first.`);
    process.exit(1);
  }
  const extracted = JSON.parse(readFileSync(extractedPath, 'utf8'));

  console.log(`\n[${BRIEF_ID}] Running critique-only for ${creatorId}...`);
  try {
    await generateCharacterRefs(extracted, BRIEF_ID, {
      regenCreator: creatorId,
      critiqueOnly: true,
      maxRegen:     args['max-regen'] ? parseInt(args['max-regen'], 10) : 2,
      skipCritique: false,
    });
  } catch (err) {
    console.error(`[${BRIEF_ID}] Critique failed:`, err.message);
    process.exit(1);
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// REGEN CHARACTER MODE  (standalone re-fire for one creator)
// ═════════════════════════════════════════════════════════════════════════════
async function regenCharacterMode() {
  const extractedPath = `${OUTPUT}/extracted.json`;
  if (!existsSync(extractedPath)) {
    console.error(`[${BRIEF_ID}] extracted.json not found — run the full pipeline first.`);
    process.exit(1);
  }
  const extracted = JSON.parse(readFileSync(extractedPath, 'utf8'));
  const creatorId = typeof args['regen-character'] === 'string'
    ? args['regen-character'].toUpperCase()
    : null;

  if (!creatorId) {
    console.error(`[${BRIEF_ID}] --regen-character requires a creator ID, e.g. --regen-character C4`);
    process.exit(1);
  }

  console.log(`\n[${BRIEF_ID}] Regenerating character refs for ${creatorId}...`);
  try {
    await generateCharacterRefs(extracted, BRIEF_ID, { regenCreator: creatorId });
  } catch (err) {
    console.error(`[${BRIEF_ID}] Character regen failed:`, err.message);
    process.exit(1);
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// HELPERS
// ═════════════════════════════════════════════════════════════════════════════
function validateComboArgs(extracted, args) {
  const comboId = args.combo.toUpperCase();
  const validCombos = Object.keys(extracted.wave1);
  if (!validCombos.includes(comboId)) {
    console.error(`[${BRIEF_ID}] Invalid --combo "${comboId}". Valid: ${validCombos.join(', ')}`);
    process.exit(1);
  }

  // Creator ref only required when --skip-character-gen is set and no beats.json exists
  if (args['skip-character-gen']) {
    const creator  = extracted.wave1[comboId].creator;
    const lower    = creator.toLowerCase();
    const flagKey  = `c${creator.slice(1)}`;
    const hasBeats = existsSync(`refs/${BRIEF_ID.toLowerCase()}/${lower}-beats.json`);
    if (!hasBeats && !args[flagKey]) {
      console.error(
        `[${BRIEF_ID}] Combo ${comboId} requires creator ${creator} ref.\n` +
        `      Either omit --skip-character-gen to auto-generate refs,\n` +
        `      or pass --${flagKey} ./path/to/image.jpg`
      );
      process.exit(1);
    }
  }
}

function printSpend(window) {
  const s = getSpendSummary({ window });
  const WIN_LABELS = { today: 'Today', week: 'Last 7 days', month: 'Last 30 days', all: 'All time' };
  const label = WIN_LABELS[window] ?? window;
  console.log(`\n${'─'.repeat(48)}`);
  console.log(`  Spend report — ${label}`);
  console.log(`${'─'.repeat(48)}`);
  console.log(`  Total clips fired : ${s.total_clips_fired}`);
  console.log(`  Total cost        : $${s.total_cost_usd.toFixed(2)}`);
  console.log(`  Avg cost / clip   : $${s.avg_cost_per_clip.toFixed(4)}`);
  if (Object.keys(s.by_brief).length) {
    console.log(`\n  By brief:`);
    for (const [id, b] of Object.entries(s.by_brief)) {
      console.log(`    ${id}  ${b.clips} clips  $${b.cost.toFixed(2)}`);
    }
  }
  if (Object.keys(s.by_status).length) {
    console.log(`\n  By status:`);
    for (const [st, n] of Object.entries(s.by_status)) {
      console.log(`    ${st.padEnd(12)} ${n}`);
    }
  }
  console.log(`${'─'.repeat(48)}\n`);
}

function printCostPreview(library) {
  const byCr = {};
  for (const c of library) byCr[c.creator] = (byCr[c.creator] || 0) + 1;
  const avgSec = library.reduce((s, c) => s + (c.duration ?? c.estimated_seconds), 0) / library.length;
  const runtimeMin = ((library.length / 3) * (avgSec + 60)).toFixed(1);
  console.log(`Total unique clips: ${library.length}`);
  console.log(`By creator: ${Object.entries(byCr).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  console.log(`Estimated runtime: ~${runtimeMin} minutes at 3 concurrent`);
}

// Splits beats without throwing on oversized sentences
function splitBeatsForce(extracted) {
  const { hooks, masterScript, mechanisms, ctas } = extracted;
  const r = {};
  const split = text => splitTextForced(text);
  for (const [id, text] of Object.entries(hooks))      r[id]     = split(text);
  r.setup  = split(masterScript.setup.text);
  r.payoff = split(masterScript.payoff.text);
  for (const [id, text] of Object.entries(mechanisms)) r[id]     = split(text);
  for (const [id, text] of Object.entries(ctas))       r[id]     = split(text);
  return r;
}

function splitTextForced(text) {
  const MAX = 20;
  const clean = text.replace(/\s+/g, ' ').trim();
  const sentences = clean.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
  const segs = [];
  let cur = [], curW = 0;
  for (const s of sentences) {
    const w = s.split(/\s+/).filter(Boolean).length;
    if (w > MAX) {
      if (cur.length) { segs.push({ text: cur.join(' '), words: curW }); cur = []; curW = 0; }
      console.warn(`[${BRIEF_ID}] ⚠ Accepting oversized sentence (${w}w): "${s.slice(0, 60)}..."`);
      segs.push({ text: s, words: w });
    } else if (curW + w > MAX && cur.length > 0) {
      segs.push({ text: cur.join(' '), words: curW });
      cur = [s]; curW = w;
    } else { cur.push(s); curW += w; }
  }
  if (cur.length) segs.push({ text: cur.join(' '), words: curW });
  return segs;
}
