import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(resolve(root, path), 'utf8');

test('CI workflow uses explicit read permissions and immutable action refs', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /^permissions:\n  contents: read$/m);

  const uses = ci.split('\n').filter(line => /^\s*-?\s*uses:\s/.test(line));
  assert.ok(uses.length >= 10, `expected pinned steps, found ${uses.length}`);
  for (const line of uses) {
    assert.match(line, /@[0-9a-f]{40}\s+#\s+v?[0-9]+\.[0-9]+/, `unpinned action: ${line.trim()}`);
  }

  const checkouts = (ci.match(/uses: actions\/checkout@/g) ?? []).length;
  const withDisabledCredentials = (ci.match(/persist-credentials: false/g) ?? []).length;
  assert.ok(checkouts > 0);
  assert.equal(withDisabledCredentials, checkouts, 'every checkout must disable credential persistence');
});

test('CI scans OS packages in the built release image', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /uses: aquasecurity\/setup-trivy@[0-9a-f]{40}/);
  assert.match(ci, /uses: aquasecurity\/trivy-action@[0-9a-f]{40}/);
  for (const input of ['scan-type: image', 'image-ref: finos:ci', 'vuln-type: os', "exit-code: '1'", 'skip-setup-trivy: true']) {
    assert.ok(ci.includes(input), `missing Trivy input: ${input}`);
  }
});

test('Docker build and proxy images are pinned to reviewed digests', () => {
  const dockerfile = read('Dockerfile');
  const fromLines = dockerfile.split('\n').filter(line => line.startsWith('FROM '));
  assert.equal(fromLines.length, 2);
  for (const line of fromLines) {
    assert.match(line, /^FROM node:22-bookworm-slim@sha256:[0-9a-f]{64} AS /, `unpinned base: ${line}`);
  }

  const compose = read('deploy/compose.yml');
  assert.match(compose, /image: caddy:2-alpine@sha256:[0-9a-f]{64}/);
  assert.doesNotMatch(compose, /image: caddy:2-alpine\n/);
});

test('CSP baseline is report-only and keeps the enforced headers', () => {
  const config = read('next.config.ts');
  assert.match(config, /key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'"/);
  assert.match(config, /key: "Content-Security-Policy-Report-Only"/);
  assert.match(config, /script-src 'self' 'unsafe-inline' 'report-sample'/);
  assert.match(config, /report-to csp-endpoint/);
  assert.match(config, /report-uri \/csp-reports/);

  const caddy = read('deploy/Caddyfile');
  assert.ok(caddy.includes('Reporting-Endpoints "csp-endpoint=\\"/csp-reports\\""'));
  assert.match(caddy, /path \/csp-reports/);
  assert.match(caddy, /respond 204/);
});

test('Dependabot defines the update path for every pinned input', () => {
  const dependabot = read('.github/dependabot.yml');
  for (const ecosystem of ['github-actions', 'docker', 'docker-compose']) {
    assert.match(dependabot, new RegExp(`package-ecosystem: ${ecosystem.replace('-', '\\-')}`));
  }
});
