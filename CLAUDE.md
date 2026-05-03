# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this project is

**Nalena UGC Clip Generator** — a deterministic pipeline that reads a creative brief PDF, splits it into per-beat script segments, fires Kling AI video generation jobs for each clip, and serves the results via a local review web app. The output is a library of short UGC-style `.mp4` clips (3–8s each) that an editor assembles into ad combos.

Current brief: **Brief 04 — "The Maintenance Truth"** (`brief-04.pdf`). All output lives under `output/B04/`.

---

## Runtime

The project runs under **Deno 2.7.14** using `"nodeModulesDir": "auto"` for npm compatibility. All scripts must be run with:

```
deno run -A <script>.js
```

Never use `node` — it is not available. `deno.json` controls module resolution.

After adding npm deps to `package.json`, run `deno install` (not `npm install`).

---

## Core commands

```bash
# Full pipeline — AI prompts + critique + character refs auto-generated
deno run -A workflow.js --brief ./brief-04.pdf --combo D

# Fast run — skip critique/auto-regen (raw candidates, no Claude calls)
deno run -A workflow.js --brief ./brief-04.pdf --combo D --no-critique

# Skip character gen entirely (use existing refs/c#-beats.json or --c# fallback)
deno run -A workflow.js --brief ./brief-04.pdf --combo A --skip-character-gen

# Re-run generation only (clips already locked, skip character gen and calibration)
deno run -A workflow.js --brief ./brief-04.pdf --combo A --skip-character-gen --skip-calibration

# Force re-calibration even if durations.lock.json already has entries
deno run -A workflow.js --brief ./brief-04.pdf --combo A --skip-character-gen --recalibrate

# Re-fire specific flagged clips (reads output/B04/<combo>/flagged.json)
deno run -A workflow.js --brief ./brief-04.pdf --combo A --regen

# Redo character ref images for one creator (full Phase 1–4)
deno run -A workflow.js --regen-character C4

# Re-run critique on existing candidates only (no new image gen)
deno run -A workflow.js --critique-only C4

# Re-run critique with more regen attempts
deno run -A workflow.js --critique-only C4 --max-regen 4

# Re-split after editing clips_planned.json
deno run -A workflow.js --resplit --combo A --skip-character-gen

# Spend summary
deno run -A workflow.js --spend all        # all time
deno run -A workflow.js --spend week       # last 7 days

# Start review web UI (http://localhost:3000, password: see .env)
deno run -A server.js

# Backfill spend.csv from existing clip_library.json files
deno run -A scripts/backfill-spend.js
```

---

## Pipeline architecture

`workflow.js` is the single entry point. It routes to one of three modes:

### Full run (`--brief` without `--regen`/`--resplit`)

```
Step 1    extractBrief()         PDF → extracted.json  (hooks, masterScript, creators, mechanisms, ctas, wave1)
Step 2    splitBeats()           extracted → clips_planned.json  (≤20 words per segment)
Step 2.5  generateCharacterRefs() Auto-generate ref images for each creator in the brief → refs/<id>-beats.json
            Phase 1:   Claude generates 5 verbatim-spec prompts (claude-opus-4-6) → character_prompts.json
                       Fire 5 GPT Image 2 jobs → refs/candidates/<id>/1–5.jpg
            Phase 1.5: Critique loop — concurrent across candidates, max 3 kie.ai calls at once
                       critiqueImage(imageUrl, spec) → brief_match + compliance_flags + overall_pass
                       If overall_pass false: fire revised GPT Image 2 job, re-critique (max 2 retries)
                       After max retries: mark flagged in critiques.json
                       Save refs/candidates/<id>/critiques.json
            Phase 2:   Terminal selection with inline critique summary per candidate
            Phase 3:   5 beat-pose edits using selected image → refs/<id>-hook.jpg … refs/<id>-cta.jpg
            Phase 4:   Write refs/<id>-beats.json (auto-skipped if file already exists)
Step 3    buildClipLibrary()     clips_planned → clip_library.json  (deduped by clip_id)
Step 3.5  calibrateClips()       Interactive duration review — saves durations.lock.json
Step 4    Cost preview           Print total estimated spend, prompt user to confirm (y/n) via lib/prompt.js confirm()
Step 5    uploadRefs()           Upload ref images → refs.json  (path-keyed URL cache)
Step 6    generateClips()        Fire Kling jobs concurrently (CONCURRENCY=3) → clips/*.mp4
Step 7    buildCombos()          Assemble sequence recipes → combos.json
Step 8    buildReview()          Write review.html (static) in combo dir
```

`--combo A` scopes Steps 3+ to a single combo; Steps 1–2.5 always scan the full brief.

Flags that affect the pipeline:
- `--skip-character-gen` — skip Step 2.5 entirely; uses existing `refs/<id>-beats.json` or `--c#` fallback
- `--regen-character <id>` — redo character gen for one creator (standalone mode, exits after Step 2.5)
- `--no-critique` — skip Phase 1.5 (critique + auto-regen); present raw candidates at selection
- `--max-regen <n>` — override max GPT Image 2 retry attempts per failing candidate (default: 2)
- `--critique-only <id>` — standalone: re-run Phase 1.5 on existing candidates for one creator; saves critiques.json then prompts selection
- `--skip-calibration` — auto-accepts all estimated durations, skips Step 3.5 entirely
- `--recalibrate` — passed to `calibrateClips()` to ignore existing `durations.lock.json` and re-prompt every clip

### Regen mode (`--regen`)
Reads `flagged.json` in the combo dir, resets those clip statuses to `pending`, and re-runs `generateClips()` for only those clips. **Also regenerates `review.html` at the end.**

### Resplit mode (`--resplit`)
Reloads an edited `clips_planned.json`, rebuilds the library (preserving valid lock entries), then continues from Step 3.5.

---

## Key data files

| File | Description |
|---|---|
| `output/B04/extracted.json` | Parsed brief: hooks, masterScript, **creators**, mechanisms, ctas, wave1 combos |
| `output/B04/clips_planned.json` | Text segments per beat — **edit this** to fix oversized sentences |
| `output/B04/character_prompts.json` | GPT Image 2 prompts per creator — built verbatim from brief, 5 variations each |
| `output/B04/durations.lock.json` | Per-clip locked durations (shared across all combos) |
| `output/B04/refs.json` | `{ "./refs/c1-hook.jpg": "https://cdn.kie.ai/..." }` — upload URL cache |
| `output/B04/<combo>/clip_library.json` | Master clip state: status, duration, task_id, kie_task_id, kling_prompt, ref_image_used |
| `output/B04/<combo>/combos.json` | Edit assembly sequence (includes `manual_insert` static bridge) |
| `spend.csv` | Append-only spend log: timestamp, brief, combo, clip, model, mode, duration, task_id, status, cost |
| `refs/candidates/<id>/1–5.jpg` | GPT Image 2 candidate portraits, one folder per creator |
| `refs/candidates/<id>/critiques.json` | Per-candidate critique history: `{ "1": { prompt, regen_count, flagged, history: [{attempt, critique}] } }` |
| `refs/selections.json` | `{ "C1": 3, "C4": 7 }` — selected candidate index per creator |
| `refs/<id>-hook.jpg` … `refs/<id>-cta.jpg` | Beat-pose ref images for each creator |
| `refs/<id>-beats.json` | Maps beat name → local file path; presence signals character gen is complete for that creator |

---

## Clip statuses

`clip_library.json` entries progress through: `pending` → `locked` → `done` | `failed` | `skipped` | `regenerated` | `needs_resplit`

The pending filter in `generateClips()` skips `done`, `regenerated`, `skipped`, and `needs_resplit`. This is intentional — clips with `regenerated` status must be explicitly listed in `flagged.json` to re-fire.

---

## kie.ai API

| Endpoint | Purpose |
|---|---|
| `POST kieai.redpandaai.co/api/file-stream-upload` | Upload ref images (multipart, requires `uploadPath: nalena/refs` field) |
| `POST api.kie.ai/api/v1/jobs/createTask` | Fire a Kling generation job |
| `GET api.kie.ai/api/v1/jobs/recordInfo?taskId=<id>` | Poll job status |

**Auth:** `Authorization: Bearer <KIE_API_KEY>` on all requests.

**Poll response quirks:**
- Status field is `state` (not `status`), success value is `"success"`
- Video URL is in `JSON.parse(data.resultJson).resultUrls[0]`

**Kling job body:**
```json
{ "model": "kling-3.0/video", "mode": "std", "sound": true, "duration": <seconds>, ... }
```
Duration must be 3–8 seconds. `mode: "std"` is the only tested mode. `sound: true` enables audio.

**Pricing:** `$0.10/s` for std, `$0.20/s` for pro, `$0.40/s` for 4k.

---

## Per-beat reference images

When a file `refs/<creator_lower>-beats.json` exists, `resolveFilePath()` selects a different ref image per beat instead of one generic creator image. Example: `refs/c1-beats.json`:

```json
{ "hook": "./refs/c1-hook.jpg", "setup": "./refs/c1-setup.jpg", ... }
```

The ref URL cache (`refs.json`) is keyed by **file path** (e.g. `"./refs/c1-hook.jpg"`), not by creator name. If the path isn't in the cache it uploads automatically before generation starts (`preloadRefs()`).

---

## Prompt construction

`buildPrompt(text)` in `lib/generate.js`:
1. Applies `PHONETIC_SUBSTITUTIONS` (`Nalena` → `Nah-lee-nah`)
2. Wraps in: `realistic arm movements, the woman says exactly with direct clear energy: "<text>"`

This phonetic substitution applies **only** to Kling prompts, not to stored script text.

---

## Calibration UI

`lib/calibrate.js` provides an interactive terminal prompt before generation. For each clip it shows the text, word count, and estimated duration:

- `[enter]` — accept estimate
- `3–8` — override duration in seconds
- `s` — skip (fires at estimated seconds, no lock saved)
- `b` — go back one clip (unlocks previous)
- `f` — flag for resplit (halts pipeline after calibration)
- `q` — quit and save progress (resume by re-running)

Locks persist in `durations.lock.json` so re-runs skip already-calibrated clips.

**Windows stdin note:** `lib/stdin.js` uses `Deno.stdin.read()` directly instead of Node's `readline`. This is intentional — Node's readline is intercepted by PSReadLine on Windows PowerShell.

---

## Web review server (`server.js`)

Express 4 server. Start with `deno run -A server.js`. Env vars: `PORT` (default 3000), `REVIEW_PASSWORD` (default `changeme`).

**Endpoints:**
- `POST /api/auth` — password check
- `GET /api/briefs` — scan `output/` for all briefs + combos
- `GET /api/brief/:briefId/combo/:comboId` — clip library with `video_url` injected
- `GET /clips/:briefId/:comboId/:filename` — serve mp4 files
- `POST /api/brief/:briefId/combo/:comboId/regen` — SSE stream; fires single clip via `web/lib/regen.js`, updates `clip_library.json` and `refs.json` in place
- `GET /api/brief/:briefId/combo/:comboId/download` — zip (mp4s + README.txt) via `archiver`
- `GET /api/spend?window=today|week|month|all` — reads `spend.csv` fresh on every call (no cache)

**SSE regen pattern:** The browser uses `fetch()` + `ReadableStream` reader (not `EventSource`) because regen uses POST. Events: `progress` (firing/polling) and `complete` ({status, video_url}).

---

## Static review HTML (`lib/review.js`)

In addition to the live web server, the pipeline also generates a **static `review.html`** inside the combo directory (e.g. `output/B04/A/review.html`). This is the legacy offline review mechanism.

- Generated automatically at the end of every full pipeline run (Step 8) and at the end of every `--regen` run
- Open it directly in a browser — no server needed
- Has two tabs: **Clip Library** (all clips with video players) and **Combo Assembly** (sequence view)
- User marks clips as flagged in the UI; flags are saved to localStorage
- **"Save Review" button** downloads `flagged.json` to the user's machine
- Drop the downloaded `flagged.json` into the combo dir (`output/B04/A/flagged.json`), then run `--regen` to re-fire those clips

The web server UI (`server.js`) also has a regen button per clip, which writes to `flagged.json` internally. Both mechanisms produce the same `flagged.json` format.

---

## `lib/prompt.js`

Thin helper that wraps `lib/stdin.js`:

```js
export async function confirm(question) {
  const answer = await ask(question);
  if (answer !== 'y') throw new Error('Aborted by user');
}
```

Used between pipeline steps to gate spend (Step 4 cost preview). Throws on anything other than `y`, which aborts the pipeline cleanly.

---

## Spend tracking

`lib/spend.js` appends to `spend.csv` with 11 columns (notes column is optional/empty for video rows).

Entry points:
- `logSpend(...)` — called when a task is submitted (status: `pending`). Pass `input_tokens`/`output_tokens` for LLM rows instead of `duration` — cost is calculated from tokens automatically.
- `updateSpendStatus(taskId, newStatus)` — rewrites status column for matching row
- `updateSpendRecord(taskId, { status, cost, notes })` — used by `lib/llm.js` to patch in final token counts and cost after a Claude job completes

**Rates:**

| Model | Billing | Rate |
|---|---|---|
| `kling-3.0/video` std | per second | $0.10/s |
| `kling-3.0/video` pro | per second | $0.20/s |
| `kling-3.0/video` 4k | per second | $0.40/s |
| `gpt-image-2` | flat (duration=1) | $0.10 per image (proxy) |
| `claude-opus-4-6` | per token | $1.75/M input · $8.75/M output |

Claude token counts are stored in the `notes` column as `in=X;out=Y`.

**Spend summary (`getSpendSummary`)** returns `by_model`, `by_brief`, and `by_status` — each with `clips` count and `cost`. The web UI spend modal surfaces all three breakdowns. Use `by_model` to monitor Claude critique overhead vs. Kling/GPT Image 2 generation costs.

To rebuild/backfill `spend.csv` from existing libraries: `deno run -A scripts/backfill-spend.js`. This is idempotent. Manual historical entries (pro-mode runs, multi-round regens) are hardcoded in `MANUAL_ENTRIES` at the top of the script.

---

## Output directory layout

```
output/
└── B04/
    ├── extracted.json
    ├── clips_planned.json
    ├── character_prompts.json    ← GPT Image 2 prompts, 10 per creator
    ├── durations.lock.json
    ├── refs.json
    ├── A/
    │   ├── clip_library.json
    │   ├── combos.json
    │   ├── flagged.json          ← drop here to trigger --regen
    │   └── clips/
    │       └── C1_hook_H1.mp4 ...
    └── E/
        └── ...
refs/
    selections.json               ← selected candidate index per creator
    candidates/
        c1/1.jpg … 5.jpg          ← GPT Image 2 candidate portraits
        c1/critiques.json          ← per-candidate critique history
        c4/1.jpg … 5.jpg
        c4/critiques.json
    c1-hook.jpg                   ← per-beat refs (auto-generated or manual)
    c1-setup.jpg
    c1-mechanism.jpg
    c1-payoff.jpg
    c1-cta.jpg
    c1-beats.json                 ← maps beat → file path; presence = gen complete
    c4-hook.jpg … c4-cta.jpg
    c4-beats.json
spend.csv
```

---

## Character reference generation (`lib/character.js`)

`generateCharacterRefs(extracted, briefId, opts)` is the entry point. It reads `extracted.creators` — the only source of character data at runtime.

**Brief-agnostic rule (enforced at the LLM layer in `lib/llm.js`):** Prompts are built only from these five fields per creator: `label`, `age`, `role`, `tone`, `setting`. The system prompts for both `generatePrompts` and `critiqueImage` explicitly forbid adding lighting, camera angles, ethnicity, hair colour, body type, gender, or any detail not in the spec. No gendered language anywhere in either module. The verbatim spec text is passed to Claude at runtime — no static character details exist in the code.

**Critique rule:** `critiqueImage` checks images against the spec literally. If a field is not in the spec, it is not a critique point. Numerical quality ratings are never returned — only concrete `met/partial/not_met` observations and a `overall_pass` boolean.

**Beat pose prompts are locked.** The five BEAT_POSES strings are pose-only and appearance-neutral. Character appearance comes entirely from the selected reference image.

**Skip logic:** If `refs/<id>-beats.json` already exists for a creator, that creator is skipped automatically unless `--regen-character <id>` is passed.

**Spend logging:** Every GPT Image 2 job logs with `model: gpt-image-2`, `combo_id: chargen`. Every Claude job logs with `model: claude-opus-4-6`, `combo_id: llm`, `mode: prompt-gen | critique | prompt-revise`. Claude jobs log token counts in the `notes` column (`in=X;out=Y`) and use token-based cost calculation.

## LLM module (`lib/llm.js`)

Thin wrapper around kie.ai's hosted Claude API. Uses the same `POST /api/v1/jobs/createTask` → `GET /api/v1/jobs/recordInfo` polling discipline as `lib/generate.js`. Same `KIE_API_KEY`. All calls use `claude-opus-4-6`.

Three exported functions:

| Function | mode | Purpose |
|---|---|---|
| `generatePrompts(creatorSpec, n, { briefId, clipId, apiKey })` | `prompt-gen` | Returns `string[]` of n GPT Image 2 prompts from verbatim spec |
| `critiqueImage(imageUrl, creatorSpec, { briefId, clipId, apiKey })` | `critique` | Returns structured critique JSON |
| `reviseImagePrompt(originalPrompt, critique, { briefId, clipId, apiKey })` | `prompt-revise` | Returns revised prompt string |

`formatSpec(profile)` is also exported — converts a creator profile to the plain-text format passed to Claude.

**Critique response schema:**
```json
{
  "brief_match": [{ "spec_point": string, "status": "met"|"partial"|"not_met", "note": string }],
  "compliance_flags": [{ "issue": string, "severity": "high"|"medium"|"low" }],
  "overall_pass": boolean,
  "suggested_prompt_revision": string | null
}
```
`overall_pass` is true only when all `brief_match` entries are `"met"` AND no `compliance_flags` have `severity: "high"`. If false, `suggested_prompt_revision` must be a complete revised prompt addressing the failures.

## Podcast format (dual-cast creators)

A creator profile can define **two cast members** (host + guest) instead of one. This is the "podcast format" and is fully supported across all pipeline modules.

### Detection in `lib/extract.js`

A creator block is parsed as podcast if:
- The label line contains ` + ` (e.g. `"The Health Podcaster + The Compounding Pharmacist"`), OR
- The block contains both `Host:` and `Guest:` labelled lines

Podcast creator schema in `extracted.json`:
```json
{
  "C1": {
    "format": "podcast",
    "host":  { "label": "...", "age": "...", "role": "...", "tone": "...", "setting": "..." },
    "guest": { "label": "...", "age": "...", "role": "...", "tone": "...", "setting": "..." }
  }
}
```

Single (talking_head) creator schema (backwards compatible — `format` field added):
```json
{
  "C2": {
    "format": "talking_head",
    "label": "...", "age": "...", "role": "...", "tone": "...", "setting": "..."
  }
}
```

The `format` field is the switch everywhere. If absent or `"talking_head"`, all existing code paths run unchanged.

### Brief PDF format for podcast creators

```
B05-C1
The Health Podcaster + The Compounding Pharmacist
Host: The Health Podcaster
38-48 · Health podcast host · Warm, engaging
Guest: The Compounding Pharmacist
45-55 · Compounding pharmacist · Clinical authority
Setting: Modern podcast studio · Microphones · Ring lights
```

- Setting is shared between host and guest (both sub-profiles inherit it)
- Age·role·tone line must follow each Host:/Guest: line, separated by `·`

### Character generation (podcast)

`generateCharacterRefs` processes host and guest as independent **slots**:
- Candidate dirs: `refs/candidates/c1-host/`, `refs/candidates/c1-guest/`
- Each slot goes through the full Phase 1 → 1.5 → 2 → 3 flow independently
- Beat images: `refs/c1-host-hook.jpg` … `refs/c1-guest-cta.jpg`
- Selection prompt shows `C1 (host)` then `C1 (guest)` separately

beats.json for podcast creators (combined file, read by `generate.js`):
```json
{
  "host":  { "hook": "./refs/c1-host-hook.jpg", "setup": "./refs/c1-host-setup.jpg", ... },
  "guest": { "hook": "./refs/c1-guest-hook.jpg", "setup": "./refs/c1-guest-setup.jpg", ... }
}
```

Individual tracking files are also written for incremental skip logic:
`refs/c1-host-beats.json` and `refs/c1-guest-beats.json`

Skip logic: if `refs/c1-beats.json` (combined) exists → entire creator skipped. If only individual role files exist → only the missing role is regenerated.

### Kling video generation (podcast)

For podcast clips, `generate.js` builds a two-character prompt and passes both ref images:

```
Two people seated in a podcast studio setting. [host description]. [guest description].
[Speaker name] says exactly with calm authority: "[text]"
```

**Primary/secondary reference image assignment:**
| Beat | Primary ref | Secondary ref |
|---|---|---|
| `hook` | host | guest |
| `setup` | guest | host |
| `mechanism` | guest | host |
| `payoff` | guest | host |
| `cta` | host | guest |

Both refs are passed as `image_urls: [primary, secondary]` in the Kling job body.

**Speaker assignment:**
- `clip.speaker` from `clips_planned.json` determines who delivers the line (`'host'` or `'guest'`)
- If `speaker` is null: defaults to `'host'` for CTA, `'guest'` for all other beats
- Spend log includes `notes: "format=podcast"` for all podcast-format Kling clips

### Script segmentation (podcast)

If master script or hook text contains `Host:` / `Guest:` labels, `lib/split.js` segments by speaker turn (not word count alone). Each segment gets `speaker: 'host' | 'guest'`. Unlabelled text produces `speaker: null`.

### Validation

`lib/validate.js` checks both formats:
- `talking_head`: validates `label`, `age`, `role`, `tone`, `setting` at top level
- `podcast`: validates same five fields on both `host` and `guest` sub-profiles
  Error format: `creators.C1.host.setting — missing or empty`

---

## Brief template (`templates/brief-template.md`)

Blank brief template that matches the exact section structure and naming conventions extract.js expects. Use this for every new client brief.

**To create a new brief:**
1. Copy `templates/brief-template.md`
2. Find-and-replace `[XX]` with the brief number (e.g. `05`)
3. Fill in every `< >` placeholder — no field can be left blank (validation halts the pipeline if it is)
4. Export to PDF — the pipeline reads PDF text via `pdf-parse`
5. Run: `deno run -A workflow.js --brief ./brief-05.pdf --combo A`

**Section headers the parser anchors on** (do not rename):
`HOOKS` · `MASTER SCRIPT` · `CREATOR PROFILES · CAST` · `MECHANISM EXPLAINER VARIANTS` · `CTA VARIANTS` · `WAVE 1 · P0`

**Timecode format:** `0:04–0:18` (must use en-dash or hyphen). Parser anchors setup at `0:04`, bridge at `0:22` (optional), payoff at `0:50`, end card at `0:58` (optional).

**Creator block line order is fixed:** ID on line 1, label on line 2, `age · role · tone` on line 3, `Setting:` anywhere after.

**Wave 1 combo block:** exactly three consecutive lines — letter alone, recipe (`B[XX]-H# · B[XX]-C# · B[XX]-M# · B[XX]-CTA#`), label. No blank lines inside a block.

**Brief-agnostic parser:** `lib/extract.js` now uses `B\d+[-–]` patterns (not hardcoded `B4[-–]`), so any brief number works without code changes. `preClean()` strips common PDF header/footer artifacts generically — if a new PDF renderer injects different artifacts, add a pattern to `preClean()`.

## Extraction validation (`lib/validate.js`)

`validateExtracted(extracted)` runs in `workflow.js` immediately after extraction, before the calibration confirm prompt. Returns an array of error strings — empty means valid.

**What it checks:**
- `hooks.H1`–`H5`: all present and non-empty
- `masterScript.setup.text` and `masterScript.payoff.text`: non-empty
- `creators.C1`–`C4`: present; each of `label`, `age`, `role`, `tone`, `setting` non-empty
- `mechanisms.M1`–`M3`: non-empty
- `ctas.CTA1`–`CTA3`: non-empty
- `wave1.A`–`E`: present; `label` non-empty; `hook`/`creator`/`mechanism`/`cta` each resolve to a valid extracted ID

On failure, the pipeline halts before splitting or generating anything, and prints each failed field with its dot-notation path:
```
[B04] ✗ Extraction validation failed — 2 issues:

  • creators.C3.setting — missing or empty
  • wave1.D.creator "C5" — does not match any extracted creator (C1, C2, C3, C4)

Fix the brief and re-run.
```

## Known issues / active gaps

- **Spend total discrepancy:** `spend.csv` currently totals ~$21.50 against a known ~$22.25 actual charge. The $0.75 gap is unresolved — likely a minimum clip charge or one untracked API call. Do not "fix" the total by guessing; leave it and ask the user.
- **`by_status` in spend summary** stores clip counts, not cost breakdowns per status. The web UI's spend modal renders this correctly but shows `0` for cost-by-status because the object only has `clips` counts.
- **`clip_library.json` has `task_id` (original) and `kie_task_id` (most recent regen)** — they are different fields. Code that looks up spend rows by task_id must check both.

---

## Environment variables (`.env`)

```
KIE_API_KEY=<kie.ai bearer token>
REVIEW_PASSWORD=<web UI password>
PORT=3000
```
