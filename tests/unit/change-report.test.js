import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseEditor, buildRecipients, isTrackedPath, describeFile, diffJson, checkableValues, normalizeText, buildReport
} from '../../scripts/lib/change-report.js';

test('parseEditor reads the admin commit signature', () => {
  assert.deepEqual(parseEditor('Content: update Page Text "home" — by JS Neurominds <JSNeuroMinds5@Gmail.com>'), { name: 'JS Neurominds', email: 'jsneurominds5@gmail.com' });
  assert.deepEqual(parseEditor('Media: upload "x.webp" — by Dr J'), { name: 'Dr J', email: '' });
  assert.deepEqual(parseEditor('Fix footer spacing'), { name: '', email: '' });
});

test('recipients are de-duplicated, lower-cased and validated', () => {
  assert.deepEqual(buildRecipients('A@x.com, b@x.com; not-an-email', ['a@x.com', 'C@x.com', ''], undefined), ['a@x.com', 'b@x.com', 'c@x.com']);
});

test('only content JSON and image files are tracked', () => {
  assert.ok(isTrackedPath('content/pages/home.json'));
  assert.ok(isTrackedPath('public-site/assets/img/doctors/a.webp'));
  assert.ok(!isTrackedPath('public-site/assets/js/app.js'));
  assert.ok(!isTrackedPath('admin/config.yml'));
});

test('files are described in plain language with their public page', () => {
  assert.deepEqual(describeFile('content/pages/home.json'), { label: 'Page text · Home', publicUrl: '/' });
  assert.deepEqual(describeFile('content/conditions/panic-disorder.json'), { label: 'Condition · Panic Disorder', publicUrl: '/conditions/panic-disorder' });
  assert.equal(describeFile('content/clinic.json').publicUrl, '/');
  assert.equal(describeFile('content/settings/seo.json').label, 'Site settings · SEO');
});

test('diffJson lists changed fields with before/after and ignores formatting-only edits', () => {
  const a = '{"title":"Old","trust":[{"label":"Years of care"},{"label":"All ages"}],"keep":"same"}';
  const b = '{\n  "title": "New",\n  "trust": [\n    {"label": "Years of Experience"},\n    {"label": "All ages"}\n  ],\n  "keep": "same"\n}';
  const d = diffJson(a, b);
  assert.equal(d.status, 'edited');
  assert.deepEqual(d.rows.map((r) => [r.field, r.before, r.after]), [['Title', 'Old', 'New'], ['Trust #1 label', 'Years of care', 'Years of Experience']]);
  const fmt = diffJson('{"a":1,"b":[1,2]}', '{\n "a": 1,\n "b": [\n  1,\n  2\n ]\n}');
  assert.equal(fmt.status, 'formatting-only'); assert.equal(fmt.rows.length, 0);
});

test('diffJson handles new files, deleted files and unreadable JSON', () => {
  assert.equal(diffJson('', '{"name":"Dr A","bio":"x"}').status, 'added');
  assert.equal(diffJson('{"name":"Dr A"}', '').status, 'removed');
  assert.equal(diffJson('{"name":"Dr A"}', '{broken').rows[0].field, '(file)');
  assert.equal(diffJson('', '{"name":"Dr A"}').headline, 'Dr A');
});

test('long values are clipped and large diffs are truncated with a count', () => {
  const big = {}; for (let i = 0; i < 55; i++) big['f' + i] = 'v' + i;
  const d = diffJson('{}', JSON.stringify(big));
  assert.equal(d.rows.length, 40); assert.equal(d.truncated, 15);
  assert.ok(diffJson('{"a":"x"}', JSON.stringify({ a: 'y'.repeat(500) })).rows[0].after.length <= 280);
});

test('checkableValues picks visible text only; normalizeText compares tags/entities fairly', () => {
  const rows = diffJson('{}', JSON.stringify({ t: 'Calm, capable care for <em>your peace</em>.', flag: 'true', url: 'https://x.com/a', short: 'ab', n: '12345' })).rows;
  const vals = checkableValues(rows);
  assert.deepEqual(vals, ['Calm, capable care for <em>your peace</em>.', '12345'].filter((v) => v !== '12345'));
  assert.ok(normalizeText('<h1>Calm, capable care for <em>your peace</em>.</h1>').includes(normalizeText(vals[0])));
  assert.equal(normalizeText('Psychiatry &amp; Diagnostics'), 'psychiatry & diagnostics');
});

const commit = (over = {}) => ({
  sha: 'abcdef1234567', date: '2026-11-27 12:59:23 +05:30', message: 'Content: update Page Text "home" — by JS Neurominds <js@x.com>',
  editor: { name: 'JS Neurominds', email: 'js@x.com' },
  files: [{ path: 'content/pages/home.json', status: 'M', ...describeFile('content/pages/home.json'), diff: diffJson('{"title":"A <b>"}', '{"title":"B & C"}') }], ...over
});

test('buildReport: live state, escaped HTML, plain text and subject', () => {
  const r = buildReport({ siteUrl: 'https://neurominds.in', repoUrl: 'https://github.com/o/r', commits: [commit()], deploy: { state: 'live', detail: 'Verified.' } });
  assert.match(r.subject, /^\[JS Neurominds\] Live: Page text · Home — by JS Neurominds$/);
  assert.ok(r.html.includes('LIVE') && r.html.includes('A &lt;b&gt;') && r.html.includes('B &amp; C'), 'values escaped');
  assert.ok(r.html.includes('https://neurominds.in/') && r.html.includes('/commits/main'));
  assert.ok(r.text.includes('Title: "A <b>"  →  "B & C"'));
  assert.match(r.pdfName, /^JS-Neurominds-change-\d+\.pdf$/);
  assert.deepEqual([r.summary.files, r.summary.fields, r.summary.state], [1, 1, 'live']);
});

test('buildReport: failed build and pending states are loud and honest', () => {
  const f = buildReport({ siteUrl: 'https://neurominds.in', commits: [commit()], deploy: { state: 'failed', detail: 'Cloudflare Pages reported: build error' } });
  assert.match(f.subject, /NOT LIVE/); assert.ok(f.html.includes('BUILD FAILED') && f.html.includes('old version is still showing'));
  const p = buildReport({ siteUrl: 'https://neurominds.in', commits: [commit()], deploy: { state: 'pending' } });
  assert.match(p.subject, /not visible yet/);
});

test('buildReport: images, formatting-only commits and multiple editors', () => {
  const img = { path: 'public-site/assets/img/doctors/dr.webp', status: 'M', label: 'x', publicUrl: '', size: 20480 };
  const fmtOnly = { path: 'content/pages/about.json', status: 'M', ...describeFile('content/pages/about.json'), diff: diffJson('{"a":1}', '{ "a": 1 }') };
  const r = buildReport({ siteUrl: 's', commits: [commit({ files: [img, fmtOnly] }), commit({ editor: { name: 'Chandra', email: 'c@x.com' }, files: [] })], deploy: { state: 'saved' } });
  assert.ok(r.html.includes('Replaced') && r.html.includes('dr.webp') && r.html.includes('20 KB'));
  assert.ok(r.html.includes('No visible text changes'), 'formatting-only is not reported as a change');
  assert.ok(r.html.includes('js@x.com') && r.html.includes('c@x.com'));
  assert.equal(r.summary.images, 1); assert.equal(r.summary.files, 0);
});
