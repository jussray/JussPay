import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker.mjs';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const env = {
  ASSETS: {
    fetch: async request => {
      const pathname = new URL(request.url).pathname;
      if (pathname === '/llms.txt') return new Response('# JussPay\n', { status: 200, headers: { 'content-type': 'text/plain' } });
      if (pathname === '/sitemap.xml') return new Response('<urlset></urlset>', { status: 200, headers: { 'content-type': 'application/xml' } });
      assert.equal(pathname, '/index.html');
      return new Response('<!doctype html><title>JussPay preview</title>', {
        status: 200, headers: { 'content-type': 'text/html' }
      });
    }
  }
};

test('root serves safe public HTML only', async () => {
  const response = await worker.fetch(new Request('https://jusspay.jussco.company/'), env);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /JussPay preview/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
});

test('HEAD serves headers but no body', async () => {
  const response = await worker.fetch(new Request('https://jusspay.jussco.company/', { method: 'HEAD' }), env);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '');
});

test('public worker rejects protected payment routes', async () => {
  for (const path of ['/checkout', '/webhook', '/jbh/checkout', '/health', '/version', '/subscriptions/orders']) {
    const response = await worker.fetch(new Request('https://jusspay.jussco.company' + path), env);
    assert.equal(response.status, 404, path);
  }
});

test('public worker never accepts POST requests', async () => {
  const response = await worker.fetch(new Request('https://jusspay.jussco.company/', { method: 'POST' }), env);
  assert.equal(response.status, 405);
});

test('discovery files serve publicly with correct content types', async () => {
  const llms = await worker.fetch(new Request('https://jusspay.jussco.company/llms.txt'), env);
  assert.equal(llms.status, 200);
  assert.match(llms.headers.get('content-type'), /text\/plain/);
  assert.match(await llms.text(), /# JussPay/);
  const sitemap = await worker.fetch(new Request('https://jusspay.jussco.company/sitemap.xml'), env);
  assert.equal(sitemap.status, 200);
  assert.match(sitemap.headers.get('content-type'), /application\/xml/);
});

test('public root and index GET/HEAD constrain scripts to locked asset and same-origin navigation', async () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);
  const digests = scripts.map(s => createHash('sha256').update(s[1]).digest('base64'));
  for (const path of ['/', '/index.html']) {
    for (const method of ['GET', 'HEAD']) {
      const response = await worker.fetch(new Request('https://jusspay.jussco.company' + path, {method}), env);
      const policy = response.headers.get('content-security-policy');
      assert.ok(policy, 'public landing CSP missing');
      assert.equal(policy.split(";").find(x => x.includes("script-src")).trim(), "script-src 'self' " + digests.map(d => "'sha256-" + d + "'").join(" "));
      assert.ok(policy.includes("frame-ancestors 'none'"));
      assert.ok(policy.includes("object-src 'none'"));
      assert.ok(policy.includes("img-src 'self' data:"));
      assert.doesNotMatch(policy.split(';').find(x => x.includes('script-src')), /unsafe-inline|unsafe-eval/);
      assert.equal(response.headers.get('x-frame-options'), 'DENY');
      if (method === 'HEAD') assert.equal(await response.text(), '');
    }
  }
});
