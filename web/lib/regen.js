import { existsSync } from 'node:fs';
import path from 'node:path';
import { fireSingleClip, resolveSecondaryFilePath } from '../../lib/generate.js';
import { uploadFilePath } from '../../lib/upload.js';
import { logSpend, updateSpendStatus } from '../../lib/spend.js';

const KLING_MODEL = 'kling-3.0/video';
const KLING_MODE  = 'std';

// regenClip({ briefId, comboId, clip, refUrlCache, clipsDir, onProgress })
//   refUrlCache is mutated in place — caller saves refs.json after
//   onProgress({ status: 'firing'|'polling', elapsed_seconds? })
// Returns { status: 'done'|'failed', error?, clipUpdate }
export async function regenClip({ briefId, comboId, clip, refUrlCache, clipsDir, onProgress }) {
  const apiKey = process.env.KIE_API_KEY;
  if (!apiKey) throw new Error('KIE_API_KEY not set in environment');

  const refsDir = `./refs/${briefId.toLowerCase()}`;

  // Use the filename recorded when the clip was last fired, fall back to creator default
  const refFilename = clip.ref_image_used ?? `${clip.creator.toLowerCase()}.jpg`;
  const refFilePath = `${refsDir}/${refFilename}`;

  let refUrl = refUrlCache[refFilePath];
  if (!refUrl) {
    if (!existsSync(refFilePath)) throw new Error(`Ref image not found: ${refFilePath}`);
    console.log(`[Regen] Uploading ref: ${refFilename}`);
    refUrl = await uploadFilePath(refFilePath, apiKey);
    refUrlCache[refFilePath] = refUrl;
  }

  // Resolve secondary ref for podcast clips
  const secondaryFilePath = resolveSecondaryFilePath(clip, refsDir);
  let secondaryRefUrl = null;
  if (secondaryFilePath) {
    secondaryRefUrl = refUrlCache[secondaryFilePath];
    if (!secondaryRefUrl) {
      if (existsSync(secondaryFilePath)) {
        console.log(`[Regen] Uploading secondary ref: ${path.basename(secondaryFilePath)}`);
        secondaryRefUrl = await uploadFilePath(secondaryFilePath, apiKey);
        refUrlCache[secondaryFilePath] = secondaryRefUrl;
      }
    }
  }

  onProgress?.({ status: 'firing' });

  const result = await fireSingleClip({
    clip, refUrl, secondaryRefUrl, refFilename, clipsDir, apiKey,
    onProgress: (p) => {
      if (p.status === 'fired' && p.taskId) {
        logSpend({
          brief_id: briefId,
          combo_id: comboId,
          clip_id:  clip.clip_id,
          model:    KLING_MODEL,
          mode:     KLING_MODE,
          duration: clip.duration ?? clip.estimated_seconds,
          task_id:  p.taskId,
          status:   'pending',
        });
      }
      if (p.status === 'polling') {
        onProgress?.({ status: 'polling', elapsed_seconds: p.elapsed_seconds });
      }
    },
  });

  if (result.taskId) {
    updateSpendStatus(result.taskId, result.status === 'done' ? 'done' : 'failed');
  }

  const clipUpdate = {
    kling_prompt:    result.prompt,
    ref_image_used:  refFilename,
    kie_task_id:     result.taskId ?? null,
    status:          result.status === 'done' ? 'regenerated' : 'failed',
    regenerated_at:  new Date().toISOString(),
    ...(result.status !== 'done' && { error: result.error }),
  };

  return { status: result.status, error: result.error, clipUpdate };
}
