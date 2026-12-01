import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.GITHUB_TOKEN = 'test-token';
const { cloudflareState } = await import('../../scripts/notify-change.js');

function mockGitHub({ checks = [], statuses = [] }) {
  globalThis.fetch = async (url) => {
    const body = String(url).includes('/check-runs') ? { check_runs: checks } : statuses;
    return { ok: true, json: async () => body };
  };
}

test('no Cloudflare signal → none (we fall back to checking the live page)', async () => {
  mockGitHub({});
  assert.equal((await cloudflareState('abc')).state, 'none');
});

test('public-site build succeeded / pending / failed are detected; the admin project is ignored', async () => {
  mockGitHub({ checks: [{ name: 'Cloudflare Pages: js-neurominds-v1', status: 'completed', conclusion: 'success', app: { slug: 'cloudflare-pages' } }] });
  assert.equal((await cloudflareState('abc')).state, 'success');

  mockGitHub({ checks: [{ name: 'Cloudflare Pages: js-neurominds-v1', status: 'in_progress', conclusion: null, app: { slug: 'cloudflare-pages' } }] });
  assert.equal((await cloudflareState('abc')).state, 'pending');

  mockGitHub({ checks: [{ name: 'Cloudflare Pages: js-neurominds-v1', status: 'completed', conclusion: 'failure', output: { title: 'Build failed' }, app: { slug: 'cloudflare-pages' } }] });
  const f = await cloudflareState('abc');
  assert.equal(f.state, 'failure'); assert.match(f.detail, /Build failed/);

  // A failing ADMIN build must not mark the public change as failed.
  mockGitHub({ checks: [
    { name: 'Cloudflare Pages: jsnm-admin-v1', status: 'completed', conclusion: 'failure', app: { slug: 'cloudflare-pages' } },
    { name: 'Cloudflare Pages: js-neurominds-v1', status: 'completed', conclusion: 'success', app: { slug: 'cloudflare-pages' } }] });
  assert.equal((await cloudflareState('abc')).state, 'success');
});

test('legacy commit-status integration is understood too (latest status per context wins)', async () => {
  mockGitHub({ statuses: [
    { context: 'Cloudflare Pages', state: 'success', description: 'Deployed', target_url: 'https://js-neurominds-v1.pages.dev' },
    { context: 'Cloudflare Pages', state: 'pending', description: 'Building', target_url: 'https://js-neurominds-v1.pages.dev' }] });
  assert.equal((await cloudflareState('abc')).state, 'success');
  mockGitHub({ statuses: [{ context: 'Cloudflare Pages', state: 'failure', description: 'Build failed', target_url: 'https://js-neurominds-v1.pages.dev' }] });
  assert.equal((await cloudflareState('abc')).state, 'failure');
});
