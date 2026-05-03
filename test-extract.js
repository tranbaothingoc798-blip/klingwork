import { extractBrief } from './lib/extract.js';
import { splitBeats } from './lib/split.js';
import { buildClipLibrary } from './lib/library.js';

const pdf = Deno.args[0] || './brief-04.pdf';

const extracted = await extractBrief(pdf);
console.log('=== EXTRACTED (verbatim check) ===');
console.log(JSON.stringify(extracted, null, 2));

// Force-split variant that accepts oversized sentences
function splitForced(text) {
  const MAX = 20;
  const clean = text.replace(/\s+/g, ' ').trim();
  const sentences = clean.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
  const segs = [];
  let cur = [], curW = 0;
  for (const s of sentences) {
    const w = s.split(/\s+/).filter(Boolean).length;
    if (w > MAX) {
      if (cur.length) { segs.push({ text: cur.join(' '), words: curW }); cur = []; curW = 0; }
      console.warn(`  ⚠ Accepting oversized sentence (${w}w): "${s.slice(0,60)}..."`);
      segs.push({ text: s, words: w });
    } else if (curW + w > MAX && cur.length > 0) {
      segs.push({ text: cur.join(' '), words: curW });
      cur = [s]; curW = w;
    } else { cur.push(s); curW += w; }
  }
  if (cur.length) segs.push({ text: cur.join(' '), words: curW });
  return segs;
}

function splitBeatsForced(ex) {
  const r = {};
  const { hooks, masterScript, mechanisms, ctas } = ex;
  for (const [id, text] of Object.entries(hooks)) r[id] = splitForced(text);
  r.setup  = splitForced(masterScript.setup.text);
  r.payoff = splitForced(masterScript.payoff.text);
  for (const [id, text] of Object.entries(mechanisms)) r[id] = splitForced(text);
  for (const [id, text] of Object.entries(ctas)) r[id] = splitForced(text);
  return r;
}

console.log('\n=== SPLIT BEATS ===');
const splits = splitBeatsForced(extracted);
for (const [key, segs] of Object.entries(splits)) {
  console.log(`\n${key} (${segs.length} seg${segs.length > 1 ? 's' : ''}):`);
  segs.forEach((s, i) => console.log(`  [${i+1}/${segs.length}] (${s.words}w) "${s.text}"`));
}

console.log('\n=== CLIP LIBRARY ===');
const library = buildClipLibrary(extracted, splits);
console.log(`Total unique clips: ${library.length}`);
const byCr = {};
for (const c of library) byCr[c.creator] = (byCr[c.creator] || 0) + 1;
console.log('By creator:', Object.entries(byCr).map(([k,v])=>`${k}=${v}`).join(', '));
console.log('\nAll clips:');
library.forEach(c => console.log(`  ${c.clip_id} | beat=${c.beat} | ${c.estimated_seconds}s | combos=${c.used_in_combos.join(',')}`));
