/**
 * JS Neurominds V1 — scripts/notify-change.js
 * Runs in GitHub Actions after content is saved from the admin (or any push touching /content or
 * uploaded images). It
 *   1. works out WHO changed WHAT (field-by-field, old → new) from git,
 *   2. waits until the website has really been rebuilt (Cloudflare Pages check + the live page
 *      containing the new text), or reports a failed build,
 *   3. sends one email (HTML + PDF attachment) to the owner, the editor and the maintainer through
 *      the clinic's own Apps Script web app (free Gmail quota — no third-party mail service).
 *
 * Env:  NOTIFY_URL, NOTIFY_SECRET   Apps Script web app + shared secret (GitHub repo secrets)
 *       NOTIFY_TO                   extra recipients, comma separated (always notified)
 *       SITE_URL                    default https://neurominds.in
 *       GITHUB_REPOSITORY, GITHUB_TOKEN, TO_SHA, BEFORE_SHA   (set by the workflow)
 * Flags: --from <sha> --to <sha>  explicit range     --dry-run  build + write report, send nothing
 *        --no-wait                skip the publish wait   --out <dir>  where --dry-run writes files
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseEditor, buildRecipients, isTrackedPath, isMediaPath, describeFile, diffJson, checkableValues, normalizeText, buildReport
} from './lib/change-report.js';

const arg = (name, def = '') => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true) : def; };
const DRY = process.argv.includes('--dry-run');
const NO_WAIT = process.argv.includes('--no-wait') || DRY;
const SITE_URL = (process.env.SITE_URL || 'https://neurominds.in').replace(/\/$/, '');
const REPO = process.env.GITHUB_REPOSITORY || 'Chandrraagupthaareddey/js-neurominds-v1';
const REPO_URL = `https://github.com/${REPO}`;
const TOKEN = process.env.GITHUB_TOKEN || '';
// The clinic owner + the maintainer always get every report (plus whoever made the change).
const DEFAULT_ALWAYS = 'jsneurominds5@gmail.com,tcgr.8553665381@gmail.com';

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
const gitOr = (fallback, ...a) => { try { return git(...a); } catch (e) { return fallback; } };

/* --------------------------------------------------------- collect changes */
export function collectCommits(from, to) {
  const zero = !from || /^0+$/.test(from);
  const base = zero ? gitOr('', 'rev-parse', `${to}~1`).trim() : from;
  const range = base ? `${base}..${to}` : to;
  const raw = git('log', '--reverse', '--format=%H%x1f%an%x1f%aI%x1f%B%x1e', range);
  const commits = [];
  for (const rec of raw.split('\x1e')) {
    const t = rec.replace(/^\n+/, ''); if (!t.trim()) continue;
    const [sha, authorName, date, message] = t.split('\x1f');
    if (/\[skip[ -]notify\]/i.test(message)) continue;
    const status = git('diff-tree', '--no-commit-id', '--name-status', '-r', '--root', '-M0', sha).split('\n').filter(Boolean);
    const files = [];
    for (const line of status) {
      const [st, ...rest] = line.split('\t'); const path = rest[rest.length - 1];
      if (!isTrackedPath(path)) continue;
      const s = st[0];
      const info = { path, status: s, ...describeFile(path) };
      if (isMediaPath(path)) { info.size = s === 'D' ? 0 : Number(gitOr('0', 'cat-file', '-s', `${sha}:${path}`)) || 0; }
      else info.diff = diffJson(s === 'A' ? '' : gitOr('', 'show', `${sha}^:${path}`), s === 'D' ? '' : gitOr('', 'show', `${sha}:${path}`));
      files.push(info);
    }
    if (!files.length) continue;
    // Admin saves carry "— by Name <email>". Anything else is a direct git push by a developer.
    const editor = parseEditor(message);
    if (!editor.name && !editor.email) editor.name = `${authorName || 'Developer'} (developer update)`;
    commits.push({ sha, message: message.trim(), date: date.replace('T', ' ').replace(/([+-]\d\d:\d\d|Z)$/, ' $1').trim(), editor, files });
  }
  return commits;
}

/* ---------------------------------------------------------- wait for live */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function gh(path) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/${path}`, { headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${TOKEN}`, 'user-agent': 'jsnm-notify' } });
  return res.ok ? res.json() : null;
}
const FAIL = /failure|error|cancel|timed_out|action_required/i; const OK = /success|neutral|skipped/i;
const isPublicCloudflare = (s) => /cloudflare|pages/i.test(s) && !/admin/i.test(s);

/** 'success' | 'failure' | 'pending' | 'none' for the PUBLIC site's Cloudflare Pages build of this commit. */
export async function cloudflareState(sha) {
  if (!TOKEN) return { state: 'none' };
  const signals = [];
  const checks = await gh(`commits/${sha}/check-runs?per_page=50`);
  for (const c of (checks && checks.check_runs) || []) {
    if (isPublicCloudflare(`${c.name} ${(c.app && c.app.slug) || ''}`)) signals.push({ name: c.name, ok: c.status === 'completed' ? (OK.test(c.conclusion || '') ? 'ok' : 'fail') : 'wait', detail: c.output && c.output.title || '' });
  }
  const statuses = await gh(`commits/${sha}/statuses?per_page=50`);
  const seen = new Set();
  for (const s of statuses || []) {
    if (seen.has(s.context) || !isPublicCloudflare(`${s.context} ${s.target_url || ''}`)) continue; seen.add(s.context);
    signals.push({ name: s.context, ok: FAIL.test(s.state) ? 'fail' : OK.test(s.state) ? 'ok' : 'wait', detail: s.description || '' });
  }
  if (!signals.length) return { state: 'none' };
  const bad = signals.find((x) => x.ok === 'fail');
  if (bad) return { state: 'failure', detail: `${bad.name}${bad.detail ? ' — ' + bad.detail : ''}` };
  return { state: signals.every((x) => x.ok === 'ok') ? 'success' : 'pending' };
}

async function liveHasText(url, values) {
  try {
    const res = await fetch(`${url}${url.includes('?') ? '&' : '?'}cb=${Date.now()}`, { headers: { 'cache-control': 'no-cache', 'user-agent': 'jsnm-notify' } });
    if (!res.ok) return false;
    const page = normalizeText(await res.text());
    return values.some((v) => page.includes(normalizeText(v)));
  } catch (e) { return false; }
}

export async function waitUntilLive(commits, { timeoutMs = 12 * 60000, intervalMs = Number(process.env.NOTIFY_POLL_MS) || 20000 } = {}) {
  const head = commits[commits.length - 1].sha;
  // Pages to confirm: the public page each changed file feeds, with a few new text values to look for.
  const targets = new Map();
  for (const c of commits) for (const f of c.files) {
    if (!f.publicUrl || !f.diff || f.diff.status === 'removed') continue;
    const vals = checkableValues(f.diff.rows);
    if (vals.length) targets.set(f.publicUrl, [...(targets.get(f.publicUrl) || []), ...vals]);
  }
  const started = Date.now(); let cfSuccessAt = 0; let last = { state: 'none' };
  while (true) {
    last = await cloudflareState(head);
    if (last.state === 'failure') return { state: 'failed', detail: `Cloudflare Pages reported: ${last.detail}. Open the Cloudflare dashboard → Workers & Pages → js-neurominds-v1 → Deployments for the log.` };
    if (last.state === 'success' && !cfSuccessAt) cfSuccessAt = Date.now();
    let verified = true;
    for (const [path, vals] of targets) { if (!(await liveHasText(SITE_URL + path, vals))) { verified = false; break; } }
    // LIVE needs proof: the new text visible on the page, or (for settings with nothing to look for)
    // Cloudflare's own success signal. A timer alone never counts.
    const cfDone = last.state === 'success' || last.state === 'none';
    if (verified && (targets.size ? cfDone : last.state === 'success')) {
      return { state: 'live', detail: targets.size ? `Verified: the new text is showing on ${[...targets.keys()].map((p) => SITE_URL + p).join(', ')}.` : last.state === 'success' ? 'Cloudflare Pages finished publishing this change.' : 'Settings are applied in the next site build (no visible text to check).', checkedAt: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC' };
    }
    if (Date.now() - started > timeoutMs) {
      return { state: 'pending', detail: last.state === 'pending' ? 'Cloudflare is still building. Check again in a few minutes.' : last.state === 'none' && !targets.size ? 'Could not confirm automatically (no Cloudflare status yet). Check the Cloudflare Deployments page.' : 'The website did not show the new text within 12 minutes (it may be cached). Please refresh in a few minutes; if it is still old, reply to this email.', checkedAt: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC' };
    }
    await sleep(intervalMs);
  }
}

/* ------------------------------------------------------------------- main */
async function main() {
  const to = arg('to', process.env.TO_SHA || process.env.GITHUB_SHA || 'HEAD'); const from = arg('from', process.env.BEFORE_SHA || '');
  const commits = collectCommits(from === true ? '' : from, to === true ? 'HEAD' : to);
  if (!commits.length) { console.log('notify: no content/image changes in this range — nothing to report.'); return; }

  const recipients = buildRecipients(DEFAULT_ALWAYS, process.env.NOTIFY_TO, commits.map((c) => c.editor.email));
  let deploy = { state: 'saved' };
  if (!NO_WAIT) { console.log('notify: waiting for the website to publish…'); deploy = await waitUntilLive(commits); }
  const report = buildReport({ siteUrl: SITE_URL, repoUrl: REPO_URL, commits, deploy });
  console.log(`notify: ${report.subject}\nnotify: to ${recipients.join(', ')}`);

  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${report.subject}\n\n${report.text.replace(/^## /gm, '#### ')}\n`);
  if (DRY) {
    const out = arg('out', '/tmp/notify-out'); mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'report.html'), report.html); writeFileSync(join(out, 'report.txt'), report.text);
    writeFileSync(join(out, 'meta.json'), JSON.stringify({ subject: report.subject, recipients, summary: report.summary, pdfName: report.pdfName }, null, 2));
    console.log(`notify: dry run — wrote ${out}/report.html`); return;
  }
  const url = process.env.NOTIFY_URL; const secret = process.env.NOTIFY_SECRET;
  if (!url || !secret) { console.warn('notify: NOTIFY_URL / NOTIFY_SECRET not set — email skipped (report is in the job summary). See docs/CHANGE_NOTIFICATIONS.md.'); return; }
  const res = await fetch(url, {
    method: 'POST', redirect: 'follow', headers: { 'content-type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'notifyContentChange', payload: { secret, to: recipients, subject: report.subject, html: report.html, text: report.text, pdfName: report.pdfName, summary: { ...report.summary, sha: commits[commits.length - 1].sha, repo: REPO } } })
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok || !out.success) { console.error('notify: email service refused the request:', JSON.stringify(out).slice(0, 300)); process.exitCode = 1; return; }
  console.log(`notify: email sent (${out.data && out.data.sent || recipients.length} recipient(s)).`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error('notify: failed —', e); process.exit(1); });
