/**
 * JS Neurominds V1 — scripts/lib/change-report.js
 * Pure helpers that turn git changes to /content (and uploaded images) into a plain-language
 * report: who changed what, old value → new value, plus the HTML/text email body.
 * No dependencies and no I/O, so everything here is unit-tested (tests/unit/change-report.test.js).
 * Used by scripts/notify-change.js (GitHub Action) — see docs/CHANGE_NOTIFICATIONS.md.
 */

const MAX_VALUE = 280;
const MAX_ROWS_PER_FILE = 40;

/* ------------------------------------------------------------------ people */
const BY_RE = /—\s*by\s+(.+?)\s*<([^<>\s]+@[^<>\s]+)>\s*$/;
const BY_NAME_RE = /—\s*by\s+(.+?)\s*$/;

/** "Content: update Page Text "home" — by JS Neurominds <a@b.com>" → { name, email } */
export function parseEditor(message) {
  const first = String(message || '').split('\n')[0];
  const m = first.match(BY_RE);
  if (m) return { name: m[1].trim(), email: m[2].trim().toLowerCase() };
  const n = first.match(BY_NAME_RE);
  return { name: n ? n[1].trim() : '', email: '' };
}

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

/** Merge recipient lists: de-duplicated, lower-cased, invalid addresses dropped. */
export function buildRecipients(...lists) {
  const out = [];
  for (const l of lists) {
    const items = Array.isArray(l) ? l : String(l || '').split(/[,;\s]+/);
    for (const raw of items) {
      const e = String(raw || '').trim().toLowerCase();
      if (e && EMAIL_RE.test(e) && !out.includes(e)) out.push(e);
    }
  }
  return out;
}

/* ------------------------------------------------------------------- files */
const SINGLE_LABELS = {
  'content/clinic.json': 'Site settings · Clinic details',
  'content/navigation.json': 'Site settings · Navigation',
  'content/settings/feature_flags.json': 'Site settings · Feature flags',
  'content/settings/seo.json': 'Site settings · SEO',
  'content/settings/booking.json': 'Site settings · Booking & payments',
  'content/settings/floating_cta.json': 'Site settings · Floating buttons',
  'content/settings/social_links.json': 'Site settings · Social links',
  'content/settings/google_reviews.json': 'Site settings · Google reviews',
  'content/settings/callback_options.json': 'Site settings · Callback options'
};
const COLLECTION_LABELS = {
  conditions: 'Condition', treatments: 'Treatment', services: 'Service', doctors: 'Doctor',
  lab_packages: 'Lab package', blogs: 'Article', faqs: 'FAQ', testimonials: 'Testimonial', pages: 'Page'
};
// Where an edited file shows up on the public site (used to confirm the change is live).
const COLLECTION_URL = {
  conditions: (s) => `/conditions/${s}`, treatments: (s) => `/treatments/${s}`, doctors: (s) => `/doctors/${s}`,
  blogs: (s) => `/knowledge/${s}`, services: () => '/services', faqs: () => '/faq',
  testimonials: () => '/testimonials', lab_packages: () => '/services'
};

const pretty = (slug) => slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export function isTrackedPath(p) {
  return (/^content\/.+\.json$/.test(p)) || (/^public-site\/assets\/img\/.+\.(png|jpe?g|webp|gif|avif|svg)$/i.test(p));
}
export const isMediaPath = (p) => /^public-site\/assets\/img\//.test(p);

export function describeFile(path) {
  if (SINGLE_LABELS[path]) return { label: SINGLE_LABELS[path], publicUrl: path === 'content/clinic.json' ? '/' : '' };
  const m = path.match(/^content\/([^/]+)\/(.+)\.json$/);
  if (m) {
    const [, col, slug] = m;
    const kind = COLLECTION_LABELS[col] || pretty(col);
    if (col === 'pages') return { label: `Page text · ${pretty(slug)}`, publicUrl: slug === 'home' ? '/' : `/${slug}` };
    const url = COLLECTION_URL[col] ? COLLECTION_URL[col](slug) : '';
    return { label: `${kind} · ${pretty(slug)}`, publicUrl: url };
  }
  return { label: path, publicUrl: '' };
}

/* ------------------------------------------------------------- JSON diffing */
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** Flatten any JSON value into { "a.b[0].c": "text" } with primitives stringified. */
export function flatten(value, prefix = '', out = {}) {
  if (Array.isArray(value)) {
    if (!value.length && prefix) out[prefix] = '[]';
    value.forEach((v, i) => flatten(v, `${prefix}[${i + 1}]`, out));
  } else if (isObj(value)) {
    const keys = Object.keys(value);
    if (!keys.length && prefix) out[prefix] = '{}';
    keys.forEach((k) => flatten(value[k], prefix ? `${prefix}.${k}` : k, out));
  } else if (prefix) {
    out[prefix] = value === null || value === undefined ? '' : String(value);
  }
  return out;
}

const humanField = (p) => p.replace(/\[(\d+)\]/g, ' #$1').replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim()
  .replace(/^./, (c) => c.toUpperCase());
const clip = (s) => (s.length > MAX_VALUE ? s.slice(0, MAX_VALUE - 1) + '…' : s);

/**
 * Compare two JSON texts. Whitespace/format-only edits yield no rows.
 * @returns {{ rows: {field, before, after, kind}[], truncated: number, status: 'added'|'removed'|'edited'|'formatting-only', headline?: string }}
 */
export function diffJson(beforeText, afterText) {
  const parse = (t) => { if (t == null || t === '') return null; try { return JSON.parse(t); } catch (e) { return undefined; } };
  const a = parse(beforeText); const b = parse(afterText);
  if (a === undefined || b === undefined) {
    return { rows: [{ field: '(file)', before: '', after: 'Could not read this file as JSON — please review it.', kind: 'edit' }], truncated: 0, status: 'edited' };
  }
  const fa = a === null ? {} : flatten(a);
  const fb = b === null ? {} : flatten(b);
  const rows = [];
  const keys = [...new Set([...Object.keys(fa), ...Object.keys(fb)])];
  for (const k of keys) {
    const inA = Object.prototype.hasOwnProperty.call(fa, k); const inB = Object.prototype.hasOwnProperty.call(fb, k);
    if (inA && inB && fa[k] === fb[k]) continue;
    rows.push({ field: humanField(k), before: inA ? clip(fa[k]) : '', after: inB ? clip(fb[k]) : '', kind: !inA ? 'add' : !inB ? 'remove' : 'edit', raw: inB ? fb[k] : '' });
  }
  const status = a === null ? 'added' : b === null ? 'removed' : rows.length ? 'edited' : 'formatting-only';
  const headline = b && (b.title || b.name || b.heading || b.seo_title || b.clinic_name) ? String(b.title || b.name || b.heading || b.seo_title || b.clinic_name) : '';
  const truncated = Math.max(0, rows.length - MAX_ROWS_PER_FILE);
  return { rows: rows.slice(0, MAX_ROWS_PER_FILE), truncated, status, headline };
}

/** Text snippets from a diff that should now be visible on the public page (for live verification). */
export function checkableValues(rows, limit = 4) {
  return rows
    .filter((r) => r.kind !== 'remove' && r.raw && r.raw.length >= 5 && r.raw.length <= 160 && !/^(true|false|https?:\/\/\S+)$/i.test(r.raw) && /[A-Za-zऀ-෿]/.test(r.raw))
    .slice(0, limit).map((r) => r.raw);
}

/** Normalise page HTML / expected text so they can be compared ("<em>x</em>" vs "x", &amp; vs &). */
export function normalizeText(s) {
  return String(s || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

/* --------------------------------------------------------------- the report */
const STATE_META = {
  live: { badge: 'LIVE', color: '#0a7a3d', headline: 'Your changes are now live on the website.' },
  failed: { badge: 'NOT LIVE — BUILD FAILED', color: '#b42318', headline: 'The change was saved but the website build failed, so the old version is still showing.' },
  pending: { badge: 'SAVED — NOT VISIBLE YET', color: '#b54708', headline: 'The change was saved. It is not visible on the website yet; publishing usually takes 2–3 minutes.' },
  saved: { badge: 'SAVED', color: '#175cd3', headline: 'The change was saved and is being published.' }
};

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * @param {object} r
 *  r.siteUrl, r.repoUrl, r.deploy: { state: 'live'|'failed'|'pending'|'saved', detail?: string, checkedAt?: string }
 *  r.commits: [{ sha, message, editor:{name,email}, date, files:[{ path, status, label, publicUrl, diff?, size? }] }]
 */
export function buildReport(r) {
  const deploy = r.deploy || { state: 'saved' };
  const meta = STATE_META[deploy.state] || STATE_META.saved;
  const editors = [];
  for (const c of r.commits) { const k = c.editor.email || c.editor.name || 'unknown'; if (!editors.find((e) => e.key === k)) editors.push({ key: k, ...c.editor }); }
  const editorText = editors.map((e) => e.name ? `${e.name}${e.email ? ` <${e.email}>` : ''}` : (e.email || 'Unknown')).join(', ') || 'Unknown';

  const changed = r.commits.flatMap((c) => c.files.map((f) => ({ ...f, commit: c })));
  const contentFiles = changed.filter((f) => !isMediaPath(f.path) && f.diff && f.diff.status !== 'formatting-only');
  const mediaFiles = changed.filter((f) => isMediaPath(f.path));
  const nameList = [...new Set([...contentFiles.map((f) => f.label), ...mediaFiles.map((f) => `Image ${f.path.split('/').pop()}`)])];
  const what = nameList.length === 0 ? 'Website updated' : nameList.length <= 2 ? nameList.join(' & ') : `${nameList[0]} and ${nameList.length - 1} more`;
  const firstDate = r.commits[0] && r.commits[0].date || '';

  const subject = `[JS Neurominds] ${meta.badge.startsWith('LIVE') ? 'Live' : meta.badge.startsWith('NOT LIVE') ? 'NOT LIVE' : meta.badge === 'SAVED' ? 'Saved' : 'Saved (not visible yet)'}: ${what} — by ${editors[0] && (editors[0].name || editors[0].email) || 'editor'}`;

  /* ---- HTML ---- */
  const rowsHtml = contentFiles.map((f) => {
    const d = f.diff;
    const head = `<tr><td colspan="3" style="background:#eef2f6;padding:8px 10px;font-weight:600;border-top:1px solid #d5dce4">${esc(f.label)}${d.status === 'added' ? ' <span style="color:#0a7a3d">(new)</span>' : d.status === 'removed' ? ' <span style="color:#b42318">(deleted)</span>' : ''}${f.publicUrl && r.siteUrl ? ` · <a href="${esc(r.siteUrl + f.publicUrl)}" style="font-weight:400;color:#175cd3">view page</a>` : ''}</td></tr>`;
    const body = d.rows.map((x) => `<tr><td style="padding:6px 10px;vertical-align:top;color:#475467;width:24%;border-top:1px solid #eaecf0">${esc(x.field)}</td><td style="padding:6px 10px;vertical-align:top;width:38%;border-top:1px solid #eaecf0;${x.before ? 'background:#fef3f2;' : ''}">${x.before ? esc(x.before) : '<span style="color:#98a2b3">—</span>'}</td><td style="padding:6px 10px;vertical-align:top;width:38%;border-top:1px solid #eaecf0;${x.after ? 'background:#ecfdf3;' : ''}">${x.after ? esc(x.after) : '<span style="color:#98a2b3">(removed)</span>'}</td></tr>`).join('');
    const more = d.truncated ? `<tr><td colspan="3" style="padding:6px 10px;color:#667085;border-top:1px solid #eaecf0">… and ${d.truncated} more field(s) changed.</td></tr>` : '';
    return head + body + more;
  }).join('');

  const mediaHtml = mediaFiles.length ? `<h3 style="margin:22px 0 6px;font-size:15px">Images</h3><ul style="margin:0;padding-left:18px">${mediaFiles.map((f) => `<li>${esc(f.status === 'D' ? 'Removed' : f.status === 'A' ? 'Added' : 'Replaced')}: <code>${esc(f.path.replace('public-site/assets/img/', ''))}</code>${f.size ? ` (${Math.round(f.size / 1024)} KB)` : ''}</li>`).join('')}</ul>` : '';

  const commitsHtml = r.commits.map((c) => `<li><code>${esc(c.sha.slice(0, 7))}</code> ${esc(c.date)} — ${esc(c.message.split('\n')[0])}</li>`).join('');

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f2f4f7;font-family:Arial,Helvetica,sans-serif;color:#101828;font-size:14px;line-height:1.45">
<div style="max-width:760px;margin:0 auto;padding:20px">
 <div style="background:#0e1b2a;color:#fff;padding:16px 20px;border-radius:10px 10px 0 0"><div style="font-size:12px;letter-spacing:.08em;opacity:.7">JS NEUROMINDS · WEBSITE CHANGE REPORT</div><div style="font-size:19px;font-weight:600;margin-top:2px">${esc(what)}</div></div>
 <div style="background:#fff;padding:20px;border:1px solid #d5dce4;border-top:0;border-radius:0 0 10px 10px">
  <div style="display:inline-block;background:${meta.color};color:#fff;font-weight:700;font-size:12px;letter-spacing:.05em;padding:4px 10px;border-radius:999px">${esc(meta.badge)}</div>
  <p style="margin:10px 0 14px;font-size:15px">${esc(meta.headline)}${deploy.detail ? `<br><span style="color:#667085;font-size:13px">${esc(deploy.detail)}</span>` : ''}</p>
  <table style="border-collapse:collapse;width:100%;margin-bottom:16px;font-size:13px">
   <tr><td style="padding:3px 0;color:#667085;width:130px">Changed by</td><td>${esc(editorText)}</td></tr>
   <tr><td style="padding:3px 0;color:#667085">When</td><td>${esc(firstDate)}</td></tr>
   <tr><td style="padding:3px 0;color:#667085">Website</td><td><a href="${esc(r.siteUrl || '')}" style="color:#175cd3">${esc(r.siteUrl || '')}</a></td></tr>
   ${deploy.checkedAt ? `<tr><td style="padding:3px 0;color:#667085">Checked</td><td>${esc(deploy.checkedAt)}</td></tr>` : ''}
  </table>
  ${contentFiles.length ? `<h3 style="margin:0 0 6px;font-size:15px">What changed</h3>
  <table style="border-collapse:collapse;width:100%;font-size:13px;border:1px solid #d5dce4"><tr style="background:#f9fafb;color:#475467;text-align:left"><th style="padding:6px 10px">Field</th><th style="padding:6px 10px">Before</th><th style="padding:6px 10px">After</th></tr>${rowsHtml}</table>` : '<p style="color:#667085">No visible text changes (formatting or images only).</p>'}
  ${mediaHtml}
  <h3 style="margin:22px 0 6px;font-size:15px">Technical record</h3>
  <ul style="margin:0;padding-left:18px;color:#475467;font-size:12px">${commitsHtml}</ul>
  ${r.repoUrl ? `<p style="font-size:12px;color:#667085;margin-top:14px">History &amp; one-click undo: <a href="${esc(r.repoUrl)}/commits/main" style="color:#175cd3">${esc(r.repoUrl)}/commits/main</a></p>` : ''}
  <p style="font-size:12px;color:#98a2b3;margin-top:18px">A PDF copy of this report is attached. Sent automatically to the clinic owner, the editor and the site maintainer.</p>
 </div></div></body></html>`;

  /* ---- plain text ---- */
  const text = [
    `${meta.badge} — ${meta.headline}`, '', `Changed by: ${editorText}`, `When: ${firstDate}`, `Website: ${r.siteUrl || ''}`, '',
    ...contentFiles.flatMap((f) => [`## ${f.label}${f.diff.status === 'added' ? ' (new)' : f.diff.status === 'removed' ? ' (deleted)' : ''}`,
      ...f.diff.rows.map((x) => `- ${x.field}: "${x.before || '—'}"  →  "${x.after || '(removed)'}"`), f.diff.truncated ? `  … and ${f.diff.truncated} more` : '', '']),
    ...(mediaFiles.length ? ['## Images', ...mediaFiles.map((f) => `- ${f.status === 'D' ? 'Removed' : f.status === 'A' ? 'Added' : 'Replaced'}: ${f.path}`), ''] : []),
    r.repoUrl ? `History / undo: ${r.repoUrl}/commits/main` : ''
  ].filter((l) => l !== undefined).join('\n');

  const stamp = (firstDate || new Date().toISOString()).replace(/[^0-9]/g, '').slice(0, 12);
  return {
    subject, html, text,
    pdfName: `JS-Neurominds-change-${stamp}.pdf`,
    summary: { what, editor: editorText, state: deploy.state, files: contentFiles.length, images: mediaFiles.length, fields: contentFiles.reduce((n, f) => n + f.diff.rows.length + f.diff.truncated, 0) }
  };
}
