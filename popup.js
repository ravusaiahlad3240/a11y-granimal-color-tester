'use strict';

// ── WCAG Color Math ───────────────────────────────────────────────────────────

function hexToRgb(hex) {
  hex = hex.replace(/^#/, '').trim();
  if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return null;
  const n = parseInt(hex, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map(v =>
    Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')
  ).join('');
}

function relativeLuminance(r, g, b) {
  return [r, g, b].reduce((acc, c, i) => {
    const s = c / 255;
    return acc + (s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i];
  }, 0);
}

function luminanceOf(hex) {
  const c = hexToRgb(hex);
  return c ? relativeLuminance(c.r, c.g, c.b) : 0;
}

function contrastRatio(hex1, hex2) {
  const l1 = luminanceOf(hex1), l2 = luminanceOf(hex2);
  const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

// Whether white or black text reads better on a given bg
function readableOnColor(hex) {
  const l = luminanceOf(hex);
  return l > 0.179 ? '#1a1a1a' : '#f0f0f0';
}

// ── HSL helpers ───────────────────────────────────────────────────────────────

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
      case g: h = ((b - r) / d + 2) / 6; break;
      default: h = ((r - g) / d + 4) / 6;
    }
  }
  return { h: h * 360, s: s * 100, l: l * 100 };
}

function hslToRgb(h, s, l) {
  h /= 360; s /= 100; l /= 100;
  if (s === 0) { const v = Math.round(l * 255); return { r: v, g: v, b: v }; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1/6) return p + (q - p) * 6 * t;
    if (t < 1/2) return q;
    if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
    return p;
  };
  return {
    r: Math.round(hue2rgb(h + 1/3) * 255),
    g: Math.round(hue2rgb(h)       * 255),
    b: Math.round(hue2rgb(h - 1/3) * 255),
  };
}

// ── Find closest color meeting a target ratio in one direction ────────────────

function searchLightness(h, s, origL, bgL, targetRatio, direction) {
  // direction 'dark' = search 0..origL, 'light' = search origL..100
  let lo = direction === 'dark' ? 0 : origL;
  let hi = direction === 'dark' ? origL : 100;
  let best = null;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const { r, g, b } = hslToRgb(h, s, mid);
    const fgL = relativeLuminance(r, g, b);
    const lighter = Math.max(fgL, bgL), darker = Math.min(fgL, bgL);
    const ratio = (lighter + 0.05) / (darker + 0.05);
    if (ratio >= targetRatio) {
      best = { hex: rgbToHex(r, g, b), ratio, lightness: mid };
      // tighten toward the original (minimize change)
      if (direction === 'dark') lo = mid; else hi = mid;
    } else {
      if (direction === 'dark') hi = mid; else lo = mid;
    }
  }
  return best;
}

// ── Build 3 tiered fix suggestions ───────────────────────────────────────────
// Tier 1 — closest to original (just meets 4.5:1, minimal color shift)
// Tier 2 — balanced (targets ~5.5:1, noticeable but not drastic)
// Tier 3 — traditional (targets 7:1 AAA, or pure black/white)

function findFixes(fgHex, bgHex) {
  const fg = hexToRgb(fgHex);
  if (!fg) return [];
  const bgL = luminanceOf(bgHex);
  const { h, s, l } = rgbToHsl(fg.r, fg.g, fg.b);

  // Find minimum-change direction by checking which side needs less lightness shift
  const darkMin  = searchLightness(h, s, l, bgL, 4.5, 'dark');
  const lightMin = searchLightness(h, s, l, bgL, 4.5, 'light');

  let dir = 'dark';
  if (!darkMin && lightMin) dir = 'light';
  else if (darkMin && lightMin) {
    const dDark  = Math.abs(l - darkMin.lightness);
    const dLight = Math.abs(l - lightMin.lightness);
    dir = dDark <= dLight ? 'dark' : 'light';
  }

  const fixes = [];

  // ── Tier 1: minimum change — just clears 4.5:1
  const t1 = searchLightness(h, s, l, bgL, 4.5, dir);
  if (t1) fixes.push({
    ...t1,
    tier: 1,
    label: 'Closest to original',
    sublabel: `Minimum ${dir === 'dark' ? 'darkening' : 'lightening'} to just pass AA`,
  });

  // ── Tier 2: balanced — targets 5.5:1
  const t2 = searchLightness(h, s, l, bgL, 5.5, dir);
  if (t2 && t2.hex !== t1?.hex) fixes.push({
    ...t2,
    tier: 2,
    label: 'Balanced',
    sublabel: 'Comfortable AA, some visual change',
  });

  // ── Tier 3: traditional — targets 7:1 (AAA); fallback to pure black/white
  let t3 = searchLightness(h, s, l, bgL, 7.0, dir);
  if (!t3 || t3.hex === t2?.hex) {
    // Force pure black or white based on direction
    const blackRatio = contrastRatio('#000000', bgHex);
    const whiteRatio = contrastRatio('#ffffff', bgHex);
    if (dir === 'dark' && blackRatio >= 4.5)
      t3 = { hex: '#000000', ratio: blackRatio, lightness: 0 };
    else if (dir === 'light' && whiteRatio >= 4.5)
      t3 = { hex: '#ffffff', ratio: whiteRatio, lightness: 100 };
    else if (blackRatio >= whiteRatio && blackRatio >= 4.5)
      t3 = { hex: '#000000', ratio: blackRatio, lightness: 0 };
    else if (whiteRatio >= 4.5)
      t3 = { hex: '#ffffff', ratio: whiteRatio, lightness: 100 };
  }
  if (t3 && t3.hex !== t1?.hex && t3.hex !== t2?.hex) fixes.push({
    ...t3,
    tier: 3,
    label: 'Traditional fix',
    sublabel: t3.ratio >= 7 ? 'Meets AAA (7:1) — max accessibility' : `${dir === 'dark' ? 'Pure black' : 'Pure white'} — highest contrast`,
  });

  // Deduplicate by hex (can happen with very low-saturation colors)
  const seen = new Set();
  return fixes.filter(f => { if (seen.has(f.hex)) return false; seen.add(f.hex); return true; });
}

// ── Known-failure learning store ──────────────────────────────────────────────
// Saves failing fg/bg pairs from Color Check so Page Scanner can target them.

async function saveKnownFailure(fg, bg, ratio) {
  const key = `${fg}|${bg}`;
  try {
    const { knownFailures = [] } = await chrome.storage.local.get('knownFailures');
    const idx = knownFailures.findIndex(f => f.key === key);
    if (idx >= 0) {
      knownFailures[idx].ratio = ratio;
      knownFailures[idx].savedAt = Date.now();
    } else {
      knownFailures.unshift({ key, fg, bg, ratio, savedAt: Date.now() });
      if (knownFailures.length > 50) knownFailures.length = 50;
    }
    await chrome.storage.local.set({ knownFailures });
  } catch (_) {}
}

function showLearnIndicator() {
  const el = document.getElementById('cc-learn-indicator');
  if (!el) return;
  el.innerHTML = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg> Saved to Page Scanner`;
  el.style.display = 'flex';
}

// ── Color bar rendering (CCA-style: bg = the color itself) ────────────────────

function applyColorBar(barEl, inputEl, hex) {
  const valid = /^#[0-9a-fA-F]{6}$/.test(hex);
  if (!valid) {
    barEl.style.background = 'var(--surface2)';
    barEl.style.borderColor = 'var(--fail)';
    inputEl.style.color = 'var(--text)';
    barEl.querySelectorAll('.action-btn').forEach(b => b.style.color = 'var(--text-muted)');
    return;
  }
  barEl.style.background = hex;
  barEl.style.borderColor = 'transparent';
  const textColor = readableOnColor(hex);
  inputEl.style.color = textColor;
  barEl.querySelectorAll('.action-btn').forEach(b => {
    b.style.color = textColor;
    b.style.borderColor = textColor === '#1a1a1a' ? 'rgba(0,0,0,0.15)' : 'rgba(255,255,255,0.18)';
    b.style.background = textColor === '#1a1a1a' ? 'rgba(0,0,0,0.1)' : 'rgba(0,0,0,0.2)';
  });
}

// ── Main state ────────────────────────────────────────────────────────────────

let state = { fg: '#000000', bg: '#ffffff' };

const fgHexInput  = document.getElementById('fg-hex');
const bgHexInput  = document.getElementById('bg-hex');
const fgNative    = document.getElementById('fg-native');
const bgNative    = document.getElementById('bg-native');
const fgBar       = document.getElementById('fg-bar');
const bgBar       = document.getElementById('bg-bar');
const fgHint      = document.getElementById('fg-hint');
const bgHint      = document.getElementById('bg-hint');

function normalizeHex(val) {
  val = val.trim().replace(/^#?/, '#').toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(val))
    val = '#' + val[1]+val[1]+val[2]+val[2]+val[3]+val[3];
  return /^#[0-9a-f]{6}$/.test(val) ? val : null;
}

function setFg(raw) {
  const hex = normalizeHex(raw);
  fgHexInput.value = hex || raw;
  fgHint.textContent = hex ? '' : 'Not a valid hex color';
  if (hex) {
    state.fg = hex;
    fgNative.value = hex;
    applyColorBar(fgBar, fgHexInput, hex);
    update();
  } else {
    applyColorBar(fgBar, fgHexInput, raw);
  }
}

function setBg(raw) {
  const hex = normalizeHex(raw);
  bgHexInput.value = hex || raw;
  bgHint.textContent = hex ? '' : 'Not a valid hex color';
  if (hex) {
    state.bg = hex;
    bgNative.value = hex;
    applyColorBar(bgBar, bgHexInput, hex);
    update();
  } else {
    applyColorBar(bgBar, bgHexInput, raw);
  }
}

fgHexInput.addEventListener('input', () => setFg(fgHexInput.value));
bgHexInput.addEventListener('input', () => setBg(bgHexInput.value));
fgNative.addEventListener('input', () => setFg(fgNative.value));
bgNative.addEventListener('input', () => setBg(bgNative.value));

document.getElementById('swap-btn').addEventListener('click', () => {
  const tmpFg = state.fg, tmpBg = state.bg;
  setFg(tmpBg);
  setBg(tmpFg);
});

// ── EyeDropper (Chrome 95+) ───────────────────────────────────────────────────

async function pickWithEyedropper(field) {
  if (!('EyeDropper' in window)) {
    const btn = field === 'fg' ? document.getElementById('fg-eyedrop') : document.getElementById('bg-eyedrop');
    btn.classList.add('eyedropper-unavailable');
    btn.title = 'EyeDropper not supported — use Chrome 95+';
    return;
  }
  const btn = field === 'fg' ? document.getElementById('fg-eyedrop') : document.getElementById('bg-eyedrop');
  btn.classList.add('active');
  try {
    const dropper = new EyeDropper();
    const result = await dropper.open();
    if (field === 'fg') setFg(result.sRGBHex);
    else setBg(result.sRGBHex);
  } catch (_) {
    // user cancelled — no action needed
  } finally {
    btn.classList.remove('active');
  }
}

document.getElementById('fg-eyedrop').addEventListener('click', () => pickWithEyedropper('fg'));
document.getElementById('bg-eyedrop').addEventListener('click', () => pickWithEyedropper('bg'));

// ── Result rendering ──────────────────────────────────────────────────────────

const PASS_ICON = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>`;
const FAIL_ICON = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;

function resultChip(pass, label) {
  return `<span class="crit-result ${pass ? 'pass' : 'fail'}">${pass ? PASS_ICON : FAIL_ICON} ${pass ? 'Pass' : 'Fail'} (${label})</span>`;
}

function update() {
  const { fg, bg } = state;
  const ratio = contrastRatio(fg, bg);
  const r = ratio;

  // Preview
  const inner = document.getElementById('preview-inner');
  inner.style.background = bg;
  inner.style.color = fg;

  // Ratio display
  const ratioEl = document.getElementById('wcag-ratio');
  ratioEl.textContent = ratio.toFixed(1) + ':1';
  ratioEl.className = 'wcag-ratio-value ' + (r >= 4.5 ? 'pass' : r >= 3 ? 'warn' : 'fail');

  // 1.4.3 AA — 4.5:1 normal, 3:1 large
  document.getElementById('crit-143-results').innerHTML =
    resultChip(r >= 4.5, 'regular text') +
    resultChip(r >= 3.0, 'large text');

  // 1.4.6 AAA — 7:1 normal, 4.5:1 large
  document.getElementById('crit-146-results').innerHTML =
    resultChip(r >= 7.0, 'regular text') +
    resultChip(r >= 4.5, 'large text');

  // 1.4.11 Non-text — 3:1
  document.getElementById('crit-1411-results').innerHTML =
    resultChip(r >= 3.0, 'UI components & graphics');

  // Fix suggestions
  const fixesArea = document.getElementById('fixes-area');
  const fixesList = document.getElementById('fixes-list');

  const learnIndicator = document.getElementById('cc-learn-indicator');
  if (r >= 4.5) {
    fixesArea.style.display = 'block';
    fixesList.innerHTML = `<div class="all-good">${PASS_ICON} Meets AA (4.5:1) — no foreground change needed</div>`;
    if (learnIndicator) learnIndicator.style.display = 'none';
  } else {
    fixesArea.style.display = 'block';
    saveKnownFailure(fg, bg, ratio).then(showLearnIndicator);
    const fixes = findFixes(fg, bg);
    if (!fixes.length) {
      fixesList.innerHTML = '<p style="font-size:11px;color:var(--text-muted)">Could not find a fix — try a very different background.</p>';
    } else {
      const tierColors = { 1: '#a09aff', 2: '#f5a623', 3: '#3ecf8e' }; // all ≥7:1 on dark bg ✓
      fixesList.innerHTML = fixes.map((f, i) => `
        <div class="fix-card">
          <div class="fix-swatch" style="background:${f.hex}"></div>
          <div class="fix-info">
            <div class="fix-hex-row">
              <span class="fix-hex">${f.hex.toUpperCase()}</span>
              <span class="fix-tier-badge" style="border-color:${tierColors[f.tier]}22;color:${tierColors[f.tier]};background:${tierColors[f.tier]}14">${f.label}</span>
            </div>
            <div class="fix-meta">${f.sublabel}</div>
          </div>
          <span class="fix-ratio">${f.ratio.toFixed(2)}:1</span>
          <button class="copy-btn" data-hex="${f.hex}">Copy</button>
        </div>
      `).join('');
      fixesList.querySelectorAll('.copy-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          navigator.clipboard.writeText(btn.dataset.hex).then(() => {
            btn.textContent = 'Copied!';
            btn.classList.add('copied');
            setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 1300);
          });
        });
      });
    }
  }
}

// ── Accordion toggle (main sections) ─────────────────────────────────────────

document.querySelectorAll('.acc-trigger').forEach(trigger => {
  trigger.addEventListener('click', () => {
    const expanded = trigger.getAttribute('aria-expanded') === 'true';
    const bodyId = trigger.getAttribute('aria-controls');
    const body = document.getElementById(bodyId);
    trigger.setAttribute('aria-expanded', String(!expanded));
    body.classList.toggle('open', !expanded);
  });
});

// ── Criterion row toggles ────────────────────────────────────────────────────

document.querySelectorAll('.crit-header').forEach(btn => {
  btn.addEventListener('click', () => {
    const expanded = btn.getAttribute('aria-expanded') === 'true';
    btn.setAttribute('aria-expanded', String(!expanded));
    btn.nextElementSibling.classList.toggle('open', !expanded);
  });
});

// ── Screenshot scanner ────────────────────────────────────────────────────────

const uploadArea  = document.getElementById('upload-area');
const fileInput   = document.getElementById('screenshot-file');
const canvas      = document.getElementById('analysis-canvas');
const ctx         = canvas.getContext('2d', { willReadFrequently: true });

uploadArea.addEventListener('dragover', e => { e.preventDefault(); uploadArea.classList.add('drag-over'); });
uploadArea.addEventListener('dragleave', () => uploadArea.classList.remove('drag-over'));
uploadArea.addEventListener('drop', e => {
  e.preventDefault(); uploadArea.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file?.type.startsWith('image/')) loadScreenshot(file);
});
fileInput.addEventListener('change', e => { if (e.target.files[0]) loadScreenshot(e.target.files[0]); });
document.getElementById('clear-ss').addEventListener('click', clearScreenshot);

function clearScreenshot() {
  document.getElementById('ss-preview-wrap').style.display = 'none';
  document.getElementById('scan-results').style.display = 'none';
  uploadArea.style.display = 'block';
  fileInput.value = '';
}

function loadScreenshot(file) {
  const url = URL.createObjectURL(file);
  const img = document.getElementById('ss-preview');
  img.src = url;
  uploadArea.style.display = 'none';
  document.getElementById('ss-preview-wrap').style.display = 'block';
  document.getElementById('analyzing').style.display = 'flex';
  document.getElementById('scan-results').style.display = 'none';
  img.onload = () => { URL.revokeObjectURL(url); analyzeImage(img); };
}

function analyzeImage(img) {
  const MAX = 480;
  const scale = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
  canvas.width  = Math.round(img.naturalWidth  * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const issues = detectIssues(imageData, canvas.width, canvas.height);
  setTimeout(() => {
    document.getElementById('analyzing').style.display = 'none';
    renderScanResults(issues);
  }, 350);
}

function detectIssues(imageData, w, h) {
  const data = imageData.data;
  const pairMap = new Map();
  const step = Math.max(2, Math.floor(Math.min(w, h) / 55));

  for (let y = step; y < h - step; y += step) {
    for (let x = step; x < w - step; x += step) {
      const i = (y * w + x) * 4;
      const r1 = data[i], g1 = data[i+1], b1 = data[i+2];
      const neighbors = [
        (y * w + x + step) * 4,
        ((y + step) * w + x) * 4,
      ];
      for (const ni of neighbors) {
        const r2 = data[ni], g2 = data[ni+1], b2 = data[ni+2];
        const diff = Math.abs(r1-r2) + Math.abs(g1-g2) + Math.abs(b1-b2);
        if (diff < 25 || diff > 500) continue;
        const h1 = rgbToHex(r1, g1, b1), h2 = rgbToHex(r2, g2, b2);
        const key = [h1, h2].sort().join('|');
        const p = pairMap.get(key);
        if (!p) pairMap.set(key, { fg: h1, bg: h2, ratio: contrastRatio(h1, h2), count: 1 });
        else p.count++;
      }
    }
  }

  // Keep failing pairs that appear frequently (likely text edges)
  const pairs = [...pairMap.values()]
    .filter(p => p.ratio < 4.5 && p.count > 4)
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  return groupPairs(pairs).map(p => ({ ...p, fixes: findFixes(p.fg, p.bg, 4.5) }));
}

function colorDist(h1, h2) {
  const c1 = hexToRgb(h1), c2 = hexToRgb(h2);
  if (!c1 || !c2) return 999;
  return Math.sqrt((c1.r-c2.r)**2 + (c1.g-c2.g)**2 + (c1.b-c2.b)**2);
}

function groupPairs(pairs) {
  const groups = [];
  for (const p of pairs) {
    let found = false;
    for (const g of groups) {
      if (colorDist(p.fg, g.fg) < 40 && colorDist(p.bg, g.bg) < 40) {
        if (p.count > g.count) Object.assign(g, p);
        else g.count += p.count;
        found = true; break;
      }
    }
    if (!found) groups.push({ ...p });
  }
  return groups.sort((a, b) => a.ratio - b.ratio).slice(0, 5);
}

function renderScanResults(issues) {
  const resultsEl = document.getElementById('scan-results');
  resultsEl.style.display = 'block';

  if (!issues.length) {
    document.getElementById('issues-list').innerHTML = `<div class="all-good">${PASS_ICON} No obvious contrast issues detected</div>`;
    document.getElementById('recs-list').innerHTML = '';
    return;
  }

  document.getElementById('issues-list').innerHTML = issues.map((issue, i) => {
    const topFix = issue.fixes[0];
    return `
      <div class="issue-card">
        <div class="issue-row1">
          <span class="issue-dot" style="background:${issue.ratio < 2.5 ? 'var(--fail)' : 'var(--warn)'}"></span>
          <span class="issue-pair-label">Color pair ${i + 1}</span>
          <span class="issue-pair-ratio">${issue.ratio.toFixed(2)}:1 (needs 4.5:1)</span>
        </div>
        <div class="color-chips">
          <span class="chip"><span class="chip-dot" style="background:${issue.fg}"></span>${issue.fg.toUpperCase()}</span>
          <span class="chip-arrow">on</span>
          <span class="chip"><span class="chip-dot" style="background:${issue.bg}"></span>${issue.bg.toUpperCase()}</span>
        </div>
        ${topFix
          ? `<div class="issue-fix-line">Fix: change foreground to <span class="fix-inline"><span style="width:9px;height:9px;display:inline-block;background:${topFix.hex};border-radius:2px;border:1px solid rgba(255,255,255,0.15)"></span> ${topFix.hex.toUpperCase()}</span> → ${topFix.ratio.toFixed(2)}:1</div>`
          : `<div class="issue-fix-line">Try a much lighter or darker foreground to reach 4.5:1.</div>`
        }
      </div>
    `;
  }).join('');

  document.getElementById('recs-list').innerHTML = buildRecs(issues);
}

function buildRecs(issues) {
  const critical = issues.filter(i => i.ratio < 3).length;
  const warning  = issues.filter(i => i.ratio >= 3 && i.ratio < 4.5).length;
  const recs = [];

  if (critical)
    recs.push({ icon: '🔴', title: `${critical} critical failure${critical > 1 ? 's' : ''} — ratio below 3:1`, body: 'These pairs are inaccessible to most users with low vision. Fix these first before any other contrast work.' });
  if (warning)
    recs.push({ icon: '🟡', title: `${warning} pair${warning > 1 ? 's' : ''} below WCAG AA (4.5:1)`, body: 'Fails for normal body text but may pass for large text (18pt+ or 14pt+ bold). Check the actual font size before deciding.' });
  recs.push({ icon: '🎨', title: 'Use Color Check tab for precise adjustments', body: 'Paste the hex values from each issue card above to find the minimum change needed to reach 4.5:1.' });
  recs.push({ icon: '📐', title: 'Large text (18pt / 14pt bold) only needs 3:1', body: 'WCAG 1.4.3 allows 3:1 for large headings. If a flagged pair is a heading, verify its size before making color changes.' });

  return recs.map(r => `
    <div class="rec-card">
      <span class="rec-icon">${r.icon}</span>
      <div>
        <div class="rec-title">${r.title}</div>
        <div class="rec-body">${r.body}</div>
      </div>
    </div>
  `).join('');
}

// ── Page Scanner (axe-core) ───────────────────────────────────────────────────
// Rule config mirrors color-contrast.json from axe-core:
//   boldValue 700 / boldTextPt 14 / largeTextPt 18
//   normal ≥ 4.5:1 · large ≥ 3:1
// Incomplete message keys from color-contrast.json metadata.messages.incomplete

const SCAN_ICON = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`;

const AXE_COLOR_CONTRAST_OPTIONS = {
  ignoreUnicode:       true,
  ignoreLength:        false,
  ignorePseudo:        false,
  boldValue:           700,
  boldTextPt:          14,
  largeTextPt:         18,
  contrastRatio: {
    normal: { expected: 4.5 },
    large:  { expected: 3   },
  },
  pseudoSizeThreshold: 0.25,
  shadowOutlineEmMax:  0.2,
  textStrokeEmMin:     0.03,
};

// Human-readable labels for axe incomplete messageKeys
const INCOMPLETE_REASONS = {
  bgImage:              'Background image prevents detection',
  bgGradient:           'Background gradient prevents detection',
  imgNode:              'Element contains an image node',
  bgOverlap:            'Overlapped by another element',
  complexTextShadows:   'Complex text shadows used',
  fgAlpha:              'Foreground has alpha transparency',
  elmPartiallyObscured: 'Element partially obscured',
  elmPartiallyObscuring:'Element overlaps other elements',
  outsideViewport:      'Element is outside the viewport',
  equalRatio:           '1:1 ratio with background',
  shortTextContent:     'Text too short to evaluate',
  emptyValue:           'No value — enter text first',
  nonBmp:               'Non-text characters only',
  pseudoContent:        'Pseudo-element background',
  colorParse:           'Could not parse color',
  default:              'Unable to determine contrast ratio',
};

async function scanPage() {
  const btn     = document.getElementById('scan-page-btn');
  const status  = document.getElementById('page-scan-status');
  const results = document.getElementById('page-scan-results');

  btn.disabled = true;
  btn.innerHTML = `<div class="spinner" style="width:13px;height:13px;border-width:2px;flex-shrink:0"></div> Scanning…`;
  status.style.display = 'flex';
  status.innerHTML = `<div class="spinner"></div><span>Running axe-core color-contrast rule…</span>`;
  results.style.display = 'none';

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    // Step 1 — inject axe-core
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['axe.min.js'],
    });

    // Load saved known failures from Color Check to cross-reference on the page
    let knownFailures = [];
    try {
      const stored = await chrome.storage.local.get('knownFailures');
      knownFailures = stored.knownFailures || [];
    } catch (_) {}

    // Step 2 — run axe + search for known-failing pairs from Color Check
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: async (ruleOptions, knownPairs) => {
        const axeResults = await window.axe.run({
          runOnly: { type: 'rule', values: ['color-contrast'] },
          rules: { 'color-contrast': { options: ruleOptions } },
        });

        function extractNode(node) {
          const check = (node.any && node.any[0]) || {};
          const d = check.data || {};
          return {
            fg:         d.fgColor            || null,
            bg:         d.bgColor            || null,
            ratio:      d.contrastRatio       || null,
            expected:   d.expectedContrastRatio || 4.5,
            fontSize:   d.fontSize            || '',
            fontWeight: d.fontWeight          || '',
            messageKey: d.messageKey          || 'default',
            selector:   (node.target && node.target[0]) || '',
            html:       (node.html || '').slice(0, 200),
          };
        }

        const violations = axeResults.violations.flatMap(v =>
          v.nodes.map(extractNode)
        ).filter(n => n.fg && n.bg && n.ratio !== null);

        const incomplete = axeResults.incomplete.flatMap(v =>
          v.nodes.map(node => {
            const check = (node.any && node.any[0]) || (node.none && node.none[0]) || {};
            const d = check.data || {};
            return {
              messageKey: d.messageKey || check.messageKey || 'default',
              selector:   (node.target && node.target[0]) || '',
              html:       (node.html || '').slice(0, 120),
            };
          })
        );

        // Search for known-failing pairs from Color Check tab
        const knownMatches = [];
        if (knownPairs && knownPairs.length) {
          function rgbToHex(rgb) {
            if (!rgb || rgb === 'transparent' || rgb === 'rgba(0, 0, 0, 0)') return null;
            const m = rgb.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
            if (!m) return null;
            return '#' + [m[1], m[2], m[3]].map(n => parseInt(n, 10).toString(16).padStart(2, '0')).join('');
          }

          function colorDist(hex1, hex2) {
            const p = h => { const n = parseInt(h.replace('#', ''), 16); return [(n>>16)&255, (n>>8)&255, n&255]; };
            const [r1,g1,b1] = p(hex1), [r2,g2,b2] = p(hex2);
            return Math.sqrt((r1-r2)**2 + (g1-g2)**2 + (b1-b2)**2);
          }

          const els = document.querySelectorAll(
            'p,span,h1,h2,h3,h4,h5,h6,a,li,td,th,label,button,input,select,div,nav,header,footer,aside,main,section,article'
          );
          const seenKeys = new Set();
          const TOLERANCE = 15;

          for (const el of els) {
            const text = el.textContent ? el.textContent.trim() : '';
            if (!text || text.length < 2) continue;

            const style = window.getComputedStyle(el);
            const fgHex = rgbToHex(style.color);
            const bgHex = rgbToHex(style.backgroundColor);
            if (!fgHex || !bgHex) continue;

            for (const pair of knownPairs) {
              if (colorDist(fgHex, pair.fg) <= TOLERANCE && colorDist(bgHex, pair.bg) <= TOLERANCE) {
                const dedupeKey = `${fgHex}|${bgHex}|${pair.key}`;
                if (seenKeys.has(dedupeKey)) continue;
                seenKeys.add(dedupeKey);

                const sel = el.id ? `#${el.id}` :
                            el.className && typeof el.className === 'string' && el.className.trim()
                              ? `.${el.className.trim().split(/\s+/)[0]}`
                              : el.tagName.toLowerCase();

                knownMatches.push({
                  knownFg:   pair.fg,  knownBg:  pair.bg,  knownRatio: pair.ratio,
                  actualFg:  fgHex,    actualBg: bgHex,
                  selector:  sel,
                  html:      el.outerHTML.slice(0, 200),
                  textSnippet: text.slice(0, 60),
                });
                break;
              }
            }
            if (knownMatches.length >= 20) break;
          }
        }

        return { violations, incomplete, knownMatches };
      },
      args: [AXE_COLOR_CONTRAST_OPTIONS, knownFailures],
    });

    status.style.display = 'none';
    renderPageResults(result || { violations: [], incomplete: [] });
  } catch (err) {
    status.innerHTML = `<span style="color:var(--fail)">Cannot scan this page — open a normal http/https page, then try again.</span>`;
  } finally {
    btn.disabled = false;
    btn.innerHTML = `${SCAN_ICON} Scan this page`;
  }
}

// ── Classify text size using axe thresholds (bold 14pt / large 18pt) ──────────
function classifyText(fontSize, fontWeight) {
  const pt = parseFloat(fontSize) || 0;
  const wt = parseInt(fontWeight)  || 400;
  if (pt >= 18 || (pt >= 14 && wt >= 700)) return 'large';
  return 'normal';
}

// ── Render Page Scanner results ───────────────────────────────────────────────
function renderPageResults({ violations, incomplete, knownMatches = [] }) {
  const resultsEl = document.getElementById('page-scan-results');
  resultsEl.style.display = 'block';
  const tierColors = { 1: '#a09aff', 2: '#f5a623', 3: '#3ecf8e' };

  if (!violations.length && !incomplete.length && !knownMatches.length) {
    resultsEl.innerHTML = `<div class="all-good" style="margin:12px 15px 14px">${PASS_ICON} No color contrast issues detected by axe-core</div>`;
    return;
  }

  // ── Group violations by fg|bg pair ─────────────────────────────────────────
  const groupMap = new Map();
  for (const n of violations) {
    const key = `${n.fg}|${n.bg}`;
    if (!groupMap.has(key)) {
      groupMap.set(key, {
        fg: n.fg, bg: n.bg, ratio: n.ratio, expected: n.expected,
        elements: [],
      });
    }
    const g = groupMap.get(key);
    if (g.elements.length < 5) g.elements.push(n);
  }
  const groups = [...groupMap.values()].sort((a, b) => a.ratio - b.ratio);

  // ── Summary bar ────────────────────────────────────────────────────────────
  let html = `
    <div class="ps-summary">
      <div class="ps-summary-count">
        <span class="ps-count-badge ps-count-fail">${groups.length} violation${groups.length !== 1 ? 's' : ''}</span>
        ${incomplete.length ? `<span class="ps-count-badge ps-count-review">${incomplete.length} need review</span>` : ''}
        ${knownMatches.length ? `<span class="ps-count-badge ps-count-learned">${knownMatches.length} confirmed by you</span>` : ''}
      </div>
      <span class="ps-wcag-ref">WCAG 1.4.3 · 1.4.6</span>
    </div>`;

  // ── Violations ─────────────────────────────────────────────────────────────
  if (groups.length) {
    html += `<div class="ps-section-label">
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
      Violations
    </div>`;

    html += groups.map((g, gi) => {
      const fixes = findFixes(g.fg, g.bg);
      const ratioClass = g.ratio < 3 ? 'fail' : 'warn';
      const textType = classifyText(g.elements[0]?.fontSize, g.elements[0]?.fontWeight);
      const isLarge = textType === 'large';

      // Failure message matching axe's template
      const failMsg = `Insufficient contrast of ${g.ratio.toFixed(2)} — foreground ${g.fg.toUpperCase()}, background ${g.bg.toUpperCase()}. Expected ${g.expected}:1${isLarge ? ' (large text)' : ''}.`;

      const fixCards = fixes.length
        ? fixes.map(f => `
          <div class="fix-card">
            <div class="fix-swatch" style="background:${f.hex}"></div>
            <div class="fix-info">
              <div class="fix-hex-row">
                <span class="fix-hex">${f.hex.toUpperCase()}</span>
                <span class="fix-tier-badge" style="border-color:${tierColors[f.tier]}22;color:${tierColors[f.tier]};background:${tierColors[f.tier]}14">${f.label}</span>
              </div>
              <div class="fix-meta">${f.sublabel}</div>
            </div>
            <span class="fix-ratio">${f.ratio.toFixed(2)}:1</span>
            <button class="copy-btn" data-hex="${f.hex}">Copy</button>
          </div>`).join('')
        : `<p style="font-size:11px;color:var(--text-muted);padding:4px 0">No automatic fix — try changing the background color.</p>`;

      // Unique selectors across elements in this group
      const selectors = [...new Set(g.elements.map(e => e.selector))].slice(0, 4);
      const elChips = selectors.map(s =>
        `<code class="page-el-chip" title="${s}">${s}</code>`
      ).join('');

      // Show one HTML snippet from first element
      const snippet = g.elements[0]?.html
        ? `<details class="ps-snippet">
             <summary class="ps-snippet-toggle">Show element</summary>
             <pre class="ps-snippet-code">${g.elements[0].html.replace(/</g,'&lt;').replace(/>/g,'&gt;')}</pre>
           </details>`
        : '';

      // Font info line
      const fontLine = g.elements[0]?.fontSize
        ? `<span class="ps-font-info">${isLarge ? '⬆ Large text' : '⬇ Normal text'} · ${g.elements[0].fontSize}${g.elements[0].fontWeight >= 700 ? ' bold' : ''}</span>`
        : '';

      const firstSelector = selectors[0] || '';
      return `
        <div class="page-result-card">
          <div class="ps-card-badges">
            <span class="ps-badge ps-badge-serious">Serious</span>
            <span class="ps-badge ps-badge-wcag">WCAG 1.4.3 AA</span>
            ${isLarge ? '<span class="ps-badge ps-badge-large">Large text</span>' : ''}
            ${firstSelector ? `<button class="ps-open-tab-btn" data-selector="${firstSelector.replace(/"/g,'&quot;')}" title="Open page in new tab and highlight this element">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
              Open in tab
            </button>` : ''}
          </div>
          <div class="page-result-header">
            <span class="chip"><span class="chip-dot" style="background:${g.fg}"></span>${g.fg.toUpperCase()}</span>
            <span class="chip-arrow">on</span>
            <span class="chip"><span class="chip-dot" style="background:${g.bg}"></span>${g.bg.toUpperCase()}</span>
            <span class="page-result-ratio ${ratioClass}" style="margin-left:auto">${g.ratio.toFixed(2)}:1</span>
            <span class="ps-needed">/ ${g.expected}:1</span>
          </div>
          <p class="ps-fail-msg">${failMsg}</p>
          ${fontLine}
          <div class="page-element-chips" style="margin-top:6px">${elChips}</div>
          ${snippet}
          <div class="fixes-title" style="margin:10px 0 7px">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"/></svg>
            Fix suggestions (change foreground to)
          </div>
          ${fixCards}
        </div>`;
    }).join('');
  }

  // ── Needs Review (incomplete) ───────────────────────────────────────────────
  if (incomplete.length) {
    html += `<div class="ps-section-label ps-section-review">
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
      Needs Review
    </div>`;
    html += incomplete.map(n => {
      const reason = INCOMPLETE_REASONS[n.messageKey] || INCOMPLETE_REASONS.default;
      return `
        <div class="ps-review-card">
          <div class="ps-review-reason">${reason}</div>
          <code class="page-el-chip" title="${n.selector}">${n.selector || 'unknown element'}</code>
        </div>`;
    }).join('');
  }

  // ── Confirmed by Color Check ──────────────────────────────────────────────
  if (knownMatches.length) {
    html += `<div class="ps-section-label ps-section-learned">
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
      Confirmed by Color Check
    </div>
    <p class="ps-learned-desc">These elements match color pairs you previously flagged as failing in the Color Check tab. Axe-core may not have caught them (e.g. background image, alpha, or gradient), but you already know they fail WCAG 1.4.3.</p>`;

    html += knownMatches.map(m => {
      const fixes = findFixes(m.knownFg, m.knownBg);
      const fixCards = fixes.length
        ? fixes.map(f => `
          <div class="fix-card">
            <div class="fix-swatch" style="background:${f.hex}"></div>
            <div class="fix-info">
              <div class="fix-hex-row">
                <span class="fix-hex">${f.hex.toUpperCase()}</span>
                <span class="fix-tier-badge" style="border-color:${tierColors[f.tier]}22;color:${tierColors[f.tier]};background:${tierColors[f.tier]}14">${f.label}</span>
              </div>
              <div class="fix-meta">${f.sublabel}</div>
            </div>
            <span class="fix-ratio">${f.ratio.toFixed(2)}:1</span>
            <button class="copy-btn" data-hex="${f.hex}">Copy</button>
          </div>`).join('')
        : '';

      return `
        <div class="ps-learned-card">
          <div class="ps-card-badges">
            <span class="ps-badge ps-badge-serious">Serious</span>
            <span class="ps-badge ps-badge-wcag">WCAG 1.4.3 AA</span>
            <span class="ps-badge ps-badge-learned">You flagged this</span>
            ${m.selector ? `<button class="ps-open-tab-btn" data-selector="${m.selector.replace(/"/g,'&quot;')}" title="Open page in new tab and highlight this element">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
              Open in tab
            </button>` : ''}
          </div>
          <div class="page-result-header">
            <span class="chip"><span class="chip-dot" style="background:${m.knownFg}"></span>${m.knownFg.toUpperCase()}</span>
            <span class="chip-arrow">on</span>
            <span class="chip"><span class="chip-dot" style="background:${m.knownBg}"></span>${m.knownBg.toUpperCase()}</span>
            <span class="page-result-ratio fail" style="margin-left:auto">${m.knownRatio.toFixed(2)}:1</span>
            <span class="ps-needed">/ 4.5:1</span>
          </div>
          ${m.textSnippet ? `<p class="ps-fail-msg" style="font-style:italic">"${m.textSnippet.replace(/</g,'&lt;').replace(/>/g,'&gt;')}"</p>` : ''}
          <div class="page-element-chips" style="margin-top:6px">
            <code class="page-el-chip">${m.selector}</code>
          </div>
          ${fixes.length ? `<div class="fixes-title" style="margin:10px 0 7px">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"/></svg>
            Fix suggestions (change foreground to)
          </div>${fixCards}` : ''}
        </div>`;
    }).join('');
  }

  resultsEl.innerHTML = html;

  // Wire copy buttons
  resultsEl.querySelectorAll('.copy-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      navigator.clipboard.writeText(btn.dataset.hex).then(() => {
        btn.textContent = 'Copied!';
        btn.classList.add('copied');
        setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 1300);
      });
    });
  });

  // Wire "Open in tab" buttons
  resultsEl.querySelectorAll('.ps-open-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => openElementInTab(btn.dataset.selector));
  });
}

document.getElementById('scan-page-btn').addEventListener('click', scanPage);

// ── Open element in new tab with highlight ────────────────────────────────────
async function openElementInTab(selector) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    // Open a duplicate of the current tab
    const newTab = await chrome.tabs.create({ url: tab.url, active: true });
    // After the tab loads, inject a highlight script
    chrome.tabs.onUpdated.addListener(function listener(tabId, info) {
      if (tabId !== newTab.id || info.status !== 'complete') return;
      chrome.tabs.onUpdated.removeListener(listener);
      chrome.scripting.executeScript({
        target: { tabId: newTab.id },
        func: (sel) => {
          const el = document.querySelector(sel);
          if (!el) return;
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const prev = el.getAttribute('style') || '';
          el.style.cssText += ';outline: 3px solid #ff6b6b !important;outline-offset: 2px !important;';
          setTimeout(() => { el.setAttribute('style', prev); }, 5000);
        },
        args: [selector],
      }).catch(() => {});
    });
  } catch (_) {}
}

// ── Init ──────────────────────────────────────────────────────────────────────

applyColorBar(fgBar, fgHexInput, state.fg);
applyColorBar(bgBar, bgHexInput, state.bg);
update();
