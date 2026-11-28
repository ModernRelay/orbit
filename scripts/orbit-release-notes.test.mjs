import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { generateReleaseNotes } from './orbit-release-notes.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SCRIPT = path.join(ROOT, 'scripts/orbit-release-notes.mjs');
const FIXED = JSON.parse(readFileSync(path.join(ROOT, '.changeset/config.json'), 'utf8')).fixed[0];

function fixture(t, packages, fixed = packages.map((pkg) => pkg.name)) {
  const root = mkdtempSync(path.join(tmpdir(), 'orbit-release-notes-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.changeset'));
  mkdirSync(path.join(root, 'packages'));
  writeFileSync(path.join(root, '.changeset/config.json'), JSON.stringify({ fixed: [fixed] }));
  packages.forEach(({ name, version = '1.2.3', changelog = '## 1.2.3\n\n- A change.' }, i) => {
    const dir = path.join(root, 'packages', `package-${i}`);
    mkdirSync(dir);
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version }));
    writeFileSync(path.join(dir, 'CHANGELOG.md'), changelog);
  });
  return root;
}

// Exercise real Changesets output, including older releases without hashes.
function historicalFixture(t, version) {
  return fixture(t, FIXED.map((name) => ({
    name,
    version,
    changelog: readFileSync(path.join(ROOT, 'packages', name.replace('@modernrelay/orbit-', ''), 'CHANGELOG.md'), 'utf8'),
  })));
}

test('0.20.1 keeps the OmniGraph change and links every package, including version-only bumps', (t) => {
  const notes = generateReleaseNotes(historicalFixture(t, '0.20.1'));
  assert.match(notes, /^# Orbit 0\.20\.1\n/);
  assert.match(notes, /## @modernrelay\/orbit-omnigraph\n/);
  assert.match(notes, /Upgrade the OmniGraph SDK to 0\.17\.1/);
  assert.doesNotMatch(notes, /779b19a|No changes in this release|Updated dependencies|^- @modernrelay\//m);
  for (const name of FIXED) {
    assert.ok(notes.includes(`[${name}@0.20.1](https://www.npmjs.com/package/${name}/v/0.20.1)`));
  }
  assert.doesNotMatch(notes, /Add bounded, cancellable graph preparation/);
});

test('0.20.0 dedupes a complete shared change across minor and patch sections', (t) => {
  const notes = generateReleaseNotes(historicalFixture(t, '0.20.0'));
  assert.equal(notes.match(/Add bounded, cancellable graph preparation/g)?.length, 1);
  assert.match(notes, /artifact format\.\n\n  Expose live overview subscriptions/);
  assert.match(notes, /\n\n  Add a guided CSV import flow/);
  assert.doesNotMatch(notes, /11c4b4e|Updated dependencies|### (Minor|Patch) Changes/);
});

test('historical multiline nested lists and unprefixed human changes survive', (t) => {
  const notes = generateReleaseNotes(historicalFixture(t, '0.16.0'));
  assert.equal(notes.match(/Fit zoom clamp: small graphs no longer balloon\./g)?.length, 1);
  assert.match(notes, /  - \*\*Settle camera\*\* — new `fitViewOnSettle` option/);
  assert.match(notes, /    timers, no extra rAF\) and a final fit at first quiescence/);
  assert.doesNotMatch(notes, /212b31f|893a1d2|Updated dependencies/);
  const firstPublic = generateReleaseNotes(historicalFixture(t, '0.14.0'));
  assert.equal(firstPublic.match(/First public release\./g)?.length, 1);
  assert.match(firstPublic, /\[github\.com\/ModernRelay\/orbit\]\(https:\/\/github\.com\/ModernRelay\/orbit\)/);
});

test('strips only fixed-package bump noise, retaining external updates and human prose', (t) => {
  const root = fixture(t, [{ name: '@test/core', changelog: `## 1.2.3

### Patch Changes

- abc1234: Updated dependencies to support newer browsers.
- Updated dependencies [abc1234]
  - @test/core@1.2.3
  - some-external-package@4.5.6
- @test/core@1.2.3
- @test/core@1.2.3 now supports an additional option.
- Updated dependencies
  - @test/core@1.2.3
` }]);
  const notes = generateReleaseNotes(root);
  assert.match(notes, /- Updated dependencies to support newer browsers\./);
  assert.match(notes, /- Updated dependencies\n  - some-external-package@4\.5\.6/);
  assert.match(notes, /- @test\/core@1\.2\.3 now supports an additional option\./);
  assert.doesNotMatch(notes, /abc1234|^\s*- @test\/core@1\.2\.3$/m);
});

test('preserves fenced Markdown, hard breaks and headings without treating examples as releases', (t) => {
  const changelog = ['## 1.2.3', '', '### Minor Changes', '', '- abc1234: Example.  ', '  Next line.', '',
    '  ```md', '## 1.2.3', '### Patch Changes', '- keep this example', '  ```', '', '## 1.2.2', '', '- Old change.'].join('\r\n');
  const notes = generateReleaseNotes(fixture(t, [{ name: '@test/core', changelog }]));
  assert.match(notes, /- Example\.  \n  Next line\./);
  assert.match(notes, /  ```md\n## 1\.2\.3\n### Patch Changes\n- keep this example\n  ```/);
  assert.doesNotMatch(notes, /Old change|abc1234/);
  const example = '## 1.2.3\n\n- Updated dependencies\n\n  Example:\n\n  ```md\n  - @test/core@1.2.3\n  ```';
  const exampleNotes = generateReleaseNotes(fixture(t, [{ name: '@test/core', changelog: example }]));
  assert.match(exampleNotes, /  ```md\n  - @test\/core@1\.2\.3\n  ```/);
});

test('version-only releases have useful fallback text and all fixed package links', (t) => {
  const root = fixture(t, [
    { name: '@test/core', changelog: '## 1.2.3\n\nNo changes in this release.' },
    { name: '@test/react', changelog: '## 1.2.3\n\n### Patch Changes\n\n- @test/core@1.2.3' },
  ]);
  const notes = generateReleaseNotes(root);
  assert.match(notes, /aligns the Orbit packages at version \*\*1\.2\.3\*\*/);
  assert.match(notes, /No user-facing changes were recorded/);
  assert.equal(notes.match(/https:\/\/www\.npmjs\.com\/package\//g)?.length, 2);
  assert.doesNotMatch(notes, /### Patch Changes|^- @test\/core/m);
});

test('rejects missing fixed packages and mismatched release versions', (t) => {
  assert.throws(() => generateReleaseNotes(fixture(t, [{ name: '@test/core' }], ['@test/core', '@test/react'])), /Missing fixed package: @test\/react/);
  assert.throws(() => generateReleaseNotes(fixture(t, [{ name: '@test/core' }, { name: '@test/react', version: '1.2.4' }])), /version 1\.2\.4 does not match fixed release 1\.2\.3/);
  assert.throws(() => generateReleaseNotes(fixture(t, [{ name: '@test/core', version: 'latest' }])), /invalid release version/);
});

test('rejects absent or ambiguous matching changelog sections', (t) => {
  for (const changelog of ['## 1.2.2\n\n- Old change.', '## 1.2.3\n\n- One.\n\n## 1.2.3\n\n- Two.']) {
    assert.throws(() => generateReleaseNotes(fixture(t, [{ name: '@test/core', changelog }])), /expected one changelog section for 1\.2\.3, found [02]/);
  }
});

test('rejects ambiguous fixed groups', (t) => {
  for (const fixed of [[], ['@test/core', '@test/core']]) {
    assert.throws(() => generateReleaseNotes(fixture(t, [{ name: '@test/core' }], fixed)), /one nonempty fixed package group with unique names/);
  }
});

test('CLI emits only current-checkout Markdown, independently of the working directory', (t) => {
  const cwd = fixture(t, [{ name: '@test/unrelated' }]);
  const child = spawnSync(process.execPath, [SCRIPT], { cwd, encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stderr, '');
  assert.equal(child.stdout, generateReleaseNotes(ROOT));
  assert.equal(execFileSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(new URL('./orbit-release-notes.mjs', import.meta.url).href)})`], { encoding: 'utf8' }), '');
});
