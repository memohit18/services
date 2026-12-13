#!/usr/bin/env node
/**
 * Decide which pm2 processes a deploy must restart.
 *
 * Reads changed file paths (one per line) on stdin, e.g. from
 *   git diff --name-only <last-deployed> HEAD
 * and prints the targets, space separated: "api", "worker", both, or nothing.
 *
 * How it decides:
 *   - It follows the imports from src/main.ts (API) and src/worker.main.ts
 *     (worker). A changed .ts file restarts every process that imports it,
 *     so shared code (prisma, queue, job-agent, ...) restarts both.
 *   - Dependencies, build config and the db-schema submodule affect both.
 *   - Docs, markdown and CI files restart nothing.
 *   - Any other file restarts both (safe default).
 *
 * Usage: git diff --name-only A B | node scripts/deploy-targets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ENTRIES = {
  api: 'src/main.ts',
  worker: 'src/worker.main.ts',
};

// Changes here can affect any process.
const AFFECTS_ALL = [
  /^package(-lock)?\.json$/,
  /^tsconfig.*\.json$/,
  /^nest-cli\.json$/,
  /^prisma\.config\.ts$/,
  /^db-schema(\/|$)/,
];

// Changes here never need a restart.
const AFFECTS_NONE = [
  /\.md$/i,
  /^docs\//,
  /^\.github\//,
  /^tmp\//,
  /^scripts\//,
  /\.spec\.ts$/,
  /^test\//,
  /^\.gitignore$/,
  /^eslint\.config\.mjs$/,
  /^\.prettierrc/,
];

const IMPORT_RE =
  /(?:import|export)[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g;

function resolveImport(fromFile, spec) {
  let base;
  if (spec.startsWith('.')) base = path.resolve(path.dirname(fromFile), spec);
  else if (spec.startsWith('src/')) base = path.resolve(root, spec); // tsconfig baseUrl "./"
  else return null; // npm package
  for (const candidate of [`${base}.ts`, base, path.join(base, 'index.ts')]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function importClosure(entry) {
  const seen = new Set();
  const stack = [path.resolve(root, entry)];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = fs.readFileSync(file, 'utf8');
    for (const m of source.matchAll(IMPORT_RE)) {
      const resolved = resolveImport(file, m[1] || m[2] || m[3]);
      if (resolved) stack.push(resolved);
    }
  }
  return new Set([...seen].map((f) => path.relative(root, f)));
}

const changed = fs
  .readFileSync(0, 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter(Boolean);

const closures = Object.fromEntries(
  Object.entries(ENTRIES).map(([name, entry]) => [name, importClosure(entry)]),
);
const targets = new Set();
const all = () => Object.keys(ENTRIES).forEach((t) => targets.add(t));

for (const file of changed) {
  if (AFFECTS_NONE.some((re) => re.test(file))) continue;
  if (AFFECTS_ALL.some((re) => re.test(file))) {
    all();
    continue;
  }
  if (file.startsWith('src/')) {
    // A deleted file is no longer in the closure; restart both to be safe.
    if (!fs.existsSync(path.join(root, file))) {
      all();
      continue;
    }
    for (const [name, files] of Object.entries(closures)) {
      if (files.has(file)) targets.add(name);
    }
    continue;
  }
  all(); // unknown file type: safe default
}

process.stdout.write([...targets].join(' '));
