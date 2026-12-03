import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

const env = {
  SESSION_SECRET: 'test-secret-please-change', GITHUB_TOKEN: 'ghp_dummy', GITHUB_REPO: 'owner/repo',
  SUPER_ADMIN_EMAILS: 'super@example.com', ADMIN_EMAILS: 'admin@example.com', ALLOWED_ORIGINS: 'https://admin.example.com',
  GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'y'
};
const req = (path, init = {}) => new Request('https://admin.example.com' + path, init);

// Mint a session the same way the Worker does (copy of its signing scheme).
const te = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function mint(email, role) {
  const body = b64u(te.encode(JSON.stringify({ email, name: 'T', role, exp: Math.floor(Date.now() / 1000) + 600 })));
  const key = await crypto.subtle.importKey('raw', te.encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `${body}.${b64u(await crypto.subtle.sign('HMAC', key, te.encode(body)))}`;
}

test('unauthenticated GitHub proxy calls are rejected', async () => {
  const r = await worker.fetch(req('/gh/api/v3/user'), env);
  assert.equal(r.status, 401);
});

test('/auth redirects to Google and remembers popup mode', async () => {
  const r = await worker.fetch(req('/auth?provider=github&site_id=admin.example.com'), env);
  assert.equal(r.status, 302);
  assert.ok(r.headers.get('location').startsWith('https://accounts.google.com/o/oauth2/v2/auth?'));
  assert.ok(/jsnm_oauth=/.test(r.headers.get('set-cookie')));
});

test('/user returns the Google identity for a valid session; tampered token rejected', async () => {
  const t = await mint('admin@example.com', 'admin');
  const r = await worker.fetch(req('/gh/api/v3/user', { headers: { authorization: 'token ' + t } }), env);
  assert.equal(r.status, 200);
  const u = await r.json();
  assert.equal(u.email, 'admin@example.com'); assert.equal(u.role, 'admin');
  const bad = await worker.fetch(req('/gh/api/v3/user', { headers: { authorization: 'token ' + t.slice(0, -2) + 'xx' } }), env);
  assert.equal(bad.status, 401);
  const unknown = await mint('stranger@example.com', 'admin');
  const r2 = await worker.fetch(req('/gh/api/v3/user', { headers: { authorization: 'token ' + unknown } }), env);
  assert.equal(r2.status, 401, 'email not in any role list → rejected even with a validly signed token');
});

test('admin role cannot change super-admin-only files; super admin can', async () => {
  const body = JSON.stringify({ query: 'mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }',
    variables: { input: { fileChanges: { additions: [{ path: 'content/settings/feature_flags.json', contents: 'e30=' }] } } } });
  const admin = await mint('admin@example.com', 'admin');
  const r = await worker.fetch(req('/gh/api/graphql', { method: 'POST', headers: { authorization: 'bearer ' + admin, 'content-type': 'application/json' }, body }), env);
  assert.equal(r.status, 403);
  // Content edits by an admin are allowed through to GitHub (we only check it is not blocked here).
  const ok = JSON.stringify({ query: 'mutation { createCommitOnBranch(input: {fileChanges: {additions: [{path: "content/conditions/anxiety.json", contents: "e30="}]}}) { commit { oid } } }' });
  const r2 = await worker.fetch(req('/gh/api/graphql', { method: 'POST', headers: { authorization: 'bearer ' + admin, 'content-type': 'application/json' }, body: ok }), env);
  assert.notEqual(r2.status, 403);
});

test('other repositories are blocked', async () => {
  const t = await mint('super@example.com', 'super_admin');
  const r = await worker.fetch(req('/gh/api/v3/repos/someone/else/contents/x', { headers: { authorization: 'token ' + t } }), env);
  assert.equal(r.status, 403);
});

test('admin role may upload images to the media folder, but nothing else under public-site/', async () => {
  const admin = await mint('admin@example.com', 'admin');
  const commit = (path) => JSON.stringify({ query: 'mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }',
    variables: { input: { fileChanges: { additions: [{ path, contents: 'e30=' }] } } } });
  const send = (path) => worker.fetch(req('/gh/api/graphql', { method: 'POST', headers: { authorization: 'bearer ' + admin, 'content-type': 'application/json' }, body: commit(path) }), env);
  assert.notEqual((await send('public-site/assets/img/doctors/dr-jayapriya.webp')).status, 403, 'photo upload allowed');
  assert.notEqual((await send('public-site/assets/img/blog/new-post.jpg')).status, 403, 'jpg allowed');
  assert.equal((await send('public-site/assets/img/evil.svg')).status, 403, 'svg (can carry script) still blocked');
  assert.equal((await send('public-site/assets/js/app.js')).status, 403, 'site code still blocked');
  assert.equal((await send('public-site/assets/img/../js/app.js')).status, 403, 'path traversal blocked');
  assert.equal((await send('public-site/booking.html')).status, 403, 'html pages still blocked');
});

test('/api/publish-status: needs a session; maps the Cloudflare check run to building / live / failed', async () => {
  const unauth = await worker.fetch(req('/api/publish-status'), env);
  assert.equal(unauth.status, 401);

  const t = await mint('admin@example.com', 'admin');
  const realFetch = globalThis.fetch;
  const withChecks = async (check_runs, ageMin = 1) => {
    globalThis.fetch = async (u) => {
      const url = String(u);
      const body = /check-runs/.test(url) ? { check_runs }
        : { sha: 'abcdef1234567890', commit: { message: 'Content: update Page Text "home" — by JS Neurominds <js@x.com>', committer: { date: new Date(Date.now() - ageMin * 60000).toISOString() } } };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const r = await worker.fetch(req('/api/publish-status', { headers: { authorization: 'token ' + t } }), env);
    return r.json();
  };
  try {
    let j = await withChecks([]);
    assert.equal(j.state, 'building'); assert.equal(j.sha, 'abcdef1'); assert.equal(j.by, 'JS Neurominds');
    j = await withChecks([{ name: 'Cloudflare Pages: js-neurominds-v1', status: 'in_progress', app: { slug: 'cloudflare-workers-and-pages' } }]);
    assert.equal(j.state, 'building');
    j = await withChecks([{ name: 'Cloudflare Pages: js-neurominds-v1', status: 'completed', conclusion: 'success', output: { title: 'Deployed successfully' }, completed_at: '2026-12-01T08:34:21Z', details_url: 'https://dash.cloudflare.com/x', app: { slug: 'cloudflare-workers-and-pages' } }]);
    assert.equal(j.state, 'live'); assert.equal(j.detail, 'Deployed successfully');
    j = await withChecks([{ name: 'Cloudflare Pages: js-neurominds-v1', status: 'completed', conclusion: 'failure', output: { title: 'Build failed' }, app: { slug: 'cloudflare-workers-and-pages' } }]);
    assert.equal(j.state, 'failed');
    // a failing ADMIN build must not mark the public site failed
    j = await withChecks([{ name: 'Cloudflare Pages: jsnm-admin-v1', status: 'completed', conclusion: 'failure', app: { slug: 'cloudflare-workers-and-pages' } }]);
    assert.equal(j.state, 'building');
    j = await withChecks([], 60);
    assert.equal(j.state, 'unknown', 'old commit with no build status is not reported as building forever');
  } finally { globalThis.fetch = realFetch; }
});
