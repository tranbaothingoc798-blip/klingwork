import express from 'express';
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
dotenv.config();

import { getSpendSummary } from './lib/spend.js';
import { regenClip }       from './web/lib/regen.js';
import { createZip }       from './web/lib/zipper.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT    = path.join(__dirname, 'output');
const PORT      = Number(process.env.PORT ?? 3000);
const PASSWORD  = process.env.REVIEW_PASSWORD ?? 'changeme';

const BRIEF_LABELS = { B04: 'The Maintenance Truth' };
function briefLabel(id) { return BRIEF_LABELS[id] ?? id; }

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'web', 'public')));

// ── Auth ──────────────────────────────────────────────────────────────────────
app.post('/api/auth', (req, res) => {
  req.body?.password === PASSWORD
    ? res.json({ ok: true })
    : res.status(401).json({ ok: false, error: 'Wrong password' });
});

// ── Briefs ────────────────────────────────────────────────────────────────────
app.get('/api/briefs', (_req, res) => {
  try {
    const result = {};
    if (!existsSync(OUTPUT)) return res.json(result);

    for (const briefId of readdirSync(OUTPUT)) {
      const briefDir     = path.join(OUTPUT, briefId);
      if (!statSync(briefDir).isDirectory()) continue;
      const extractedPath = path.join(briefDir, 'extracted.json');
      if (!existsSync(extractedPath)) continue;

      const extracted = JSON.parse(readFileSync(extractedPath, 'utf8'));
      const num       = briefId.replace(/\D/g, '').padStart(2, '0');
      result[briefId] = { label: `Brief ${num} — ${briefLabel(briefId)}`, combos: {} };

      for (const comboId of readdirSync(briefDir)) {
        const comboDir = path.join(briefDir, comboId);
        if (!statSync(comboDir).isDirectory()) continue;
        const libPath  = path.join(comboDir, 'clip_library.json');
        if (!existsSync(libPath)) continue;

        const library   = JSON.parse(readFileSync(libPath, 'utf8'));
        const comboMeta = extracted.wave1?.[comboId];
        result[briefId].combos[comboId] = {
          label:      comboMeta?.label ?? `Combo ${comboId}`,
          clip_count: library.length,
        };
      }
    }
    res.json(result);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Clip library ──────────────────────────────────────────────────────────────
app.get('/api/brief/:briefId/combo/:comboId', (req, res) => {
  try {
    const { briefId, comboId } = req.params;
    const libPath = path.join(OUTPUT, briefId, comboId, 'clip_library.json');
    if (!existsSync(libPath)) return res.status(404).json({ error: 'Not found' });

    const library = JSON.parse(readFileSync(libPath, 'utf8'));
    res.json({
      clips: library.map(c => ({
        ...c,
        video_url: `/clips/${briefId}/${comboId}/${c.clip_id}.mp4`,
      })),
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Serve mp4s ────────────────────────────────────────────────────────────────
app.get('/clips/:briefId/:comboId/:filename', (req, res) => {
  const { briefId, comboId, filename } = req.params;
  const filePath = path.join(OUTPUT, briefId, comboId, 'clips', filename);
  if (!existsSync(filePath)) return res.status(404).send('Not found');
  res.sendFile(filePath);
});

// ── Regen (SSE) ───────────────────────────────────────────────────────────────
app.post('/api/brief/:briefId/combo/:comboId/regen', async (req, res) => {
  const { briefId, comboId } = req.params;
  const { clip_id }          = req.body ?? {};

  res.setHeader('Content-Type',  'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection',    'keep-alive');
  res.flushHeaders();

  const sse = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  try {
    const libPath   = path.join(OUTPUT, briefId, comboId, 'clip_library.json');
    const refsPath  = path.join(OUTPUT, briefId, 'refs.json');
    const clipsDir  = path.join(OUTPUT, briefId, comboId, 'clips');

    if (!existsSync(libPath))  throw new Error('clip_library.json not found');
    if (!existsSync(refsPath)) throw new Error('refs.json not found');

    const library    = JSON.parse(readFileSync(libPath,  'utf8'));
    const refUrlCache = JSON.parse(readFileSync(refsPath, 'utf8'));
    const clip       = library.find(c => c.clip_id === clip_id);
    if (!clip) throw new Error(`Clip ${clip_id} not found in library`);

    const { status, error, clipUpdate } = await regenClip({
      briefId, comboId, clip, refUrlCache, clipsDir,
      onProgress: (p) => sse('progress', p),
    });

    // Persist updated refs cache
    writeFileSync(refsPath, JSON.stringify(refUrlCache, null, 2), 'utf8');

    // Update clip_library.json
    const updated = library.map(c => c.clip_id === clip_id ? { ...c, ...clipUpdate } : c);
    writeFileSync(libPath, JSON.stringify(updated, null, 2), 'utf8');

    if (status === 'done') {
      sse('complete', { status: 'done', video_url: `/clips/${briefId}/${comboId}/${clip_id}.mp4?v=${Date.now()}` });
    } else {
      sse('complete', { status: 'failed', error });
    }
  } catch (e) {
    sse('complete', { status: 'failed', error: e.message });
  } finally {
    res.end();
  }
});

// ── Download zip ──────────────────────────────────────────────────────────────
app.get('/api/brief/:briefId/combo/:comboId/download', async (req, res) => {
  const { briefId, comboId } = req.params;
  try {
    const extractedPath = path.join(OUTPUT, briefId, 'extracted.json');
    const combosPath    = path.join(OUTPUT, briefId, comboId, 'combos.json');
    const clipsDir      = path.join(OUTPUT, briefId, comboId, 'clips');

    const extracted = existsSync(extractedPath) ? JSON.parse(readFileSync(extractedPath, 'utf8')) : {};
    const combos    = existsSync(combosPath)    ? JSON.parse(readFileSync(combosPath,    'utf8')) : {};
    const date      = new Date().toISOString().slice(0, 10);
    const filename  = `${briefId}-Combo${comboId}-clips-${date}.zip`;

    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Type', 'application/zip');

    await createZip({ briefId, comboId, clipsDir, extracted, combos, res });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Spend ─────────────────────────────────────────────────────────────────────
app.get('/api/spend', (req, res) => {
  const window = ['today', 'week', 'month', 'all'].includes(req.query.window)
    ? req.query.window : 'week';
  res.json(getSpendSummary({ window }));
});

// ── Start ─────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n  Nalena Review  →  http://localhost:${PORT}`);
  console.log(`  Password       →  ${PASSWORD}\n`);
});
