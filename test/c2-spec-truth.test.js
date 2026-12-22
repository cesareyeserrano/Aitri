/**
 * WORKPLAN-1215 C2 — spec still true (2.2.0-rc.33, ADR-100). Skeptic record: docs/Aitri_Design_Notes/_TRACK-C2-1215.md §7.
 * Pins:
 *  (1) `successCriteriaItems` / `markdownSection`: anchored heading, numbered / lettered / bulleted items, emphasis
 *      stripped, truncation, absent section → []
 *  (2) `approve 4` prints every technical_debt entry's substitution + reason (lab 1's narrowing was decided there and
 *      only the count reached the screen); `approve discovery` prints the seed's criteria beside the discovery's;
 *      `approve 1` lists the criteria (discovery, else seed) with the coverage_map size — no matching, no "no entry" line
 *  (3) a removed literal hit names the TEST file(s) it left; a cross-file move is not a hit (whole-diff cancellation)
 *  (4) templates: reconcile Step 1 rule, auditCoverage "client's words win" + success-criteria-first step, requirements
 *      "every success criterion is a need"; nothing in the change adds a gate (no new `process.exit`/`err(` paths)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import path   from 'node:path';
import os     from 'node:os';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { successCriteriaItems, successCriteria, markdownSection } from '../lib/requirements.js';
import { summarizeManifest, successCriteriaLines } from '../lib/commands/approve.js';
import { computeChangeImpact, renderChangeImpact } from '../lib/change-impact.js';
import { saveConfig, computeFrContentHashes } from '../lib/state.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI  = path.join(ROOT, 'bin', 'aitri.js');
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'aitri-c2-')); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
function cli(dir, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  return { out: (r.stdout || '').toString() + (r.stderr || '').toString(), status: r.status };
}
function write(dir, rel, content) {
  const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content, 'utf8');
}
function git(dir, ...args) {
  if (path.resolve(dir) === ROOT || ROOT.startsWith(path.resolve(dir) + path.sep)) throw new Error(`fixture git must never run in the Aitri repo: ${dir}`);
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args],
    { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
}

const DISCOVERY = `# Discovery

## Problem
The user cannot see the population dynamics. This is a real problem for the lab operator who needs to observe.

## Users
- Lab operators
- Students

## Success Criteria
Observable and falsifiable. v1 succeeds if:
1. **Visible oscillations** with the default parameters within the first run.
2. The chart renders in under *one second* on the reference laptop.
- Export works for a 10k-tick run.

## Out of Scope
- Mobile layout

`;
const SEED = `# IDEA

## Problem
Populations should be observable.

## Success Criteria
1. The populations show visible oscillations with the default parameters.
2. Export to CSV.
`;
const reqs = () => JSON.stringify({
  project_name: 'p', user_stories: [{ id: 'US-001', requirement_id: 'FR-001', acceptance_criteria: ['a'] }],
  functional_requirements: [{ id: 'FR-001', priority: 'MUST', title: 'Oscillations', description: 'Shows "visible oscillations"', type: 'functional', acceptance_criteria: ['ok'] }],
  non_functional_requirements: [],
  coverage_map: [{ need: 'visible oscillations', disposition: 'FR-001' }, { need: 'export', disposition: 'out_of_scope' }],
});
function seed(dir, cfg, files = {}) {
  fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
  for (const [f, c] of Object.entries(files)) write(dir, path.join('spec', f), c);
  saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.33', artifactsDir: 'spec', ...cfg });
}

// ── (1) parser ─────────────────────────────────────────────────────────────────────

describe('successCriteriaItems / markdownSection (rc.33)', () => {
  it('anchored heading: `## Success Criteria` only, items numbered / lettered / bulleted, emphasis stripped, intro prose ignored', () => {
    assert.deepEqual(successCriteriaItems(DISCOVERY), [
      'Visible oscillations with the default parameters within the first run.',
      'The chart renders in under one second on the reference laptop.',
      'Export works for a 10k-tick run.',
    ]);
    assert.deepEqual(successCriteriaItems('## Success Criteria Overview\n1. x\n'), ['x'], 'word boundary: "Success Criteria Overview" is a different heading but still starts with the words — anchored \\b keeps it');
    assert.deepEqual(successCriteriaItems('## Problematic Success\n1. x\n## Other\n'), [], 'a different heading does not satisfy');
    assert.deepEqual(successCriteriaItems(''), []);
    assert.equal(markdownSection('## A\nbody\n## B\nother', 'A'), 'body\n');
    assert.equal(markdownSection('## A\nbody', 'Z'), null);
  });
  it('truncates long items and caps the list; `total` counts every item', () => {
    const long = '## Success Criteria\n' + Array.from({ length: 20 }, (_, i) => `${i + 1}. ${'w'.repeat(200)}`).join('\n');
    const sc = successCriteria(long);
    assert.equal(sc.items.length, 12);
    assert.equal(sc.total, 20, 'the header must be able to say 20, not 12');
    assert.ok(sc.items[0].endsWith('…') && sc.items[0].length <= 110);
  });
  it('a wrapped item is joined, not cut at the wrap (a field criterion read inverted)', () => {
    const md = '## Success Criteria\n2. Given a logged-in user, when localStorage is inspected, then no\n   key named token exists.\n3. Next.\n';
    assert.deepEqual(successCriteriaItems(md), ['Given a logged-in user, when localStorage is inspected, then no key named token exists.', 'Next.']);
  });
  it('nested sub-bullets join their parent; checkboxes stripped; a fenced heading is not the section', () => {
    const md = '## Success Criteria\n- [ ] Latency target:\n    - p95 ≤ 5 s\n    - p99 ≤ 9 s\n- [x] Idle memory ≤ 15 MB\n';
    assert.deepEqual(successCriteriaItems(md), ['Latency target: p95 ≤ 5 s p99 ≤ 9 s', 'Idle memory ≤ 15 MB']);
    assert.deepEqual(successCriteriaItems('# Doc\n```md\n## Success Criteria\n1. quoted example\n```\n'), [], 'fenced example ignored');
  });
  it('markdownSection: a heading ending in a non-word character still matches; ### stays inside', () => {
    assert.equal(markdownSection('## Q?\nbody\n', 'Q?'), 'body\n');
    assert.equal(markdownSection('## A\nx\n### sub\ny\n## B\n', 'A'), 'x\n### sub\ny\n');
  });
});

// ── (2) the three approve screens ─────────────────────────────────────────────────

describe('approve summaries say the sentences that decided lab 1 (rc.33)', () => {
  it('summarizeManifest prints each technical_debt entry — fr_id, substitution, reason — after the count line', () => {
    const lines = summarizeManifest(JSON.stringify({ files_created: ['a'], files_modified: [], test_files: [],
      technical_debt: [
        { fr_id: 'FR-014', substitution: 'single rise-and-fall cycle with seed petri', reason: 'sustained multi-cycle oscillation was not a requirement', effort_to_fix: 'medium' },
        { fr_id: 'NFR-001', substitution: 'x'.repeat(200) },
      ] }));
    assert.ok(lines.some(l => /Technical debt: 2 substitutions \(FR-014, NFR-001\)/.test(l)), 'count line kept');
    assert.ok(lines.some(l => /FR-014 — single rise-and-fall cycle with seed petri  \(sustained multi-cycle oscillation was not a requirement\)/.test(l)), lines.join('\n'));
    const nfr = lines.find(l => l.includes('NFR-001 — '));
    assert.ok(nfr && nfr.includes('…') && !nfr.includes('('), 'long substitution truncated; no reason → no parenthesis');
    assert.deepEqual(summarizeManifest(JSON.stringify({ technical_debt: [] })).filter(l => l.includes('—')), [], 'no entries → no entry lines');
  });
  it('approve 4 (CLI) shows the debt sentences at the gate', () => {
    const dir = tmpDir();
    try {
      const manifest = JSON.stringify({ files_created: ['src/a.js'], files_modified: [], test_files: ['test/a.test.js'], test_runner: 'node --test',
        technical_debt: [{ fr_id: 'FR-001', substitution: 'one cycle only', reason: 'multi-cycle was not a requirement' }] });
      seed(dir, { currentPhase: 4, approvedPhases: [1, 2, 3], completedPhases: [1, 2, 3, 4] },
        { '01_REQUIREMENTS.json': reqs(), '04_BUILD_REPORT.json': manifest });
      const r = cli(dir, 'approve', '4');
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /FR-001 — one cycle only  \(multi-cycle was not a requirement\)/);
    } finally { cleanup(dir); }
  });
  it('approve discovery: the seed\'s criteria beside the discovery\'s, client\'s words first', () => {
    const dir = tmpDir();
    try {
      seed(dir, { currentPhase: 'discovery', completedPhases: ['discovery'] }, { '00_DISCOVERY.md': DISCOVERY });
      write(dir, 'IDEA.md', SEED);
      const lines = successCriteriaLines('discovery', dir, { artifactsDir: 'spec' }, null, path.join(dir, 'spec', '00_DISCOVERY.md'));
      assert.match(lines[0], /seed brief \(2\) vs discovery \(3\); the client's words win over a restatement/);
      assert.ok(lines.includes('    1. The populations show visible oscillations with the default parameters.'));
      assert.ok(lines.includes('    1. Visible oscillations with the default parameters within the first run.'));
      const r = cli(dir, 'approve', 'discovery');
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /Success criteria — seed brief \(2\) vs discovery \(3\)/);
    } finally { cleanup(dir); }
  });
  it('approve 1: criteria (discovery, else the seed) + coverage_map size — no matching, no "no entry" line', () => {
    const dir = tmpDir();
    try {
      seed(dir, { currentPhase: 1, approvedPhases: ['discovery'], completedPhases: ['discovery', 1] },
        { '00_DISCOVERY.md': DISCOVERY, '01_REQUIREMENTS.json': reqs() });
      const r = cli(dir, 'approve', '1');
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /Success criteria \(discovery, 3\) — check each one has a disposition in coverage_map \(2 entries, 1 out_of_scope\):/);
      assert.ok(!/no entry|criteria with no/.test(r.out), 'nothing is matched by heuristic');
      // seed fallback when there is no discovery
      const dir2 = tmpDir();
      try {
        seed(dir2, { currentPhase: 1, completedPhases: [1] }, { '01_REQUIREMENTS.json': reqs() });
        write(dir2, 'IDEA.md', SEED);
        const r2 = cli(dir2, 'approve', '1');
        assert.equal(r2.status, 0, r2.out);
        assert.match(r2.out, /Success criteria \(seed brief, 2\)/);
      } finally { cleanup(dir2); }
    } finally { cleanup(dir); }
  });
  it('approve 1 RE-approval: the seed is archived, the criteria are read from original_brief', () => {
    const dir = tmpDir();
    try {
      const r1 = JSON.parse(reqs()); r1.original_brief = SEED;
      seed(dir, { currentPhase: 1, completedPhases: [1] }, { '01_REQUIREMENTS.json': JSON.stringify(r1) });
      const lines = successCriteriaLines(1, dir, { artifactsDir: 'spec' }, null, path.join(dir, 'spec', '01_REQUIREMENTS.json'));
      assert.match(lines[0], /Success criteria \(seed brief, as absorbed into original_brief, 2\)/);
    } finally { cleanup(dir); }
  });
  it('more criteria than the cap → the header says the total and a "… N more" line follows', () => {
    const dir = tmpDir();
    try {
      const many = '# D\n## Success Criteria\n' + Array.from({ length: 15 }, (_, i) => `${i + 1}. criterion ${i + 1}`).join('\n') + '\n';
      seed(dir, { currentPhase: 1, completedPhases: [1] }, { '00_DISCOVERY.md': many, '01_REQUIREMENTS.json': reqs() });
      const lines = successCriteriaLines(1, dir, { artifactsDir: 'spec' }, null, path.join(dir, 'spec', '01_REQUIREMENTS.json'));
      assert.match(lines[0], /\(discovery, 15\)/);
      assert.equal(lines[lines.length - 1], '    … 3 more — review with --show');
    } finally { cleanup(dir); }
  });
  it('summarizeManifest: a null / non-object debt entry is dropped (the count line used to throw); a reason-only entry prints its reason', () => {
    const lines = summarizeManifest(JSON.stringify({ technical_debt: [null, 'x', { fr_id: 'SEC-GATE', reason: 'covered by CodeQL in CI' }, { fr_id: 'FR-2', substitution: { o: 1 }, reason: 42 }] }));
    assert.ok(lines.some(l => /Technical debt: 2 substitutions \(SEC-GATE, FR-2\)/.test(l)), lines.join('\n'));
    assert.ok(lines.includes('    SEC-GATE — covered by CodeQL in CI'));
    assert.ok(lines.includes('    FR-2 — (no substitution text)'), 'non-string fields never print [object Object]');
  });
  it('no criteria anywhere → no lines (the block never prints empty)', () => {
    const dir = tmpDir();
    try {
      seed(dir, { currentPhase: 1, completedPhases: [1] }, { '01_REQUIREMENTS.json': reqs() });
      assert.deepEqual(successCriteriaLines(1, dir, { artifactsDir: 'spec' }, null, path.join(dir, 'spec', '01_REQUIREMENTS.json')), []);
    } finally { cleanup(dir); }
  });
});

// ── (3) literal hits name the test file(s) they left ──────────────────────────────

describe('impact facts: a removed literal hit names the test file(s) it left (rc.33)', () => {
  it('a spec literal removed from a test → "left test file(s)"; removed from source only → no attribution; cross-file move → no hit', () => {
    const dir = tmpDir();
    try {
      git(dir, 'init', '-q');
      write(dir, 'spec/01_REQUIREMENTS.json', reqs());
      write(dir, 'spec/03_TEST_CASES.json', JSON.stringify({ test_plan: {}, test_cases: [{ id: 'TC-001h', requirement_id: 'FR-001', then: 'Extinction of the predators in tick 400' }] }));
      write(dir, 'spec/04_BUILD_REPORT.json', JSON.stringify({ test_files: ['test/sim.test.js'] }));
      write(dir, 'src/sim.js',        `export const title = "visible oscillations";\nexport const moved = "a literal that moves across files";\n`);
      write(dir, 'test/sim.test.js',  `// @aitri-tc TC-001h\nassert.equal(msg, "Extinction of the predators in tick 400");\n`);
      git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'base');
      const base = git(dir, 'rev-parse', 'HEAD');
      write(dir, 'src/sim.js',        `export const title = "oscillations, sometimes";\n`);
      write(dir, 'src/other.js',      `export const moved = "a literal that moves across files";\n`);
      write(dir, 'test/sim.test.js',  `// @aitri-tc TC-001h\nassert.equal(msg, "Extinction of the predators in tick 237");\n`);
      git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'drift');
      const config = { artifactsDir: 'spec' };
      const impact = computeChangeImpact({ dir, config, baseRef: base, method: 'git', files: ['src/sim.js', 'src/other.js', 'test/sim.test.js'],
        requirements: JSON.parse(reqs()), testCases: null, manifest: { test_files: ['test/sim.test.js'] },
        specTexts: { '01_REQUIREMENTS.json': reqs(), '03_TEST_CASES.json': fs.readFileSync(path.join(dir, 'spec/03_TEST_CASES.json'), 'utf8') },
        computeFrContentHashes });
      const hits = impact.literalHits.hits;
      const testHit = hits.find(h => h.literal === 'Extinction of the predators in tick 400');
      assert.ok(testHit, JSON.stringify(hits));
      assert.deepEqual(testHit.leftTests, ['test/sim.test.js']);
      const srcHit = hits.find(h => h.literal === 'visible oscillations');
      assert.ok(srcHit && srcHit.side === 'removed');
      assert.deepEqual(srcHit.leftTests, [], 'left a source file, not a test');
      assert.ok(!hits.some(h => h.literal === 'a literal that moves across files'), 'a cross-file move is cancelled whole-diff');
      const text = renderChangeImpact(impact);
      assert.match(text, /− "Extinction of the predators in tick 400"  in 03_TEST_CASES\.json  — left test file\(s\): test\/sim\.test\.js/);
      assert.match(text, /− "visible oscillations"  in 01_REQUIREMENTS\.json\n/, 'no attribution suffix for a source-only removal');
      const many = renderChangeImpact({ ...impact, literalHits: { ...impact.literalHits,
        hits: [{ literal: 'L', side: 'removed', where: ['03_TEST_CASES.json'], leftTests: ['t/a.test.js', 't/b.test.js', 't/c.test.js', 't/d.test.js', 't/e.test.js'] }] } });
      assert.match(many, /left test file\(s\): t\/a\.test\.js, t\/b\.test\.js, t\/c\.test\.js … 2 more/);
    } finally { cleanup(dir); }
  });
});

// ── (4) text pins + no-gate pin ──────────────────────────────────────────────────

describe('text pins (rc.33) and no new gate', () => {
  const T = (f) => fs.readFileSync(path.join(ROOT, 'templates', 'phases', f), 'utf8');
  it('reconcile Step 1: a − hit that left a test file cannot be refactor unless the spec was amended first', () => {
    assert.match(T('reconcile.md'), /left a test file\*.*cannot be classified `refactor` unless the spec was amended first/s);
  });
  it('auditCoverage: the client\'s words win; success criteria first; steps renumbered without gaps; cross-references follow', () => {
    const t = T('auditCoverage.md');
    assert.match(t, /\*\*the client's words win\*\*/);
    assert.match(t, /2\. \*\*Success criteria first\.\*\*/);
    const nums = [...t.matchAll(/^(\d+)\. /gm)].map(m => Number(m[1]));
    assert.deepEqual(nums, nums.map((_, i) => i + 1), nums.join(','));
    const rederive = nums[[...t.matchAll(/^(\d+)\. (.*)$/gm)].findIndex(m => /Re-derive the needs YOURSELF/.test(m[2]))];
    const diff     = nums[[...t.matchAll(/^(\d+)\. (.*)$/gm)].findIndex(m => /Diff your list against the agent-declared coverage map/.test(m[2]))];
    const refs = [...t.matchAll(/step[- ](\d+)/g)].map(m => Number(m[1]));
    assert.ok(refs.length >= 4, 'the cross-references exist');
    for (const r of refs) assert.ok(r === rederive || r === diff, `step reference ${r} points at the re-derivation (${rederive}) or the diff (${diff})`);
  });
  it('requirements.md: every success criterion is a need in coverage_map', () => {
    assert.match(T('requirements.md'), /\*\*Every success criterion is a `need`\.\*\*/);
  });
  it('no new blocking path: the C2 helpers never call process.exit or err()', () => {
    const src = fs.readFileSync(path.join(ROOT, 'lib', 'commands', 'approve.js'), 'utf8');
    const fn = src.slice(src.indexOf('export function successCriteriaLines'), src.indexOf('function printApprovalSummary'));
    assert.ok(!/process\.exit|\berr\(/.test(fn), 'advisory only');
    const req = fs.readFileSync(path.join(ROOT, 'lib', 'requirements.js'), 'utf8');
    assert.ok(!/process\.exit/.test(req.slice(req.indexOf('export function markdownSection'))));
  });
});
