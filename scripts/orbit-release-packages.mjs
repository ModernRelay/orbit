import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const RELEASE_VERSION = /^\d+\.\d+\.\d+(?:-[\da-z.-]+)?(?:\+[\da-z.-]+)?$/i;
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

export function readReleasePackages(root = ROOT) {
  const { fixed } = readJson(path.join(root, '.changeset/config.json'));
  if (!Array.isArray(fixed) || fixed.length !== 1 || !Array.isArray(fixed[0]) ||
      !fixed[0].length || fixed[0].some((name) => typeof name !== 'string' || !name) ||
      new Set(fixed[0]).size !== fixed[0].length) {
    throw new Error('Expected one nonempty fixed package group with unique names in .changeset/config.json');
  }
  const packageNames = new Set(fixed[0]);
  const packages = new Map();
  for (const dir of readdirSync(path.join(root, 'packages'), { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const packageDir = path.join(root, 'packages', dir.name);
    const manifestFile = path.join(packageDir, 'package.json');
    if (!existsSync(manifestFile)) continue;
    const manifest = readJson(manifestFile);
    if (!packageNames.has(manifest.name)) continue;
    if (packages.has(manifest.name)) throw new Error(`Duplicate package: ${manifest.name}`);
    packages.set(manifest.name, { name: manifest.name, version: manifest.version, dir: packageDir });
  }

  let version;
  for (const name of packageNames) {
    const pkg = packages.get(name);
    if (!pkg) throw new Error(`Missing fixed package: ${name}`);
    if (typeof pkg.version !== 'string' || !RELEASE_VERSION.test(pkg.version)) {
      throw new Error(`${name}: invalid release version ${JSON.stringify(pkg.version)}`);
    }
    version ??= pkg.version;
    if (pkg.version !== version) {
      throw new Error(`${name}: version ${pkg.version} does not match fixed release ${version}`);
    }
  }
  return [...packageNames].map((name) => packages.get(name));
}
