import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { mirrorPackages, publishTarball } from './mirror-github-packages.mjs';

const TOKEN = 'test-github-secret';
const PUBLIC = 'https://registry.npmjs.org';
const GITHUB = 'https://npm.pkg.github.com';

function source(t, overrides = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'orbit-mirror-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'package'));
  const manifest = {
    name: '@modernrelay/orbit-core', version: '1.2.3',
    repository: { type: 'git', url: 'git+https://github.com/ModernRelay/orbit.git' },
    scripts: { prepublishOnly: 'exit 99', publish: 'exit 99', postpublish: 'exit 99' },
    ...overrides,
  };
  writeFileSync(path.join(dir, 'package/package.json'), JSON.stringify(manifest));
  const tarball = path.join(dir, 'source.tgz');
  execFileSync('tar', ['-czf', tarball, '-C', dir, 'package']);
  const bytes = readFileSync(tarball);
  const dist = {
    integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
    shasum: createHash('sha1').update(bytes).digest('hex'),
    tarball: `${PUBLIC}/${manifest.name}/-/orbit-core-${manifest.version}.tgz`,
  };
  return { dir, manifest, bytes, metadata: { ...manifest, dist }, pkg: { name: manifest.name, version: manifest.version, dir } };
}

function harness(src, { target = null, targetStatus = 200, publicMissing = 0, tags = { latest: src.pkg.version } } = {}) {
  const calls = [];
  const published = [];
  let elapsed = 0;
  let checks = 0;
  let currentTarget = target;
  const options = {
    packages: [src.pkg], token: TOKEN, log: () => {},
    now: () => elapsed,
    sleep: async (ms) => { elapsed += ms; },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      const origin = new URL(url).origin;
      assert.equal(options.redirect, 'error');
      if (origin === PUBLIC) {
        assert.deepEqual(options.headers, {});
        if (url === src.metadata.dist.tarball) return new Response(src.bytes);
        if (url === `${PUBLIC}/${encodeURIComponent(src.pkg.name)}`) return Response.json({ name: src.pkg.name, 'dist-tags': tags });
        if (checks++ < publicMissing) return new Response('', { status: 404 });
        return Response.json(src.metadata);
      }
      assert.equal(origin, GITHUB);
      assert.deepEqual(options.headers, { authorization: `Bearer ${TOKEN}` });
      if (targetStatus !== 200) return new Response('', { status: targetStatus });
      return currentTarget === null ? new Response('', { status: 404 })
        : Response.json({ name: src.pkg.name, versions: currentTarget });
    },
    publishImpl: async (tarball) => {
      assert.deepEqual(readFileSync(tarball), src.bytes);
      published.push(tarball);
      currentTarget = { [src.pkg.version]: src.metadata };
    },
  };
  return { calls, published, options, elapsed: () => elapsed };
}

test('mirrors exact verified bytes, isolates credentials, and skips an identical version on retry', async (t) => {
  const src = source(t);
  const h = harness(src);
  assert.deepEqual(await mirrorPackages(h.options), [{ name: src.pkg.name, version: '1.2.3', status: 'published' }]);
  assert.equal(h.published.length, 1);
  assert.ok(!existsSync(path.dirname(h.published[0])), 'temporary artifacts cleaned up');
  assert.deepEqual(await mirrorPackages(h.options), [{ name: src.pkg.name, version: '1.2.3', status: 'existing' }]);
  assert.equal(h.published.length, 1, 'retry must not publish again');
  assert.ok(h.calls.some(({ url }) => new URL(url).origin === PUBLIC));
  assert.ok(h.calls.some(({ url }) => new URL(url).origin === GITHUB));
});

test('allows a new version of an existing package and tolerates more than six minutes of public propagation', async (t) => {
  const src = source(t);
  const h = harness(src, { target: {}, publicMissing: 25 });
  await mirrorPackages(h.options);
  assert.equal(h.elapsed(), 375_000);
  assert.equal(h.published.length, 1);
});

test('fails on conflicting target content instead of overwriting an existing version', async (t) => {
  const src = source(t);
  const h = harness(src, { target: { '1.2.3': { ...src.metadata, dist: { shasum: '0'.repeat(40) } } } });
  await assert.rejects(mirrorPackages(h.options), /conflicting tarball integrity/);
  assert.equal(h.published.length, 0);
});

test('401, 403, and 500 are failures, not absent GitHub packages', async (t) => {
  const src = source(t);
  for (const targetStatus of [401, 403, 500]) {
    const h = harness(src, { targetStatus });
    await assert.rejects(mirrorPackages(h.options), new RegExp(`lookup failed \\(${targetStatus}\\)`));
    assert.equal(h.published.length, 0);
  }
});

test('invalid existing version metadata is not treated as an absent version', async (t) => {
  const src = source(t);
  for (const version of [null, { ...src.metadata, version: '1.2.4' }]) {
    const h = harness(src, { target: { '1.2.3': version } });
    await assert.rejects(mirrorPackages(h.options), /GitHub Packages version: expected/);
    assert.equal(h.published.length, 0);
  }
});

test('rejects corrupted public tarballs and wrong packaged identities before writing', async (t) => {
  const src = source(t);
  src.bytes = Buffer.from('corrupt archive');
  const h = harness(src);
  await assert.rejects(mirrorPackages(h.options), /Public npm .*conflicting tarball integrity/);
  assert.equal(h.published.length, 0);

  const other = source(t, { name: '@modernrelay/orbit-react' });
  other.pkg.name = '@modernrelay/orbit-core';
  other.metadata.name = other.pkg.name;
  const mismatch = harness(other);
  await assert.rejects(mirrorPackages(mismatch.options), /Packaged manifest: expected/);
  assert.equal(mismatch.published.length, 0);
});

test('refuses tarball redirects to another registry and wrong repository links', async (t) => {
  const src = source(t);
  src.metadata.dist.tarball = 'https://example.com/package.tgz';
  const h = harness(src);
  await assert.rejects(mirrorPackages(h.options), /Refusing unexpected registry URL/);
  assert.equal(h.published.length, 0);
  const wrongRepo = harness(source(t, { repository: 'https://github.com/other/repo' }));
  await assert.rejects(mirrorPackages(wrongRepo.options), /linked to ModernRelay\/orbit/);
  assert.equal(wrongRepo.published.length, 0);
});

test('accepts a lost publish response only after verifying the exact stored version', async (t) => {
  const src = source(t);
  const h = harness(src);
  const publish = h.options.publishImpl;
  h.options.publishImpl = async (...args) => {
    await publish(...args);
    throw new Error('connection lost after write');
  };
  assert.equal((await mirrorPackages(h.options))[0].status, 'published');
  assert.equal(h.published.length, 1);
});

test('bounds missing source and missing target propagation without repeating a publish', async (t) => {
  const src = source(t);
  const missingSource = harness(src, { publicMissing: Infinity });
  await assert.rejects(mirrorPackages({ ...missingSource.options, publicWaitMs: 30_000 }), /Public npm request failed \(404\)/);
  assert.equal(missingSource.elapsed(), 30_000);
  assert.equal(missingSource.published.length, 0);
  const missingTarget = harness(src);
  let writes = 0;
  missingTarget.options.publishImpl = async () => { writes++; throw new Error('publish rejected'); };
  await assert.rejects(mirrorPackages({ ...missingTarget.options, targetWaitMs: 30_000 }), /publish rejected/);
  assert.equal(missingTarget.elapsed(), 30_000);
  assert.equal(writes, 1);
});

test('source-only verification needs no token and never contacts GitHub', async (t) => {
  const src = source(t);
  const h = harness(src);
  assert.equal((await mirrorPackages({ ...h.options, token: undefined, verifySourceOnly: true }))[0].status, 'verified');
  assert.equal(h.published.length, 0);
  assert.ok(h.calls.every(({ url }) => new URL(url).origin === PUBLIC));
});

test('npm subprocess uses a GH-only isolated config and ignores all lifecycle scripts', async (t) => {
  const src = source(t);
  let calls = 0;
  await publishTarball('/tmp/example.tgz', {
    token: TOKEN, directory: src.dir, tag: 'latest',
    env: { PATH: '/bin', HOME: '/original-home', NODE_AUTH_TOKEN: 'npm-secret', NPM_TOKEN: 'npm-secret', NPM_CONFIG_REGISTRY: PUBLIC, NODE_OPTIONS: '--require=evil.js' },
    execImpl: async (command, args, options) => {
      calls++;
      assert.equal(command, 'npm');
      assert.deepEqual(args, ['publish', '/tmp/example.tgz', `--registry=${GITHUB}`, '--tag=latest', '--ignore-scripts', '--provenance=false']);
      assert.equal(options.cwd, src.dir);
      assert.equal(options.env.NODE_AUTH_TOKEN, TOKEN);
      assert.equal(options.env.HOME, '/original-home');
      assert.equal(options.env.NPM_TOKEN, undefined);
      assert.equal(options.env.NODE_OPTIONS, undefined);
      assert.equal(options.env.NPM_CONFIG_REGISTRY, undefined);
      const config = readFileSync(options.env.NPM_CONFIG_USERCONFIG, 'utf8');
      assert.match(config, /\/\/npm\.pkg\.github\.com\/:_authToken=\$\{NODE_AUTH_TOKEN\}/);
      assert.doesNotMatch(config, /npmjs|test-github-secret|npm-secret/);
      assert.equal(readFileSync(options.env.NPM_CONFIG_GLOBALCONFIG, 'utf8'), '');
    },
  });
  assert.equal(calls, 1);
});

test('uses setup-node userconfig unchanged when provided', async (t) => {
  const src = source(t);
  const userconfig = path.join(src.dir, 'setup-node.npmrc');
  const content = '//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}\n@modernrelay:registry=https://npm.pkg.github.com\n';
  writeFileSync(userconfig, content);
  await publishTarball('/tmp/example.tgz', {
    token: TOKEN, directory: src.dir, tag: 'latest', env: { PATH: '/bin', NPM_CONFIG_USERCONFIG: userconfig },
    execImpl: async (_command, _args, options) => {
      assert.equal(options.env.NPM_CONFIG_USERCONFIG, userconfig);
      assert.equal(readFileSync(userconfig, 'utf8'), content);
    },
  });
});

test('uses the authoritative prerelease tag and refuses untagged historical versions', async (t) => {
  const src = source(t, { version: '1.3.0-beta.1', repository: 'https://github.com/ModernRelay/orbit' });
  const h = harness(src, { tags: { latest: '1.2.3', beta: '1.3.0-beta.1' } });
  const publish = h.options.publishImpl;
  h.options.publishImpl = async (tarball, options) => {
    assert.equal(options.tag, 'beta');
    await publish(tarball, options);
  };
  await mirrorPackages(h.options);
  assert.equal(h.published.length, 1);
  const old = harness(src, { tags: { latest: '1.3.0' } });
  await assert.rejects(mirrorPackages(old.options), /no public npm dist-tag points to this version/);
  assert.equal(old.published.length, 0);
});

test('compares target tarball bytes when GH metadata lacks strong integrity, stripping auth on redirects', async (t) => {
  const src = source(t);
  const ghTarball = `${GITHUB}/download/@modernrelay/orbit-core/1.2.3/archive`;
  const h = harness(src, { target: { '1.2.3': { ...src.metadata, dist: { tarball: ghTarball } } } });
  const fetch = h.options.fetchImpl;
  let downloads = 0;
  h.options.fetchImpl = async (url, options) => {
    if (url === ghTarball) {
      assert.deepEqual(options.headers, { authorization: `Bearer ${TOKEN}` });
      assert.equal(options.redirect, 'manual');
      return new Response('', { status: 302, headers: { location: 'https://storage.example.com/signed-archive' } });
    }
    if (url === 'https://storage.example.com/signed-archive') {
      downloads++;
      assert.deepEqual(options.headers, {});
      return new Response(src.bytes);
    }
    return fetch(url, options);
  };
  assert.equal((await mirrorPackages(h.options))[0].status, 'existing');
  assert.equal(downloads, 1);
  assert.equal(h.published.length, 0);
  const validFetch = h.options.fetchImpl;
  h.options.fetchImpl = (url, options) => url === 'https://storage.example.com/signed-archive'
    ? Promise.resolve(new Response('different bytes')) : validFetch(url, options);
  await assert.rejects(mirrorPackages(h.options), /conflicting tarball bytes/);
});
