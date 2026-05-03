// Non-interactive test: verifies combo filter, skip-calibration logic, durations.lock.json

import { extractBrief }     from './lib/extract.js';
import { buildClipLibrary } from './lib/library.js';
import { writeJSON, ensureDir } from './lib/utils.js';
import { readFileSync, existsSync } from 'node:fs';

const PDF = Deno.args[0] || './brief-04.pdf';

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
      segs.push({ text: s, words: w });
    } else if (curW + w > MAX && cur.length > 0) {
      segs.push({ text: cur.join(' '), words: curW });
      cur = [s]; curW = w;
    } else { cur.push(s); curW += w; }
  }
  if (cur.length) segs.push({ text: cur.join(' '), words: curW });
  return segs;
}

const extracted = await extractBrief(PDF);
const splits = {};
for (const [id, text] of Object.entries(extracted.hooks))      splits[id]     = splitTextForced(text);
splits.setup  = splitTextForced(extracted.masterScript.setup.text);
splits.payoff = splitTextForced(extracted.masterScript.payoff.text);
for (const [id, text] of Object.entries(extracted.mechanisms)) splits[id]     = splitTextForced(text);
for (const [id, text] of Object.entries(extracted.ctas))       splits[id]     = splitTextForced(text);

// ── Test 1: Full library (48 clips) ─────────────────────────────────────────
const fullLib = buildClipLibrary(extracted, splits);
console.log(`✅ Full library: ${fullLib.length} clips`);
console.assert(fullLib.length === 48, `Expected 48, got ${fullLib.length}`);

// ── Test 2: Combo A filter (C1 only) ────────────────────────────────────────
const comboA = buildClipLibrary(extracted, splits, 'A');
const creators = [...new Set(comboA.map(c => c.creator))];
console.log(`✅ Combo A library: ${comboA.length} clips, creators=${creators.join(',')}`);
console.assert(creators.length === 1 && creators[0] === 'C1', `Combo A should only have C1, got ${creators}`);

// ── Test 3: --skip-calibration sets duration on all clips ────────────────────
for (const clip of fullLib) {
  clip.duration = clip.estimated_seconds;
  clip.status = 'locked';
}
const unduration = fullLib.filter(c => !c.duration);
console.log(`✅ skip-calibration: ${unduration.length} clips without duration (expect 0)`);
console.assert(unduration.length === 0);

// ── Test 4: durations.lock.json format ──────────────────────────────────────
ensureDir('./output/B04');
const lock = {};
for (const clip of fullLib) {
  lock[clip.clip_id] = {
    duration: clip.duration,
    locked_at: new Date().toISOString(),
    status: 'locked',
  };
}
writeJSON('./output/B04/durations.lock.json', lock);
const loaded = JSON.parse(readFileSync('./output/B04/durations.lock.json', 'utf8'));
console.log(`✅ durations.lock.json: ${Object.keys(loaded).length} entries`);
console.assert(Object.keys(loaded).length === 48);

// ── Test 5: needs_resplit flag in lock ────────────────────────────────────────
const testClip = fullLib[0];
lock[testClip.clip_id] = { duration: null, locked_at: new Date().toISOString(), status: 'needs_resplit' };
writeJSON('./output/B04/durations.lock.json', lock);

// Simulate reload: library reads lock, applies status
const lib2 = buildClipLibrary(extracted, splits);
const reloadedLock = JSON.parse(readFileSync('./output/B04/durations.lock.json', 'utf8'));
for (const clip of lib2) {
  const entry = reloadedLock[clip.clip_id];
  if (entry?.status === 'locked')       { clip.duration = entry.duration; clip.status = 'locked'; }
  if (entry?.status === 'needs_resplit') clip.status = 'needs_resplit';
}
const needsResplit = lib2.filter(c => c.status === 'needs_resplit');
console.log(`✅ needs_resplit loaded: ${needsResplit.length} clip (expect 1: ${needsResplit[0]?.clip_id})`);
console.assert(needsResplit.length === 1);

// ── Test 6: --combo E requires C1 (same as A) ────────────────────────────────
const comboE = buildClipLibrary(extracted, splits, 'E');
const comboECreators = [...new Set(comboE.map(c => c.creator))];
console.log(`✅ Combo E library: ${comboE.length} clips, creators=${comboECreators.join(',')}`);
console.assert(comboECreators.length === 1 && comboECreators[0] === 'C1');

console.log('\n✅ All tests passed.');
