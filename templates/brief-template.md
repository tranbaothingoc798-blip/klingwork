<!--
  NALENA CREATIVE BRIEF TEMPLATE
  ════════════════════════════════════════════════════════════════════════════
  HOW TO USE THIS TEMPLATE
  
  1. Find-and-replace [XX] with the brief number (e.g. 05, 06, 10).
     Every section identifier in this file uses B[XX]-prefix notation.
  
  2. Fill in all placeholder text (marked with < > or described in comments).
     Do not leave any field blank — the pipeline validates that every field
     is non-empty before it continues.
  
  3. Do NOT rename, reorder, or remove section headers. The extraction
     parser (lib/extract.js) uses them as anchors. Required headers:
       HOOKS  /  MASTER SCRIPT  /  CREATOR PROFILES · CAST  /
       MECHANISM EXPLAINER VARIANTS  /  CTA VARIANTS  /  WAVE 1 · P0
  
  4. Timecodes must be in exactly this format: 0:04–0:18 (digit:digit–digit:digit).
     The parser anchors on the start-second of each beat:
       setup  = starts at 0:04   (required)
       bridge = starts at 0:22   (optional — delete the block if unused)
       payoff = starts at 0:50   (required)
       end card = starts at 0:58 (optional)
  
  5. Creator blocks: the order of the three lines after the ID is fixed —
     line 1 = label, line 2 = age · role · tone, then Setting: anywhere after.
  
  6. Wave 1 combo blocks: three consecutive lines — letter alone, recipe line,
     label. Blank lines between combos are fine; blank lines inside a block
     will break parsing.
  
  7. Export to PDF before running the pipeline. The pipeline reads PDF text.
     If your PDF renderer injects headers/footers, lib/extract.js preClean()
     will strip common patterns automatically.
  
  8. Brief-agnostic check: the parser (lib/extract.js) accepts any B\d+ prefix,
     so B05, B10, B12 all work without code changes.
  ════════════════════════════════════════════════════════════════════════════
-->

[CLIENT NAME] META ADS · CREATIVE BRIEF LIBRARY

BRIEF [XX] · [BRIEF TITLE]

---

HOOKS

01  <Hook H1 — single sentence, strong open. Aim for one clear claim or reframe.>

02  <Hook H2>

03  <Hook H3>

04  <Hook H4>

05  <Hook H5>

---

MASTER SCRIPT

0:04–0:18
<Setup — 30–60 words. First-person. Sets up the tension or reframe the hooks promise.>

<!-- DELETE the 0:22 block entirely if there is no bridge beat. -->
0:22–0:49
<Bridge — problem deepening or mechanism setup. Can be omitted.>

0:50–0:58
<Payoff — resolution, brand mention, and what the patient/customer gets. 20–40 words.>

0:58–1:00
<End card — single sentence brand statement or CTA.>

---

CREATOR PROFILES · CAST

B[XX]-C1
<Label — e.g. "The Female Chief Medical Officer">
<Age range, e.g. 38–48> · <Role, e.g. Board-certified physician> · <Tone, e.g. Calm clinical authority>
Setting: <Item 1> · <Item 2> · <Item 3> · <Item 4>

B[XX]-C2
<Label>
<Age range> · <Role> · <Tone>
Setting: <Item 1> · <Item 2> · <Item 3>

B[XX]-C3
<Label>
<Age range> · <Role> · <Tone>
Setting: <Item 1> · <Item 2> · <Item 3>

B[XX]-C4
<Label>
<Age range> · <Role> · <Tone>
Setting: <Item 1> · <Item 2> · <Item 3>

---

MECHANISM EXPLAINER VARIANTS

B[XX]-M1
<Mechanism text — 2–4 sentences. Explains the core clinical, product, or protocol mechanism. No marketing language.>

B[XX]-M2
<Mechanism text>

B[XX]-M3
<Mechanism text>

---

CTA VARIANTS

B[XX]-CTA1
<CTA — one sentence directing to a specific action. Include URL or action verb.>

B[XX]-CTA2
<CTA>

B[XX]-CTA3
<CTA>

---

WAVE 1 · P0

<!-- COMBO FORMAT — three consecutive lines, no blank lines inside each block:
     Line 1: single letter (A–E)
     Line 2: recipe — B[XX]-H# · B[XX]-C# · B[XX]-M# · B[XX]-CTA#
     Line 3: combo label
     Any H/C/M/CTA number is valid as long as it is defined above. -->

A
B[XX]-H1 · B[XX]-C1 · B[XX]-M1 · B[XX]-CTA1
<Combo A label — e.g. "The CMO's Reframe">

B
B[XX]-H2 · B[XX]-C2 · B[XX]-M2 · B[XX]-CTA2
<Combo B label>

C
B[XX]-H3 · B[XX]-C3 · B[XX]-M3 · B[XX]-CTA1
<Combo C label>

D
B[XX]-H4 · B[XX]-C4 · B[XX]-M2 · B[XX]-CTA3
<Combo D label>

E
B[XX]-H5 · B[XX]-C1 · B[XX]-M1 · B[XX]-CTA1
<Combo E label>
