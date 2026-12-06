// Project Digital Twin: a small, evidence-backed profile of the project, built from
// manifests and lockfiles with a bounded directory walk. No source files are read,
// and secret-bearing files are skipped by name.
import fs from 'node:fs';
import path from 'node:path';
import { readJson } from './util.mjs';
import { currentBranch, defaultBranch, isRepo } from './git.mjs';

const LANG = { ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', py: 'Python', go: 'Go', rs: 'Rust',
  rb: 'Ruby', java: 'Java', kt: 'Kotlin', cs: 'C#', php: 'PHP', swift: 'Swift', c: 'C', cpp: 'C++', vue: 'Vue', svelte: 'Svelte', scala: 'Scala', ex: 'Elixir',
  md: 'Docs', mdx: 'Docs', rst: 'Docs', adoc: 'Docs', txt: 'Docs' };

export function buildTwin(root) {
  const t = { languages: [], packageManager: null, frameworks: [], testCommand: null, testFramework: null, topDirs: [], git: null, evidence: [] };
  const counts = {};
  let seen = 0;
  const walk = (dir, depth) => {
    let ents = [];
    try { ents = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (seen++ > 4000) return;
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'dist' || e.name === 'build' || e.name === 'vendor' || e.name === 'target') continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if (depth === 0) t.topDirs.push(e.name); if (depth < 3) walk(rel, depth + 1); }
      else { const ext = e.name.split('.').pop(); if (LANG[ext]) counts[LANG[ext]] = (counts[LANG[ext]] || 0) + 1; }
    }
  };
  walk('', 0);
  // Docs never count as a language; when they outnumber code, the repo is a documentation /
  // knowledge base and the code in it is scripts (a few .py files do not make "a Python project").
  const docs = counts.Docs || 0;
  delete counts.Docs;
  const code = Object.values(counts).reduce((a, b) => a + b, 0);
  t.docsDominant = docs > 2 * code && docs >= 10;
  t.languages = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([l]) => l);
  t.topDirs = t.topDirs.slice(0, 15);
  const has = (f) => fs.existsSync(path.join(root, f));
  for (const [f, pm] of [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lockb', 'bun'], ['bun.lock', 'bun'], ['package-lock.json', 'npm'], ['poetry.lock', 'poetry'], ['uv.lock', 'uv'], ['Pipfile.lock', 'pipenv'], ['Cargo.lock', 'cargo'], ['go.sum', 'go']]) {
    if (has(f)) { t.packageManager = t.packageManager || pm; t.evidence.push(f); }
  }
  const pkg = readJson(path.join(root, 'package.json'), null);
  if (pkg) {
    t.evidence.push('package.json');
    if (typeof pkg.packageManager === 'string') t.packageManager = pkg.packageManager.split('@')[0];
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    for (const f of ['react', 'next', 'vue', 'nuxt', 'svelte', '@angular/core', 'express', 'fastify', 'nestjs', '@nestjs/core', 'prisma', 'typeorm', 'django', 'tailwindcss']) if (deps[f]) t.frameworks.push(f);
    for (const f of ['vitest', 'jest', 'mocha', 'ava', '@playwright/test', 'cypress']) if (deps[f]) { t.testFramework = t.testFramework || f; }
    if (pkg.scripts?.test) t.testCommand = `${t.packageManager && t.packageManager !== 'npm' ? t.packageManager : 'npm'} test`;
  }
  if (has('pyproject.toml') || has('requirements.txt')) { t.evidence.push(has('pyproject.toml') ? 'pyproject.toml' : 'requirements.txt'); if (has('pytest.ini') || has('conftest.py')) t.testFramework = t.testFramework || 'pytest'; }
  if (has('go.mod')) { t.evidence.push('go.mod'); t.testCommand = t.testCommand || 'go test ./...'; }
  if (has('Cargo.toml')) { t.evidence.push('Cargo.toml'); t.testCommand = t.testCommand || 'cargo test'; }
  if (has('docker-compose.yml') || has('compose.yaml') || has('docker-compose.yaml')) t.frameworks.push('docker-compose');
  if (isRepo(root)) t.git = { branch: currentBranch(root), integration: defaultBranch(root) };
  return t;
}

export function twinLine(t) {
  const parts = [];
  if (t.docsDominant) parts.push(`mostly documentation (Markdown)${t.languages.length ? `, scripts in ${t.languages.join('/')}` : ''}`);
  else if (t.languages.length) parts.push(t.languages.join('/'));
  if (t.packageManager) parts.push(`package manager: ${t.packageManager}`);
  if (t.frameworks.length) parts.push(t.frameworks.join(', '));
  if (t.testFramework || t.testCommand) parts.push(`tests: ${[t.testFramework, t.testCommand].filter(Boolean).join(' / ')}`);
  if (t.git?.branch) parts.push(`branch ${t.git.branch}${t.git.integration ? ` (integration: ${t.git.integration})` : ''}`);
  return parts.join(' · ');
}
