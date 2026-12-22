/**
 * WORKPLAN-1215 A2 — advisory impact facts (2.2.0-rc.31, ADR-098: impact is shown, never decided on).
 * Pins:
 *  (1) `lib/change-impact.js` is read-only — statically imports no writer (state.js, commands),
 *      calls no fs writer, and no `.aitri` field changes when it runs
 *  (2) pure helpers: literals of a diff (removed vs added, moved literals cancel, min length),
 *      verbatim hits against spec texts, `@aitri-trace` FR ids with unknown ones kept apart,
 *      `@aitri-tc` marker ids through the canonical grammar, the test-path heuristic
 *  (3) on a real git fixture the reconcile briefing carries `## Impact (mechanical)` with:
 *      size (+/− lines, new files, test files), the FR the touched trace names with the
 *      coverage ratio (an untraced new file lowers it), the TC the touched marker names → its
 *      FR, the removed literal that 01_REQUIREMENTS still promises, the FR delta since the
 *      phase-4 snapshot, and the "inform, do not decide" line; nothing in the fixture gates
 *  (4) the renderer degrades honestly: an mtime baseline says line counts and literals are
 *      unavailable instead of printing zeros; no snapshot says so
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import path   from 'node:path';
import os     from 'node:os';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { computeChangeImpact, renderChangeImpact, extractLiterals, diffLiterals, literalHitsIn, specProse,
         traceFrIds, markerTcIds, isTestPath, LITERAL_MIN_LENGTH, LITERAL_SCAN_FILE_CAP } from '../lib/change-impact.js';
import { computeFrContentHashes } from '../lib/state.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI  = path.join(ROOT, 'bin', 'aitri.js');
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'aitri-a2ci-')); }
function cleanup(repo) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
function write(dir, rel, content) {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content, 'utf8');
}
function git(dir, ...args) {
  if (path.resolve(dir) === ROOT || ROOT.startsWith(path.resolve(dir) + path.sep)) throw new Error(`fixture git must never run in the Aitri repo: ${dir}`);
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args],
    { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
}
function cli(dir, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  return { out: (r.stdout || '').toString() + (r.stderr || '').toString(), status: r.status };
}

const REQS = {
  functional_requirements: [
    { id: 'FR-001', title: 'Greeting', description: 'The app shows "Welcome back, friend" after login.', priority: 'MUST',
      acceptance_criteria: ['Welcome back, friend is shown'] },
    { id: 'FR-002', title: 'Logout', description: 'The app logs out.', priority: 'MUST' },
  ],
  user_stories: [],
};
const TCS = { test_plan: { strategy: 's' }, test_cases: [
  { id: 'TC-001h', title: 'greeting shown', requirement_id: 'FR-001', type: 'unit', scenario: 'happy_path' },
  { id: 'TC-002h', title: 'logout works',   frs: ['FR-002'],          type: 'unit', scenario: 'happy_path' },
] };
const MANIFEST = { files_created: ['src/greet.js'], test_files: ['test/greet.test.js'], test_runner: 'node --test' };

/** A git repo whose pipeline root is the repo root, baseline at the first commit, then one drifted commit. */
function fixture({ method = 'git', withSnapshot = true, subdir = '' } = {}) {
  const repo = tmpDir();
  git(repo, 'init', '-q');
  const dir = subdir ? path.join(repo, subdir) : repo;
  fs.mkdirSync(dir, { recursive: true });
  const gitr = (...a) => git(repo, ...a);
  write(dir, 'spec/01_REQUIREMENTS.json', JSON.stringify(REQS, null, 2));
  write(dir, 'spec/03_TEST_CASES.json',   JSON.stringify(TCS, null, 2));
  write(dir, 'spec/04_BUILD_REPORT.json', JSON.stringify(MANIFEST, null, 2));
  write(dir, 'src/greet.js',
    `/** @aitri-trace FR-ID: FR-001, US-ID: US-001, AC-ID: AC-001, TC-ID: TC-001h */\n` +
    `export function greet() { return "Welcome back, friend"; }\n`);
  write(dir, 'test/greet.test.js',
    `// @aitri-tc TC-001h\nimport assert from 'node:assert';\nassert.ok(true);\n`);
  gitr('add', '-A');
  gitr('commit', '-q', '-m', 'base');
  const baseSha = gitr('rev-parse', 'HEAD');

  // Drift: the promised literal leaves the code, a new untraced file appears, the test changes.
  write(dir, 'src/greet.js',
    `/** @aitri-trace FR-ID: FR-001, US-ID: US-001, AC-ID: AC-001, TC-ID: TC-001h */\n` +
    `export function greet() { return "Hello again, stranger"; }\n`);
  write(dir, 'src/untraced.js', `export const x = 1;\n`);
  write(dir, 'test/greet.test.js',
    `// @aitri-tc TC-001h\nimport assert from 'node:assert';\nassert.ok(true);\nassert.ok(1);\n`);
  gitr('add', '-A');
  gitr('commit', '-q', '-m', 'drift');

  // The phase-4 snapshot was taken against a requirements file in which FR-001 read differently.
  const prevReqs = JSON.parse(JSON.stringify(REQS));
  prevReqs.functional_requirements[0].description = 'The app greets.';
  const config = {
    aitriVersion: '0.1.70', artifactsDir: 'spec', projectName: 'ci-fixture',
    approvedPhases: [1, 2, 3, 4, 5],
    reconcileState: { baseRef: method === 'git' ? baseSha : new Date(Date.now() - 3600_000).toISOString(), method, status: 'resolved' },
    ...(withSnapshot ? { frSnapshots: { '4': ['FR-001', 'FR-002', 'FR-009'] },
                         frContentSnapshots: { '4': computeFrContentHashes(prevReqs) } } : {}),
  };
  write(dir, '.aitri', JSON.stringify(config, null, 2));
  return { dir, repo, baseSha, config };
}

// ── (1) read-only pin ───────────────────────────────────────────────────────────────

describe('change-impact — read-only module (static pin)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'change-impact.js'), 'utf8');
  it('imports no writer: never state.js, never a command module, never snapshot.js', () => {
    const imports = [...src.matchAll(/^import\s.*?from\s+['"]([^'"]+)['"]/gm)].map(m => m[1]);
    for (const spec of imports) {
      assert.ok(!/state\.js$/.test(spec),      `must not import state.js (writer) — found ${spec}`);
      assert.ok(!/\/commands\//.test(spec),    `must not import a command — found ${spec}`);
      assert.ok(!/snapshot\.js$/.test(spec),   `must not import snapshot.js — found ${spec}`);
    }
    assert.deepEqual(imports.filter(s => s.startsWith('.')).sort(), ['./requirements.js', './tc-id.js']);
    assert.ok(!/\bimport\s*\(/.test(src) && !/createRequire/.test(src), 'no dynamic import / require either');
  });
  it('calls no fs writer and no mutating git verb', () => {
    assert.ok(!/fs\.(write|append|rm|unlink|mkdir|rename|copy)/.test(src), 'no fs writer');
    assert.ok(!/['"](commit|add|checkout|reset|stash|push|merge|rebase|tag|rm)['"]/.test(src), 'no mutating git verb');
  });
  it('leaves `.aitri` byte-identical after computing on a real fixture', () => {
    const { dir, repo, baseSha, config } = fixture();
    try {
      const before = fs.readFileSync(path.join(dir, '.aitri'), 'utf8');
      computeChangeImpact({ dir, config, baseRef: baseSha, method: 'git', files: ['src/greet.js', 'src/untraced.js', 'test/greet.test.js'],
        requirements: REQS, testCases: TCS, manifest: MANIFEST,
        specTexts: { '01_REQUIREMENTS.json': JSON.stringify(REQS) }, computeFrContentHashes, verify: 'fresh' });
      assert.equal(fs.readFileSync(path.join(dir, '.aitri'), 'utf8'), before);
    } finally { cleanup(repo); }
  });
});

// ── (2) pure helpers ────────────────────────────────────────────────────────────────

describe('change-impact — pure helpers', () => {
  it('extractLiterals reads "…", \'…\' and `…`, trimmed, contents only', () => {
    assert.deepEqual(extractLiterals(`a("Welcome back") + 'x y' + \`tpl lit\``), ['Welcome back', 'x y', 'tpl lit']);
    assert.deepEqual(extractLiterals('no literal here'), []);
  });
  it('diffLiterals splits removed vs added, cancels a moved literal, applies the min length', () => {
    const diff = [
      '--- a/f.js', '+++ b/f.js', '@@ -1,2 +1,2 @@',
      '-  return "Welcome back, friend";',
      '+  return "Hello again, stranger";',
      '-  const k = "moved-literal-here";',
      '+  const k = "moved-literal-here";',
      '-  const s = "id";',
      ' context "untouched literal"',
    ].join('\n');
    const r = diffLiterals(diff);
    assert.deepEqual(r.removed, ['Welcome back, friend'], 'moved and short literals are not removed-side');
    assert.deepEqual(r.added,   ['Hello again, stranger']);
    assert.ok(LITERAL_MIN_LENGTH > 2, 'min length excludes "id"');
  });
  it('specProse: JSON string VALUES only — keys and type names never count; markdown is itself', () => {
    const prose = specProse(JSON.stringify({ priority: 'MUST', description: 'Shows "Welcome back, friend"', type: 'string', n: 3 }));
    assert.ok(prose.includes('Welcome back, friend') && prose.includes('MUST'));
    assert.ok(!/priority|description|type/.test(prose), 'keys are not prose');
    assert.ok(prose.includes('string'), 'a value that happens to read like a type name IS prose (it is a value)');
    assert.equal(specProse('# UX\nWelcome back, friend'), '# UX\nWelcome back, friend');
    assert.deepEqual(literalHitsIn({ removed: ['priority', 'description'], added: [] },
      { '01_REQUIREMENTS.json': JSON.stringify(REQS) }), [], 'refactoring obj["priority"] to dot access hits nothing');
  });
  it('diffLiterals: only the file headers between diff --git and the first hunk are skipped — a removed SQL comment, an added ++i line, a removed --- line are body', () => {
    const diff = ['diff --git a/q.sql b/q.sql', 'index 1..2 100644', '--- a/q.sql', '+++ b/q.sql', '@@ -1 +1 @@',
      '-  -- "Welcome back, friend" banner', '+  ++counter; "Hello again, stranger"', '--- "removed yaml marker line"'].join('\n');
    const r = diffLiterals(diff);
    assert.deepEqual(r.removed, ['Welcome back, friend', 'removed yaml marker line'], 'a body line starting with --- is a removed line, not a header');
    assert.deepEqual(r.added,   ['Hello again, stranger']);
  });
  it('extractLiterals unescapes like JSON so a code literal compares with the spec value', () => {
    assert.deepEqual(extractLiterals(String.raw`x("say \"hi\" now")`), ['say "hi" now']);
  });
  it('literalHitsIn names the spec texts that contain the literal verbatim', () => {
    const hits = literalHitsIn({ removed: ['Welcome back, friend'], added: ['Hello again, stranger'] },
      { '01_REQUIREMENTS.json': JSON.stringify(REQS), '03_TEST_CASES.json': JSON.stringify(TCS) });
    assert.deepEqual(hits, [{ literal: 'Welcome back, friend', side: 'removed', where: ['01_REQUIREMENTS.json'] }]);
  });
  it('traceFrIds reads FR ids only from @aitri-trace lines and keeps unknown ids apart', () => {
    const t = traceFrIds(
      `/** @aitri-trace FR-ID: FR-001, FR-ID: FR-AUTH-007, TC-ID: TC-001h */\nconst s = "FR-002 in a string, not a trace";`,
      ['FR-001', 'FR-002']);
    assert.deepEqual(t.ids, ['FR-001']);
    assert.deepEqual(t.unknown, ['FR-AUTH-007']);
    assert.equal(t.traceLines, 1);
  });
  it('markerTcIds canonicalizes through the shared TC grammar', () => {
    assert.deepEqual(markerTcIds(`// @aitri-tc TC_FE_001h\n# @aitri-tc TC-002f\n// @aitri-tc TC-002f`), ['TC-FE-001h', 'TC-002f']);
  });
  it('isTestPath: declared test_files first, then common shapes; a source file is not a test', () => {
    assert.ok(isTestPath('custom/checks.js', ['custom/checks.js']));
    for (const p of ['test/a.test.js', 'tests/x.py', 'src/__tests__/a.js', 'pkg/a_test.go', 'tests/test_x.py', 'spec/a.spec.ts', 'e2e/flow.js'])
      assert.ok(isTestPath(p), p);
    for (const p of ['src/greet.js', 'lib/testing-utils.js', 'contest/index.js']) assert.ok(!isTestPath(p), p);
  });
});

// ── (3) the briefing on a real git fixture ──────────────────────────────────────────

describe('reconcile briefing — ## Impact (mechanical) (rc.31)', () => {
  it('carries every fact, measured from the drifted commit, and gates nothing', () => {
    const { dir, repo } = fixture();
    try {
      const r = cli(dir, 'reconcile');
      assert.equal(r.status, 0, r.out);
      const out = r.out;
      assert.ok(out.includes('## Impact (mechanical)'), 'block present');
      // The block sits ABOVE the diffs — the agent reads the facts before the code.
      assert.ok(out.indexOf('## Impact (mechanical)') < out.indexOf('## Code changes'), 'impact before diffs');
      assert.match(out, /Size:\s+3 file\(s\), \+\d+\/−\d+ lines, 1 new, 1 test file\(s\)/);
      assert.match(out, /FRs traced:\s+FR-001\s+\(1\/2 touched source file\(s\) carry a trace\)/, 'coverage ratio names the untraced file');
      assert.match(out, /TCs touched:\s+TC-001h\s+→ FRs FR-001/);
      assert.match(out, /Literals:\s+1 changed literal\(s\) also appear in the spec text — check whether the spec promises them:/);
      assert.match(out, /− "Welcome back, friend"\s+in 01_REQUIREMENTS\.json/);
      assert.ok(!/\+ "Hello again, stranger"/.test(out), 'the added literal is not in the spec → no hit');
      assert.match(out, /FR delta:\s+− FR-009\s+~ FR-001\s+\(since the phase-4 approval/, 'removed vs the snapshot + modified by content hash; attributed to the snapshot, not the baseline');
      assert.ok(out.includes('These facts are measured, not judged'), 'inform-not-decide line');
      assert.ok(!/❌/.test(out), 'nothing gates');
      const local = JSON.parse(fs.readFileSync(path.join(dir, '.aitri.local'), 'utf8'));
      assert.equal(local.reconcileState.status, 'pending', 'briefing path still enters pending (unchanged, per-machine file)');
    } finally { cleanup(repo); }
  });

  it('pipeline in a repo SUBDIR: facts are measured, not false zeros (adversarial find — re-prefixed pathspecs matched nothing)', () => {
    const { dir, repo } = fixture({ subdir: 'app' });
    try {
      const r = cli(dir, 'reconcile');
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /Size:\s+3 file\(s\), \+\d+\/−\d+ lines, 1 new, 1 test file\(s\)/, 'numstat matched the subdir files');
      assert.ok(!/matched none|not measured/.test(r.out), r.out.match(/Size:.*|Literals:.*/g)?.join(' | '));
      assert.match(r.out, /− "Welcome back, friend"\s+in 01_REQUIREMENTS\.json/);
      assert.match(r.out, /FRs traced:\s+FR-001\s+\(1\/2 touched source file\(s\) carry a trace\)/);
    } finally { cleanup(repo); }
  });

  it('verify freshness is carried only when a verdict exists; omitted otherwise', () => {
    const { dir, repo } = fixture();
    try {
      const out = cli(dir, 'reconcile').out;
      assert.ok(!/Verify:/.test(out), 'no verifyPassed → no verify line (nothing to report)');
    } finally { cleanup(repo); }
  });
});

// ── (4) honest degradation ──────────────────────────────────────────────────────────

describe('renderChangeImpact — degrades honestly', () => {
  it('mtime baseline: line counts and literals read unavailable, not zero', () => {
    const { dir, repo, config } = fixture({ method: 'mtime' });
    try {
      const impact = computeChangeImpact({ dir, config, baseRef: config.reconcileState.baseRef, method: 'mtime',
        files: ['src/greet.js', 'test/greet.test.js'], requirements: REQS, testCases: TCS, manifest: MANIFEST,
        specTexts: { '01_REQUIREMENTS.json': JSON.stringify(REQS) }, computeFrContentHashes, verify: null });
      assert.equal(impact.size.lines, null);
      assert.equal(impact.literalHits, null);
      const text = renderChangeImpact(impact);
      assert.match(text, /Size:\s+2 file\(s\), 1 test file\(s\) \(line counts need a git baseline\)/);
      assert.match(text, /Literals:\s+\(unavailable/);
      assert.ok(!/Verify:/.test(text));
    } finally { cleanup(repo); }
  });
  it('a file list git matches nothing against reads "not measured", never +0/−0 or "none"', () => {
    const { dir, repo, baseSha, config } = fixture();
    try {
      const impact = computeChangeImpact({ dir, config, baseRef: baseSha, method: 'git', files: ['nowhere/x.js'],
        requirements: REQS, specTexts: { '01_REQUIREMENTS.json': JSON.stringify(REQS) }, computeFrContentHashes });
      const text = renderChangeImpact(impact);
      assert.match(text, /Size:\s+1 file\(s\), 0 test file\(s\) — git matched none of them/);
      assert.match(text, /Literals:\s+not measured — git matched none of the 1 file\(s\)/);
      assert.match(text, /FRs traced:\s+none\s+\(no touched source file could be read, 1 unreadable \(not scanned\)\)/, 'unreadable is not "untraced"');
      assert.ok(!/\+0\/−0/.test(text) && !/none of the 0 removed/.test(text));
    } finally { cleanup(repo); }
  });
  it('the literal-scan file cap names itself', () => {
    const { dir, repo, baseSha, config } = fixture();
    try {
      const many = ['src/greet.js', ...Array.from({ length: LITERAL_SCAN_FILE_CAP + 5 }, (_, i) => `src/ghost${i}.js`)];
      const impact = computeChangeImpact({ dir, config, baseRef: baseSha, method: 'git', files: many,
        requirements: REQS, specTexts: { '01_REQUIREMENTS.json': JSON.stringify(REQS) }, computeFrContentHashes });
      assert.match(renderChangeImpact(impact), new RegExp(`\\(first ${LITERAL_SCAN_FILE_CAP} of ${many.length} files scanned\\)`));
    } finally { cleanup(repo); }
  });
  it('malformed artifacts (non-array test_cases / functional_requirements) degrade the fact, never throw', () => {
    const { dir, repo, baseSha, config } = fixture();
    try {
      const impact = computeChangeImpact({ dir, config, baseRef: baseSha, method: 'git', files: ['src/greet.js', 'test/greet.test.js'],
        requirements: { functional_requirements: { not: 'an array' } }, testCases: { test_cases: 'nope' }, manifest: { test_files: 'nope' },
        specTexts: { '03_TEST_CASES.json': '{broken json' }, computeFrContentHashes, verify: null });
      assert.ok(!impact.error, impact.error);
      assert.deepEqual(impact.tcsFromMarkers.unknown, ['TC-001h'], 'marker still read; no plan to map it → unknown');
      assert.equal(impact.frDelta, null);
      assert.ok(renderChangeImpact(impact).includes('FR delta:'));
      const r = cli(dir, 'reconcile');
      assert.equal(r.status, 0, 'reconcile itself still produces a briefing with a healthy spec');
    } finally { cleanup(repo); }
  });
  it('no phase-4 snapshot → FR delta says so; no requirements → traces report no known ids', () => {
    const { dir, repo, baseSha, config } = fixture({ withSnapshot: false });
    try {
      const impact = computeChangeImpact({ dir, config, baseRef: baseSha, method: 'git', files: ['src/greet.js'],
        requirements: REQS, testCases: null, manifest: null, specTexts: {}, computeFrContentHashes, verify: 'stale' });
      assert.equal(impact.frDelta, null);
      const text = renderChangeImpact(impact);
      assert.match(text, /FR delta:\s+\(no phase-4 requirements snapshot/);
      assert.match(text, /Verify:\s+STALE/);
      assert.match(text, /Literals:\s+\(unavailable/, 'no spec texts → literal scan has nothing to hit');
      const blind = computeChangeImpact({ dir, config, baseRef: baseSha, method: 'git', files: ['src/greet.js'],
        requirements: null, specTexts: {}, computeFrContentHashes, verify: null });
      assert.deepEqual(blind.frsFromTraces.ids, []);
      assert.deepEqual(blind.frsFromTraces.unknown, ['FR-001'], 'without requirements every trace id is unknown, never silently dropped');
    } finally { cleanup(repo); }
  });
});
