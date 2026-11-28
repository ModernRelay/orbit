#!/usr/bin/env node
/**
 * Combine the checked-out fixed release group's Changesets changelogs.
 * Usage: node scripts/orbit-release-notes.mjs > release-notes.md
 * No network, build output, or third-party packages are needed.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { readReleasePackages, RELEASE_VERSION } from './orbit-release-packages.mjs';

// Recognize fences so examples containing headings or bullets stay intact.
function nextFence(line, fence) {
  const match = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return fence;
  if (!fence) return match[1];
  return match[1][0] === fence[0] && match[1].length >= fence.length && !match[2].trim()
    ? null
    : fence;
}

function releaseSection(changelog, version, name) {
  const sections = [];
  let current;
  let fence = null;
  for (const line of changelog.replace(/\r\n/g, '\n').split('\n')) {
    const heading = !fence && /^##\s+(\S+)\s*$/.exec(line);
    if (heading && RELEASE_VERSION.test(heading[1])) {
      current = heading[1] === version ? [] : undefined;
      if (current) sections.push(current);
    } else if (current) {
      current.push(line);
    }
    fence = nextFence(line, fence);
  }
  if (sections.length !== 1) {
    throw new Error(`${name}: expected one changelog section for ${version}, found ${sections.length}`);
  }
  return sections[0];
}

function entries(section) {
  const result = [];
  let current = [];
  let fence = null;
  const flush = () => {
    // Normalize whitespace-only blank lines, retaining Markdown hard breaks.
    const text = current.map((line) => line.trim() ? line : '').join('\n').trim();
    if (text) result.push(text);
    current = [];
  };
  for (const line of section) {
    if (!fence && /^### (Major|Minor|Patch) Changes\s*$/.test(line)) {
      flush();
    } else {
      if (!fence && /^- /.test(line)) flush();
      current.push(line);
    }
    fence = nextFence(line, fence);
  }
  flush();
  return result;
}

function humanChange(entry, packageNames) {
  const lines = entry.replace(/^(- )[\da-f]{7,40}:[ \t]+/i, '$1').split('\n');
  const internalBump = (line) => {
    const dependency = /^\s*- (\S+)@(\S+)\s*$/.exec(line);
    return dependency && packageNames.has(dependency[1]) && RELEASE_VERSION.test(dependency[2]);
  };
  if (entry === 'No changes in this release.') return null;
  if (lines.length === 1 && internalBump(lines[0])) return null;
  if (/^- Updated dependencies(?: \[[\da-f, ]+\])?:?$/i.test(lines[0])) {
    // Remove only known internal bumps; external updates and prose survive.
    let fence = null;
    const remaining = lines.slice(1).filter((line) => {
      const keep = fence || !internalBump(line);
      fence = nextFence(line, fence);
      return keep;
    });
    if (remaining.every((line) => !line.trim())) return null;
    return ['- Updated dependencies', ...remaining].join('\n').trimEnd();
  }
  return lines.join('\n');
}

/** Generate Markdown from manifests and changelogs under an Orbit checkout. */
export function generateReleaseNotes(root) {
  const packages = readReleasePackages(root);
  const packageNames = new Set(packages.map((pkg) => pkg.name));
  const version = packages[0].version;
  const changes = new Map();
  for (const pkg of packages) {
    const name = pkg.name;
    const changelog = readFileSync(path.join(pkg.dir, 'CHANGELOG.md'), 'utf8');
    for (const entry of entries(releaseSection(changelog, version, name))) {
      const text = humanChange(entry, packageNames);
      if (!text) continue;
      if (!changes.has(text)) changes.set(text, new Set());
      changes.get(text).add(name);
    }
  }

  // A repeated Changeset can be minor in one package and patch in another.
  // Group by affected packages rather than emitting contradictory bump labels.
  const groups = new Map();
  for (const [text, names] of changes) {
    const heading = names.size === packageNames.size ? 'Across Orbit' : [...names].join(', ');
    if (!groups.has(heading)) groups.set(heading, []);
    groups.get(heading).push(text);
  }
  const output = [`# Orbit ${version}`];
  for (const [heading, notes] of groups) output.push(`## ${heading}`, notes.join('\n\n'));
  if (!groups.size) {
    output.push(`This release aligns the Orbit packages at version **${version}**. No user-facing changes were recorded in the package changelogs.`);
  }
  output.push('## Packages', [...packageNames].map((name) =>
    `- [${name}@${version}](https://www.npmjs.com/package/${name}/v/${version})`,
  ).join('\n'));
  return output.join('\n\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 2) throw new Error('Usage: node scripts/orbit-release-notes.mjs');
    process.stdout.write(generateReleaseNotes());
  } catch (error) {
    console.error(`orbit-release-notes: ${error.message}`);
    process.exitCode = 1;
  }
}
