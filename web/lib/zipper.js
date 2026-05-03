import archiver from 'archiver';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

export function createZip({ briefId, comboId, clipsDir, extracted, combos, res }) {
  return new Promise((resolve, reject) => {
    const archive = archiver('zip', { zlib: { level: 6 } });
    archive.on('error', reject);
    archive.on('finish', resolve);
    archive.pipe(res);

    // Add all .mp4 files
    if (existsSync(clipsDir)) {
      for (const file of readdirSync(clipsDir)) {
        if (file.endsWith('.mp4')) {
          archive.file(path.join(clipsDir, file), { name: file });
        }
      }
    }

    // Build README.txt
    archive.append(buildReadme(briefId, comboId, extracted, combos), { name: 'README.txt' });

    archive.finalize();
  });
}

function buildReadme(briefId, comboId, extracted, combos) {
  const briefNum   = briefId.replace(/\D/g, '').padStart(2, '0');
  const wave1combo = extracted.wave1?.[comboId] ?? {};
  const combo      = combos[comboId] ?? {};
  const comboLabel = combo.label ?? wave1combo.label ?? `Combo ${comboId}`;
  const sep        = '='.repeat(50);

  const lines = [
    `Brief ${briefNum} — Nalena B${briefNum}`,
    `Combo ${comboId} — ${comboLabel}`,
    sep,
    '',
  ];

  if (wave1combo.hook || wave1combo.mechanism || wave1combo.cta) {
    lines.push('Recipe:');
    if (wave1combo.hook)      lines.push(`  Hook      : ${wave1combo.hook}`);
    if (wave1combo.mechanism) lines.push(`  Mechanism : ${wave1combo.mechanism}`);
    if (wave1combo.cta)       lines.push(`  CTA       : ${wave1combo.cta}`);
    if (wave1combo.creator)   lines.push(`  Creator   : ${wave1combo.creator}`);
    lines.push('');
  }

  lines.push('Clip sequence (edit in this order):');
  if (combo.sequence?.length) {
    let n = 1;
    for (const item of combo.sequence) {
      if (item.type === 'clip') {
        lines.push(`  ${String(n++).padStart(2, ' ')}. ${item.file}  [${item.beat}]`);
      } else if (item.type === 'manual_insert') {
        lines.push(`      ── Editor inserts Nalena product explainer at this point ──`);
      }
    }
  }

  lines.push('', sep, `Generated: ${new Date().toISOString()}`, '');
  return lines.join('\n');
}
