import fetch from 'node-fetch';
import { logSpend } from './spend.js';

export const CLAUDE_MODEL = 'claude-opus-4-6';

// Claude: synchronous endpoint — returns full response immediately, no taskId.
const CLAUDE_URL = 'https://api.kie.ai/claude/v1/messages';

const POLL_MS    = 5_000;
const TIMEOUT_MS = 5 * 60 * 1_000;

// ── System prompts ─────────────────────────────────────────────────────────────
// Both prompts enforce the zero-interpretation rule: output is derived only from
// what is explicitly written in the creator spec from extracted.json.

const GENERATE_PROMPTS_SYSTEM = `You generate image prompts for a portrait image generator.
Your sole input is a creator spec extracted verbatim from a production brief.

RULES — never deviate:
1. Use ONLY the exact values present in these fields: label, age, role, tone, setting.
2. Do NOT add: lighting, camera angle, lens, depth of field, mood, ethnicity, skin tone, hair colour, body type, gender, pronouns, makeup, or clothing details unless they are explicitly written in the spec.
3. Do NOT paraphrase or interpret the spec. Quote values directly.
4. Variations come from sentence structure and attribute ordering only — never by adding new elements.
5. Each prompt is a single paragraph of plain descriptive text. No markdown, no surrounding quotes.
6. Return a JSON array of exactly the requested number of strings. No prose, no explanation, no wrapper object.`;

const CRITIQUE_SYSTEM = `You critique AI-generated portrait images against a creator spec from a production brief.

RULES — never deviate:
1. Evaluate ONLY the spec points explicitly listed in the provided spec. Do not introduce criteria not in the spec.
2. Do NOT evaluate: lighting quality, composition, camera angle, colour grading, bokeh, image sharpness, or any element absent from the spec.
3. Flag any readable text on branded items, medication packaging, labels, or product names — these risk failing Meta regulated-category ad review.
4. Do NOT return a score, rating, or numeric quality assessment. Concrete, specific observations only.
5. Return valid JSON matching the schema exactly. No prose before or after. No markdown wrapper.

Response schema (return this exact structure):
{
  "brief_match": [{ "spec_point": string, "status": "met" | "partial" | "not_met", "note": string }],
  "compliance_flags": [{ "issue": string, "severity": "high" | "medium" | "low" }],
  "overall_pass": boolean,
  "suggested_prompt_revision": string | null
}

overall_pass = true ONLY when every brief_match entry is "met" AND there are no compliance_flags with severity "high".
If overall_pass is false, suggested_prompt_revision MUST be a complete, self-contained image prompt that directly fixes the failures. It must contain ONLY attributes from the provided spec — no invented details.`;

const REVISE_SYSTEM = `You rewrite an image generation prompt to fix specific critique failures.

RULES — never deviate:
1. The revised prompt may contain ONLY attributes present in the original prompt or explicitly named in the critique failure notes.
2. Do NOT add: lighting, camera angle, ethnicity, hair colour, body type, gender, or any attribute not already in the original prompt.
3. Address each specific failure directly — e.g. if text was readable on packaging, add "blank label, no visible text".
4. Return only the revised prompt string. No explanation, no JSON wrapper, no markdown.`;

// ── Public API ─────────────────────────────────────────────────────────────────

// generatePrompts(creatorSpec, n, { briefId, clipId, apiKey })
// Returns: string[] of n GPT Image 2 prompts built verbatim from the spec.
export async function generatePrompts(creatorSpec, n, { briefId, clipId, apiKey }) {
  const specText = formatSpec(creatorSpec);
  const userMsg  = `Creator spec:\n${specText}\n\nGenerate ${n} image prompt variations.`;

  const { text, inputTokens, outputTokens, taskId } = await fireClaudeJob({
    system:    GENERATE_PROMPTS_SYSTEM,
    messages:  [{ role: 'user', content: userMsg }],
    maxTokens: 1024,
    briefId,
    clipId,
    mode:      'prompt-gen',
    apiKey,
  });

  try {
    return extractArray(text, n);
  } catch (err) {
    throw new Error(`generatePrompts parse error (${inputTokens}in/${outputTokens}out): ${err.message}`);
  }
}

// critiqueImage(imageUrl, creatorSpec, { briefId, clipId, apiKey })
// Returns: critique object { brief_match, compliance_flags, overall_pass, suggested_prompt_revision }
export async function critiqueImage(imageUrl, creatorSpec, { briefId, clipId, apiKey }) {
  const specText = formatSpec(creatorSpec);
  const userContent = [
    { type: 'image', source: { type: 'url', url: imageUrl } },
    {
      type: 'text',
      text: `Critique this image against the following creator spec:\n\n${specText}\n\nCheck each spec field as a separate brief_match entry. Flag any readable text visible on any object in the scene.`,
    },
  ];

  const { text, inputTokens, outputTokens, taskId } = await fireClaudeJob({
    system:    CRITIQUE_SYSTEM,
    messages:  [{ role: 'user', content: userContent }],
    maxTokens: 2048,
    briefId,
    clipId,
    mode:      'critique',
    apiKey,
  });

  try {
    return extractJSON(text);
  } catch (err) {
    throw new Error(`critiqueImage parse error (${inputTokens}in/${outputTokens}out): ${err.message}`);
  }
}

// reviseImagePrompt(originalPrompt, critique, { briefId, clipId, apiKey })
// Returns: revised prompt string.
export async function reviseImagePrompt(originalPrompt, critique, { briefId, clipId, apiKey }) {
  const failures = [
    ...(critique.brief_match ?? [])
      .filter(b => b.status !== 'met')
      .map(b => `• Brief mismatch — ${b.spec_point}: ${b.note}`),
    ...(critique.compliance_flags ?? [])
      .map(f => `• Compliance (${f.severity}): ${f.issue}`),
  ].join('\n');

  const userMsg = `Original prompt:\n${originalPrompt}\n\nFailures to fix:\n${failures}\n\nWrite the revised prompt.`;

  const { text } = await fireClaudeJob({
    system:    REVISE_SYSTEM,
    messages:  [{ role: 'user', content: userMsg }],
    maxTokens: 512,
    briefId,
    clipId,
    mode:      'prompt-revise',
    apiKey,
  });

  return text.trim();
}

// ── Internal: fire Claude synchronous call ────────────────────────────────────
// Claude endpoint returns the full response immediately — no polling required.
async function fireClaudeJob({ system, messages, maxTokens, briefId, clipId, mode, apiKey }) {
  const body = {
    model:      CLAUDE_MODEL,
    max_tokens: maxTokens,
    system,
    messages,
  };

  const MAX_ATTEMPTS = 4;
  let lastErr;
  let json;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (attempt > 1) {
      const delay = (attempt - 1) * 3_000; // 3s, 6s, 9s
      console.log(`[llm] Retrying (attempt ${attempt}/${MAX_ATTEMPTS}) in ${delay / 1000}s...`);
      await sleep(delay);
    }

    let res;
    try {
      res = await fetch(CLAUDE_URL, {
        method:  'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body:    JSON.stringify(body),
      });
    } catch (err) {
      lastErr = err;
      continue;
    }

    const raw = await res.text();

    if (!res.ok) {
      lastErr = new Error(`${res.status}: ${raw}`);
      // Only retry on server errors (5xx)
      if (res.status < 500) throw lastErr;
      continue;
    }

    try {
      json = JSON.parse(raw);
    } catch (e) {
      throw new Error(`Non-JSON response: ${raw.slice(0, 200)}`);
    }

    // Some error responses come back as 200 with a code field
    if (json?.code != null && json.code !== 200) {
      lastErr = new Error(`API error code ${json.code}: ${json.msg ?? JSON.stringify(json)}`);
      if (json.code >= 500) continue;
      throw lastErr;
    }

    break; // success
  }

  if (!json) throw lastErr ?? new Error('Claude request failed after retries');

  // Parse Anthropic-style synchronous response
  let text = '';
  if (Array.isArray(json.content)) {
    text = json.content.filter(b => b.type === 'text').map(b => b.text).join('');
  } else if (typeof json.content === 'string') {
    text = json.content;
  } else if (typeof json.text === 'string') {
    text = json.text;
  } else if (typeof json.output === 'string') {
    text = json.output;
  }

  if (!text) throw new Error(`No text in response: ${JSON.stringify(json).slice(0, 200)}`);

  const usage        = json.usage ?? {};
  const inputTokens  = usage.input_tokens  ?? usage.prompt_tokens    ?? 0;
  const outputTokens = usage.output_tokens ?? usage.completion_tokens ?? 0;

  // Generate a local tracking ID (sync calls have no server taskId)
  const taskId = `llm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  logSpend({
    brief_id:      briefId,
    combo_id:      'llm',
    clip_id:       clipId,
    model:         CLAUDE_MODEL,
    mode,
    duration:      0,
    task_id:       taskId,
    status:        'done',
    input_tokens:  inputTokens,
    output_tokens: outputTokens,
  });

  return { text, inputTokens, outputTokens, taskId };
}

// ── Result parsing helpers ─────────────────────────────────────────────────────
function extractJSON(text) {
  const t = text.trim();
  try { return JSON.parse(t); } catch {}

  const fence = t.match(/```(?:json)?\s*([\s\S]+?)\s*```/);
  if (fence) { try { return JSON.parse(fence[1]); } catch {} }

  const obj = t.match(/\{[\s\S]+\}/);
  if (obj)   { try { return JSON.parse(obj[0]);  } catch {} }

  throw new Error(`Cannot parse JSON from: ${t.slice(0, 200)}`);
}

function extractArray(text, expected) {
  const t = text.trim();
  try { const r = JSON.parse(t); if (Array.isArray(r)) return r; } catch {}

  const fence = t.match(/```(?:json)?\s*([\s\S]+?)\s*```/);
  if (fence) { try { const r = JSON.parse(fence[1]); if (Array.isArray(r)) return r; } catch {} }

  const arr = t.match(/\[[\s\S]+\]/);
  if (arr)   { try { const r = JSON.parse(arr[0]);  if (Array.isArray(r)) return r; } catch {} }

  throw new Error(`Cannot parse array of ${expected} prompts from: ${t.slice(0, 200)}`);
}

// ── Helpers ────────────────────────────────────────────────────────────────────

// Format creator spec as plain text for LLM input
export function formatSpec(profile) {
  const items = (profile.setting ?? '').split(/\s*·\s*/).map(s => s.trim()).filter(Boolean);
  return [
    `Label: ${profile.label}`,
    `Age: ${profile.age}`,
    `Role: ${profile.role}`,
    `Tone: ${profile.tone}`,
    `Setting: ${items.join(', ')}`,
  ].join('\n');
}

function calcCost(inputTokens, outputTokens) {
  const r = { input: 1.75 / 1_000_000, output: 8.75 / 1_000_000 };
  return (inputTokens * r.input) + (outputTokens * r.output);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
