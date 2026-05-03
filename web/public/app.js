/* ── Nalena Review — app.js ── */
'use strict';

// ── State ─────────────────────────────────────────────────────────────────────
let currentBriefId  = null;
let currentComboId  = null;
let currentClips    = [];
let approvedSet     = new Set(JSON.parse(localStorage.getItem('approved') || '[]'));
let activeVid       = null; // the one <video> currently playing

function saveApproved() {
  localStorage.setItem('approved', JSON.stringify([...approvedSet]));
}

// ── Auth ──────────────────────────────────────────────────────────────────────
const authScreen = document.getElementById('auth-screen');
const appEl      = document.getElementById('app');

function showApp() {
  authScreen.style.display = 'none';
  appEl.classList.add('visible');
  loadSidebar();
}

if (localStorage.getItem('nalena_authed') === '1') {
  showApp();
}

document.getElementById('auth-btn').addEventListener('click', doAuth);
document.getElementById('auth-input').addEventListener('keydown', e => {
  if (e.key === 'Enter') doAuth();
});

async function doAuth() {
  const pw  = document.getElementById('auth-input').value;
  const err = document.getElementById('auth-error');
  err.textContent = '';
  try {
    const r = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: pw }),
    });
    const j = await r.json();
    if (j.ok) {
      localStorage.setItem('nalena_authed', '1');
      showApp();
    } else {
      err.textContent = j.error || 'Wrong password';
    }
  } catch (e) {
    err.textContent = 'Connection error';
  }
}

document.getElementById('logout-btn').addEventListener('click', () => {
  localStorage.removeItem('nalena_authed');
  location.reload();
});

// ── Sidebar ───────────────────────────────────────────────────────────────────
async function loadSidebar() {
  const nav = document.getElementById('sidebar-nav');
  nav.innerHTML = '<div class="empty" style="padding:16px;font-size:12px">Loading…</div>';
  try {
    const briefs = await fetch('/api/briefs').then(r => r.json());
    nav.innerHTML = '';
    for (const [briefId, brief] of Object.entries(briefs)) {
      const group = document.createElement('div');
      group.className = 'brief-group';
      const nameEl = document.createElement('div');
      nameEl.className = 'brief-name';
      nameEl.textContent = brief.label;
      group.appendChild(nameEl);
      for (const [comboId, combo] of Object.entries(brief.combos)) {
        const item = document.createElement('div');
        item.className = 'combo-item';
        item.dataset.briefId = briefId;
        item.dataset.comboId = comboId;
        item.innerHTML = `${combo.label}<span class="combo-count">${combo.clip_count}</span>`;
        item.addEventListener('click', () => selectCombo(briefId, comboId, item));
        group.appendChild(item);
      }
      nav.appendChild(group);
    }
    if (!nav.children.length) {
      nav.innerHTML = '<div class="empty" style="padding:16px;font-size:12px">No briefs found</div>';
    }
  } catch (e) {
    nav.innerHTML = `<div class="empty" style="padding:16px;color:#ef4444;font-size:12px">${e.message}</div>`;
  }
}

// ── Combo selection ───────────────────────────────────────────────────────────
async function selectCombo(briefId, comboId, itemEl) {
  document.querySelectorAll('.combo-item').forEach(el => el.classList.remove('active'));
  itemEl.classList.add('active');
  currentBriefId = briefId;
  currentComboId = comboId;

  document.getElementById('main-empty').style.display   = 'none';
  document.getElementById('main-content').style.display = 'block';
  document.getElementById('clip-grid').innerHTML =
    '<div class="empty" style="grid-column:1/-1">Loading clips…</div>';

  try {
    const data = await fetch(`/api/brief/${briefId}/combo/${comboId}`).then(r => r.json());
    currentClips = data.clips || [];
    document.getElementById('main-title').textContent    = itemEl.querySelector('.combo-count') ? itemEl.childNodes[0].textContent.trim() : comboId;
    document.getElementById('main-subtitle').textContent = `${currentClips.length} clip${currentClips.length !== 1 ? 's' : ''} · ${briefId}`;
    renderGrid(currentClips);
  } catch (e) {
    document.getElementById('clip-grid').innerHTML =
      `<div class="empty" style="grid-column:1/-1;color:#ef4444">${e.message}</div>`;
  }
}

// ── Download ──────────────────────────────────────────────────────────────────
document.getElementById('dl-btn').addEventListener('click', () => {
  if (!currentBriefId || !currentComboId) return;
  const a = document.createElement('a');
  a.href = `/api/brief/${currentBriefId}/combo/${currentComboId}/download`;
  a.click();
});

// ── Grid rendering ────────────────────────────────────────────────────────────
function renderGrid(clips) {
  const grid = document.getElementById('clip-grid');
  grid.innerHTML = '';
  if (!clips.length) {
    grid.innerHTML = '<div class="empty" style="grid-column:1/-1">No clips found</div>';
    return;
  }
  for (const clip of clips) {
    grid.appendChild(buildCard(clip));
  }
}

function buildCard(clip) {
  const isApproved = approvedSet.has(clip.clip_id);
  const card = document.createElement('div');
  card.className = 'clip-card' + (isApproved ? ' approved' : '') + (clip.status === 'failed' ? ' failed' : '');
  card.id = `card-${clip.clip_id}`;

  const beatClass = {
    hook: 'badge-hook', setup: 'badge-setup', mechanism: 'badge-mechanism',
    payoff: 'badge-payoff', cta: 'badge-cta',
  }[clip.beat] || 'badge-dur';

  const statusLabel = {
    done: '<span class="status-badge status-done">✓ Done</span>',
    failed: '<span class="status-badge status-failed">✗ Failed</span>',
    regenerated: '<span class="status-badge status-regenerated">↻ Regen</span>',
    skipped: '<span class="status-badge status-skipped">– Skip</span>',
    pending: '<span class="status-badge status-pending">… Pending</span>',
  }[clip.status] || '';

  const dur = clip.duration ?? clip.estimated_seconds ?? '?';

  card.innerHTML = `
    <div class="video-wrap" id="vw-${clip.clip_id}">
      <video src="${clip.video_url}" playsinline preload="metadata"
             id="vid-${clip.clip_id}"></video>
      <div class="video-overlay" id="ov-${clip.clip_id}"><span class="play-icon">▶</span></div>
    </div>
    <div class="card-body">
      <div class="card-top">
        <span class="clip-id">${clip.clip_id}</span>
        <span class="badge ${beatClass}">${clip.beat ?? '—'}</span>
        <span class="badge badge-dur">${dur}s</span>
        ${statusLabel}
      </div>
      <div class="clip-text">${clip.script_text ? truncate(clip.script_text, 120) : '<em style="opacity:.5">No text</em>'}</div>
      <div class="card-actions">
        <button class="btn btn-approve ${isApproved ? 'active' : ''}" data-id="${clip.clip_id}">
          ${isApproved ? '✓ Approved' : 'Approve'}
        </button>
        <button class="btn btn-regen"   data-id="${clip.clip_id}">Regen</button>
        <button class="btn btn-prompt"  data-id="${clip.clip_id}">Prompt</button>
      </div>
    </div>`;

  // Click-to-play
  const vw      = card.querySelector(`#vw-${clip.clip_id}`);
  const vid     = card.querySelector(`#vid-${clip.clip_id}`);
  const overlay = card.querySelector(`#ov-${clip.clip_id}`);

  // Clicking the overlay (preview state) → enter playing
  overlay.addEventListener('click', e => {
    e.stopPropagation(); // don't trigger the document click-outside handler
    enterPlaying(vid, vw);
  });

  // Video pauses (via controls bar or programmatically) → return to preview
  vid.addEventListener('pause', () => enterPreview(vid, vw));

  // Video ends → return to preview
  vid.addEventListener('ended', () => enterPreview(vid, vw));

  // Approve
  card.querySelector('.btn-approve').addEventListener('click', () => toggleApprove(clip.clip_id));

  // Regen
  card.querySelector('.btn-regen').addEventListener('click', () => startRegen(clip.clip_id));

  // Prompt
  card.querySelector('.btn-prompt').addEventListener('click', () => openPromptModal(clip));

  return card;
}

function truncate(str, n) {
  return str.length > n ? str.slice(0, n) + '…' : str;
}

// ── Video play/preview state ──────────────────────────────────────────────────
function enterPlaying(vid, vw) {
  // Pause whatever was playing first (its pause listener will call enterPreview)
  if (activeVid && activeVid !== vid) {
    activeVid.pause(); // triggers that video's 'pause' listener → enterPreview
  }
  activeVid     = vid;
  vid.muted     = false;
  vid.controls  = true;
  vid.currentTime = 0;
  vw.classList.add('playing');
  vid.play().catch(() => {
    // Autoplay blocked — shouldn't happen after user gesture but guard anyway
    enterPreview(vid, vw);
  });
}

function enterPreview(vid, vw) {
  vid.controls = false;
  vid.pause();
  vid.currentTime = 0;
  vw.classList.remove('playing');
  if (activeVid === vid) activeVid = null;
}

// Click outside any video-wrap → pause the active video
document.addEventListener('click', e => {
  if (!activeVid) return;
  if (!e.target.closest('.video-wrap')) {
    const vw = activeVid.closest('.video-wrap');
    enterPreview(activeVid, vw);
  }
}, true);

// ── Approve toggle ────────────────────────────────────────────────────────────
function toggleApprove(clipId) {
  const card = document.getElementById(`card-${clipId}`);
  const btn  = card.querySelector('.btn-approve');
  if (approvedSet.has(clipId)) {
    approvedSet.delete(clipId);
    card.classList.remove('approved');
    btn.classList.remove('active');
    btn.textContent = 'Approve';
  } else {
    approvedSet.add(clipId);
    card.classList.add('approved');
    btn.classList.add('active');
    btn.textContent = '✓ Approved';
  }
  saveApproved();
}

// ── Regen via SSE ─────────────────────────────────────────────────────────────
function startRegen(clipId) {
  if (!currentBriefId || !currentComboId) return;
  const card = document.getElementById(`card-${clipId}`);
  if (!card) return;

  // Show spinner overlay
  card.classList.add('regen-active');
  const vw = card.querySelector(`#vw-${clipId}`);
  const timerEl = document.createElement('div');
  timerEl.innerHTML = `
    <div class="regen-overlay" id="ro-${clipId}">
      <div class="spinner"></div>
      <div class="regen-timer" id="rt-${clipId}">Generating… 0:00</div>
    </div>`;
  vw.appendChild(timerEl.firstElementChild);

  // Disable regen btn
  card.querySelector('.btn-regen').disabled = true;

  let startTime = Date.now();
  const interval = setInterval(() => {
    const elapsed = Math.floor((Date.now() - startTime) / 1000);
    const mm = String(Math.floor(elapsed / 60)).padStart(1, '0');
    const ss = String(elapsed % 60).padStart(2, '0');
    const rt = document.getElementById(`rt-${clipId}`);
    if (rt) rt.textContent = `Generating… ${mm}:${ss}`;
  }, 1000);

  fetch(`/api/brief/${currentBriefId}/combo/${currentComboId}/regen`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clip_id: clipId }),
  }).then(async res => {
    const reader  = res.body.getReader();
    const decoder = new TextDecoder();
    let   buf     = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split('\n\n');
      buf = parts.pop();
      for (const chunk of parts) {
        parseSSE(chunk, clipId, interval);
      }
    }
  }).catch(err => {
    clearInterval(interval);
    finishRegen(clipId, { status: 'failed', error: err.message });
  });
}

function parseSSE(chunk, clipId, interval) {
  const lines = chunk.split('\n');
  let event = 'message';
  let dataStr = '';
  for (const line of lines) {
    if (line.startsWith('event: ')) event = line.slice(7).trim();
    if (line.startsWith('data: '))  dataStr = line.slice(6).trim();
  }
  if (!dataStr) return;
  try {
    const data = JSON.parse(dataStr);
    if (event === 'complete') {
      clearInterval(interval);
      finishRegen(clipId, data);
    }
    // 'progress' events are reflected in the timer — no extra action needed
  } catch (_) {}
}

function finishRegen(clipId, data) {
  const card = document.getElementById(`card-${clipId}`);
  if (!card) return;

  // Remove overlay
  const overlay = document.getElementById(`ro-${clipId}`);
  if (overlay) overlay.remove();
  card.classList.remove('regen-active');

  const regenBtn = card.querySelector('.btn-regen');
  if (regenBtn) regenBtn.disabled = false;

  if (data.status === 'done') {
    card.classList.remove('failed');
    // Swap video src and reset to preview state
    const vid = card.querySelector(`#vid-${clipId}`);
    const vw  = card.querySelector(`#vw-${clipId}`);
    if (vid && data.video_url) {
      if (activeVid === vid) activeVid = null;
      vid.controls = false;
      vid.muted    = false;
      vw.classList.remove('playing');
      vid.src = data.video_url;
      vid.load();
    }
    // Update status badge
    const statusBadge = card.querySelector('.status-badge');
    if (statusBadge) {
      statusBadge.className = 'status-badge status-regenerated';
      statusBadge.textContent = '↻ Regen';
    }
    // Update local clip record
    const clip = currentClips.find(c => c.clip_id === clipId);
    if (clip) { clip.status = 'regenerated'; if (data.video_url) clip.video_url = data.video_url; }
  } else {
    card.classList.add('failed');
    const statusBadge = card.querySelector('.status-badge');
    if (statusBadge) {
      statusBadge.className = 'status-badge status-failed';
      statusBadge.textContent = '✗ Failed';
    }
    const errMsg = data.error ? ` — ${data.error}` : '';
    console.warn(`Regen failed for ${clipId}${errMsg}`);
  }
}

// ── Prompt modal ──────────────────────────────────────────────────────────────
const promptModal = document.getElementById('prompt-modal');
document.getElementById('prompt-close').addEventListener('click', () => promptModal.close());
promptModal.addEventListener('click', e => { if (e.target === promptModal) promptModal.close(); });

function openPromptModal(clip) {
  document.getElementById('modal-prompt').textContent = clip.kling_prompt ?? '(not recorded)';

  const meta = document.getElementById('modal-meta');
  meta.innerHTML = '';
  const rows = [
    ['Clip ID',   clip.clip_id],
    ['Beat',      clip.beat],
    ['Duration',  `${clip.duration ?? clip.estimated_seconds ?? '?'}s`],
    ['Status',    clip.status],
    ['Ref image', clip.ref_image_used ?? '—'],
  ];
  if (clip.kie_task_id) {
    rows.push(['Task ID', clip.kie_task_id]);
  }
  for (const [label, val] of rows) {
    const item = document.createElement('div');
    item.className = 'meta-item';
    item.innerHTML = `<label style="font-size:10px;color:var(--muted);font-weight:600;text-transform:uppercase;letter-spacing:.06em">${label}</label><span class="val">${val ?? '—'}</span>`;
    meta.appendChild(item);
  }

  if (clip.kie_task_id) {
    const linkItem = document.createElement('div');
    linkItem.className = 'meta-item';
    linkItem.style.flexBasis = '100%';
    linkItem.innerHTML = `<label style="font-size:10px;color:var(--muted);font-weight:600;text-transform:uppercase;letter-spacing:.06em">KIE Link</label><a class="kie-link" href="https://app.kie.ai/tasks/${clip.kie_task_id}" target="_blank" rel="noreferrer">${clip.kie_task_id}</a>`;
    meta.appendChild(linkItem);
  }

  promptModal.showModal();
}

document.getElementById('copy-prompt-btn').addEventListener('click', () => {
  const text = document.getElementById('modal-prompt').textContent;
  navigator.clipboard.writeText(text).then(() => {
    const btn = document.getElementById('copy-prompt-btn');
    btn.textContent = 'Copied!';
    setTimeout(() => { btn.textContent = 'Copy prompt'; }, 1500);
  });
});

// ── Spend modal ───────────────────────────────────────────────────────────────
const spendModal = document.getElementById('spend-modal');
document.getElementById('spend-close').addEventListener('click', () => spendModal.close());
spendModal.addEventListener('click', e => { if (e.target === spendModal) spendModal.close(); });

document.getElementById('spend-btn').addEventListener('click', () => {
  loadSpend('week');
  spendModal.showModal();
});

['today','week','month','all'].forEach(w => {
  document.getElementById(`sw-${w}`).addEventListener('click', () => loadSpend(w));
});

async function loadSpend(window) {
  // Highlight active window btn
  ['today','week','month','all'].forEach(w => {
    document.getElementById(`sw-${w}`).classList.toggle('active', w === window);
  });

  const el = document.getElementById('spend-content');
  el.innerHTML = '<div style="color:var(--muted);font-size:13px;padding:8px 0">Loading…</div>';
  try {
    const d = await fetch(`/api/spend?window=${window}`).then(r => r.json());
    el.innerHTML = buildSpendHTML(d);
  } catch (e) {
    el.innerHTML = `<div style="color:#ef4444;font-size:13px">${e.message}</div>`;
  }
}

function buildSpendHTML(d) {
  const fmt = n => (typeof n === 'number' ? n.toFixed(4) : '—');
  let html = `
    <table class="spend-table">
      <tr>
        <th>Total clips fired</th><td>${d.total_clips_fired ?? 0}</td>
        <th>Total cost</th><td>$${fmt(d.total_cost_usd)}</td>
      </tr>
      <tr>
        <th>Avg cost/clip</th><td>$${fmt(d.avg_cost_per_clip)}</td>
        <th></th><td></td>
      </tr>
    </table>`;

  if (d.by_status && Object.keys(d.by_status).length) {
    html += `<div style="margin-top:12px;font-size:11px;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.06em">By Status</div>
    <table class="spend-table" style="margin-top:4px">
      <tr><th>Status</th><th>Jobs</th><th>Cost</th></tr>`;
    for (const [status, info] of Object.entries(d.by_status)) {
      html += `<tr><td>${status}</td><td>${info.clips ?? 0}</td><td>$${fmt(info.cost ?? 0)}</td></tr>`;
    }
    html += '</table>';
  }

  if (d.by_model && Object.keys(d.by_model).length) {
    html += `<div style="margin-top:12px;font-size:11px;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.06em">By Model</div>
    <table class="spend-table" style="margin-top:4px">
      <tr><th>Model</th><th>Jobs</th><th>Cost</th></tr>`;
    for (const [model, info] of Object.entries(d.by_model)) {
      html += `<tr><td>${model}</td><td>${info.clips ?? 0}</td><td>$${fmt(info.cost ?? 0)}</td></tr>`;
    }
    html += '</table>';
  }

  if (d.by_brief && Object.keys(d.by_brief).length) {
    html += `<div style="margin-top:12px;font-size:11px;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.06em">By Brief</div>
    <table class="spend-table" style="margin-top:4px">
      <tr><th>Brief</th><th>Jobs</th><th>Cost</th></tr>`;
    for (const [brief, info] of Object.entries(d.by_brief)) {
      html += `<tr><td>${brief}</td><td>${info.clips ?? 0}</td><td>$${fmt(info.cost ?? 0)}</td></tr>`;
    }
    html += '</table>';
  }

  return html;
}
