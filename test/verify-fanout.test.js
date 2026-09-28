/**
 * Tests for VERIFY-FANOUT-0915 (ADR-093, 2.2.0-rc.18) — one root verify-run covers every
 * sealed feature whose automated tests it executed.
 *
 * A commit touching shared behavioral code stales every sealed feature, and the ladder then
 * asks for one `feature verify-run` per feature — each re-executing the suite the root run
 * just ran (field: 121 post-seal re-runs, ~16 h, zero regressions the root run would not
 * have seen). The root run already parsed every sibling's TC ids and threw them away.
 *
 * Two halves are pinned here:
 *   1. the RECORD — what a root run writes about its siblings (`pipelines_observed`), and
 *      above all what it refuses to record: a non-pass is never evidence, a partial run
 *      says nothing, matching is exact, and a feature run makes no claim about siblings;
 *   2. the DERIVATION — `buildProjectSnapshot` drops a sealed feature's re-verify rung only
 *      when every condition holds, and otherwise says which one failed.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs   from 'node:fs';
import os   from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { saveConfig, hashResultsFile, hashArtifact } from '../lib/state.js';
import { buildProjectSnapshot } from '../lib/snapshot.js';
import { cmdVerifyRun } from '../lib/commands/verify.js';
import { cmdStatus } from '../lib/commands/status.js';
import { cmdResume } from '../lib/commands/resume.js';

function tmpDir() { return fs.mkdtempSync(fs.realpathSync(path.join(os.tmpdir())) + path.sep + 'aitri-fanout-'); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
function write(dir, rel, content) {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

const makeTC = (id, automation) => ({
  id, requirement_id: 'FR-001', title: `Test ${id}`, type: 'unit',
  scenario: 'happy_path', user_story_id: 'US-001', ac_id: 'AC-001', priority: 'high',
  preconditions: [], steps: ['step'], expected_result: 'ok', test_data: {},
  ...(automation ? { automation } : {}),
});
const plan = (tcs) => JSON.stringify({
  test_plan: { strategy: 'unit', coverage_goal: '80%', test_types: ['unit'] },
  test_cases: tcs,
});
const requirements = JSON.stringify({
  functional_requirements: [{ id: 'FR-001', title: 'r', priority: 'MUST' }],
});

/** A pipeline that `verify-run` will accept: phases 1-4 approved + the four artifacts. */
function seedPipeline(dir, { name, tcs, runner = null }) {
  fs.mkdirSync(dir, { recursive: true });   // saveConfig locks in-place; the dir must exist
  saveConfig(dir, {
    projectName: name, artifactsDir: 'spec',
    approvedPhases: [1, 2, 3, 4], completedPhases: [1, 2, 3, 4],
  });
  write(dir, 'spec/01_REQUIREMENTS.json', requirements);
  write(dir, 'spec/03_TEST_CASES.json', plan(tcs));
  write(dir, 'spec/02_SYSTEM_DESIGN.md', '# d\n');
  write(dir, 'spec/04_BUILD_REPORT.json', JSON.stringify({
    files_created: ['x.js'], technical_debt: [],
    ...(runner ? { test_runner: runner, test_files: ['runner.cjs'] } : {}),
  }));
}

/** Drive the real verify-run, swallowing its output. Returns the parsed results file. */
function runVerify(dir, { featureRoot = null, scopeName = null } = {}) {
  let errMsg = null;
  const origLog = console.log, origErr = process.stderr.write;
  console.log = () => {};
  process.stderr.write = () => true;
  try {
    cmdVerifyRun({ dir, args: [], flagValue: () => null, featureRoot, scopeName,
      err: (m) => { errMsg = m; throw new Error(m); } });
  } catch (e) {
    if (errMsg === null) { console.log = origLog; process.stderr.write = origErr; throw e; }
  } finally {
    console.log = origLog; process.stderr.write = origErr;
  }
  assert.equal(errMsg, null, `verify-run must complete — got: ${errMsg}`);
  return JSON.parse(fs.readFileSync(path.join(dir, 'spec', '04_TEST_RESULTS.json'), 'utf8'));
}

// ── 1. The record ────────────────────────────────────────────────────────────

describe('pipelines_observed — what a ROOT verify-run records about its siblings', () => {
  /** root + features, each with its own plan; the root runner prints `lines`. */
  function seedProject(root, { rootTCs, features, lines }) {
    seedPipeline(root, { name: 'p', tcs: rootTCs, runner: 'node runner.cjs' });
    write(root, 'runner.cjs', lines.map(l => `console.log(${JSON.stringify(l)});`).join('\n') + '\n');
    for (const [name, tcs] of Object.entries(features)) {
      seedPipeline(path.join(root, 'features', name), { name, tcs });
    }
  }

  it('records planned/seen for a sibling whose every automated test passed', () => {
    const root = tmpDir();
    try {
      seedProject(root, {
        rootTCs:  [makeTC('TC-001h')],
        features: { f1: [makeTC('TC-F1-001h'), makeTC('TC-F1-002h')] },
        lines: ['✔ TC-001h root', '✔ TC-F1-001h one', '✔ TC-F1-002h two'],
      });
      const results = runVerify(root);
      assert.deepEqual(results.pipelines_observed.f1,
        { planned: 2, seen: 2, missing: 0, failed: 0, collisions: 0 });
    } finally { cleanup(root); }
  });

  it('an id the run never printed is missing, and is named', () => {
    const root = tmpDir();
    try {
      seedProject(root, {
        rootTCs:  [makeTC('TC-001h')],
        features: { f1: [makeTC('TC-F1-001h'), makeTC('TC-F1-002h')] },
        lines: ['✔ TC-001h root', '✔ TC-F1-001h one'],
      });
      const obs = runVerify(root).pipelines_observed.f1;
      assert.equal(obs.seen, 1);
      assert.equal(obs.missing, 1);
      assert.deepEqual(obs.missing_ids, ['TC-F1-002h']);
    } finally { cleanup(root); }
  });

  it('a FAILING sibling test is recorded and named — today it is only a stderr note', () => {
    const root = tmpDir();
    try {
      seedProject(root, {
        rootTCs:  [makeTC('TC-001h')],
        features: { f1: [makeTC('TC-F1-001h')] },
        lines: ['✔ TC-001h root', '✖ TC-F1-001h one'],
      });
      const obs = runVerify(root).pipelines_observed.f1;
      assert.equal(obs.failed, 1);
      assert.equal(obs.seen, 0);
      assert.deepEqual(obs.failed_ids, ['TC-F1-001h']);
    } finally { cleanup(root); }
  });

  it('a test turned into a TODO/skip does NOT count as seen — only a pass is evidence', () => {
    const root = tmpDir();
    try {
      seedProject(root, {
        rootTCs:  [makeTC('TC-001h')],
        features: { f1: [makeTC('TC-F1-001h')] },
        // Parsed as `skip` (verify-parsers.js) — presence in the map is not a pass.
        lines: ['✔ TC-001h root', '✔ TC-F1-001h one # TODO'],
      });
      const obs = runVerify(root).pipelines_observed.f1;
      assert.equal(obs.seen, 0, 'a skipped test must never read as observed');
      assert.equal(obs.missing, 1);
    } finally { cleanup(root); }
  });

  it('matching is exact — a case-only difference is missing, never credited', () => {
    const root = tmpDir();
    try {
      seedProject(root, {
        rootTCs:  [makeTC('TC-001h')],
        features: { f1: [makeTC('TC-F1-001h')] },
        lines: ['✔ TC-001h root', '✔ TC-F1-001H one'],
      });
      const obs = runVerify(root).pipelines_observed.f1;
      assert.equal(obs.seen, 0);
      assert.equal(obs.missing, 1);
    } finally { cleanup(root); }
  });

  it('manual TCs are not planned work for a runner; an id the sibling verified manually is excluded too', () => {
    const root = tmpDir();
    try {
      seedProject(root, {
        rootTCs:  [makeTC('TC-001h')],
        features: { f1: [makeTC('TC-F1-001h'), makeTC('TC-F1-009m', 'manual'), makeTC('TC-F1-010h')] },
        lines: ['✔ TC-001h root', '✔ TC-F1-001h one'],
      });
      // f1's own record accepts TC-F1-010h as manually verified — no runner can print it.
      write(root, 'features/f1/spec/04_TEST_RESULTS.json', JSON.stringify({
        results: [{ tc_id: 'TC-F1-010h', status: 'pass', verified_manually: true }],
      }));
      const obs = runVerify(root).pipelines_observed.f1;
      assert.equal(obs.planned, 1, 'only TC-F1-001h is runner-observable');
      assert.equal(obs.seen, 1);
      assert.equal(obs.missing, 0);
    } finally { cleanup(root); }
  });

  it('an id another pipeline also plans is counted as a collision (ADR-092)', () => {
    const root = tmpDir();
    try {
      seedProject(root, {
        rootTCs:  [makeTC('TC-001h')],
        features: { f1: [makeTC('TC-001h')] },
        lines: ['✔ TC-001h root'],
      });
      const obs = runVerify(root).pipelines_observed.f1;
      assert.equal(obs.collisions, 1);
    } finally { cleanup(root); }
  });

  it('a FEATURE run records nothing about its siblings', () => {
    const root = tmpDir();
    try {
      seedProject(root, {
        rootTCs:  [makeTC('TC-001h')],
        features: { f1: [makeTC('TC-F1-001h')] },
        lines: ['✔ TC-001h root'],
      });
      const fd = path.join(root, 'features', 'f1');
      write(fd, 'spec/04_BUILD_REPORT.json', JSON.stringify({
        files_created: ['x.js'], technical_debt: [],
        test_runner: 'node ../../runner.cjs', test_files: ['runner.cjs'],
      }));
      write(root, 'runner.cjs', `console.log('✔ TC-F1-001h one');\n`);
      const results = runVerify(fd, { featureRoot: root, scopeName: 'f1' });
      assert.equal(results.pipelines_observed, undefined);
    } finally { cleanup(root); }
  });

  it('a project with no sibling pipeline records nothing', () => {
    const root = tmpDir();
    try {
      seedProject(root, { rootTCs: [makeTC('TC-001h')], features: {}, lines: ['✔ TC-001h root'] });
      assert.equal(runVerify(root).pipelines_observed, undefined);
    } finally { cleanup(root); }
  });
});

// ── 2. The derivation ────────────────────────────────────────────────────────

describe('a sealed feature covered by the root run loses its re-verify rung', () => {
  const git = (dir, args) => execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'ignore', 'ignore'] });
  const head = (dir) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir }).toString().trim();

  /**
   * Root sealed and fresh at HEAD, feature f1 sealed at an older commit and therefore
   * stale, with `observed` as the root run's record of it.
   * @returns {{root: string, featureDir: string, rootRef: string}}
   */
  function seedSealedProject(observed, { layoutRoot = '', extraCommit = null, stampPlan = true } = {}) {
    const root = tmpDir();
    git(root, ['init', '-q']);
    git(root, ['config', 'user.email', 'a@b.c']);
    git(root, ['config', 'user.name', 'Test']);
    git(root, ['config', 'commit.gpgsign', 'false']);

    const featRel = layoutRoot ? `${layoutRoot}/features/f1` : 'features/f1';
    const featureDir = path.join(root, ...featRel.split('/'));

    write(root, 'src/app.js', 'export const v = 1;\n');
    const sealed = (name) => ({
      projectName: name, artifactsDir: 'spec',
      approvedPhases: [1, 2, 3, 4, 5], completedPhases: [1, 2, 3, 4, 5],
      verifyPassed: true, verifySummary: { total: 1, passed: 1, failed: 0, skipped: 0 },
      verifyRanAt: '2026-09-01T00:00:00.000Z',
      ...(layoutRoot ? { layoutRoot } : {}),
    });
    // Feature artifacts + its own bound results file.
    write(featureDir, 'spec/01_REQUIREMENTS.json', requirements);
    const featPlan = plan([makeTC('TC-F1-001h')]);
    write(featureDir, 'spec/03_TEST_CASES.json', featPlan);
    write(featureDir, 'spec/02_SYSTEM_DESIGN.md', '# d\n');
    write(featureDir, 'spec/04_BUILD_REPORT.json', JSON.stringify({ files_created: ['x'], technical_debt: [] }));
    write(featureDir, 'FEATURE_IDEA.md', '# f1\n');
    const featResults = JSON.stringify({ results: [{ tc_id: 'TC-F1-001h', status: 'pass' }], summary: { total: 1, passed: 1, failed: 0, skipped: 0 } });
    write(featureDir, 'spec/04_TEST_RESULTS.json', featResults);

    git(root, ['add', '-A']);
    git(root, ['commit', '-q', '--no-verify', '-m', 'sealed tree']);
    const featRef = head(root);

    // A shared-code commit: the feature goes stale, and so would every sibling.
    write(root, 'src/app.js', 'export const v = 2;\n');
    git(root, ['add', '-A']);
    git(root, ['commit', '-q', '--no-verify', '-m', 'shared code moved']);
    const rootRef = head(root);

    // Optionally a commit AFTER the ref the root run certified, touching only a path the
    // ROOT frame classifies as Aitri state (everything under layoutRoot/) and the FEATURE
    // frame classifies as its own code. Root stays fresh; the feature's code has moved.
    if (extraCommit) {
      write(root, extraCommit, 'export const x = 1;\n');
      git(root, ['add', '-A']);
      git(root, ['commit', '-q', '--no-verify', '-m', 'feature-internal code moved']);
    }

    // Root's results, carrying the observation, bound by its hash.
    const rootResults = JSON.stringify({
      results: [{ tc_id: 'TC-001h', status: 'pass' }],
      summary: { total: 1, passed: 1, failed: 0, skipped: 0 },
      ...(observed ? { pipelines_observed: observed } : {}),
    });
    write(root, 'spec/01_REQUIREMENTS.json', requirements);
    const rootPlan = plan([makeTC('TC-001h')]);
    write(root, 'spec/03_TEST_CASES.json', rootPlan);
    write(root, 'spec/02_SYSTEM_DESIGN.md', '# d\n');
    write(root, 'spec/04_BUILD_REPORT.json', JSON.stringify({ files_created: ['x'], technical_debt: [] }));
    write(root, 'spec/04_TEST_RESULTS.json', rootResults);

    // The plan must be STAMPED, or `hasDrift` is fail-open and coverage would rest on a
    // drift check that cannot fire (`planHashed`). `approve` stamps exactly this way.
    saveConfig(featureDir, {
      ...sealed('f1'), verifyRanRef: featRef, verifyResultsHash: hashResultsFile(featResults),
      ...(stampPlan ? { artifactHashes: { '3': hashArtifact(featPlan) } } : {}),
    });
    saveConfig(root, {
      ...sealed('p'), verifyRanRef: rootRef, verifyResultsHash: hashResultsFile(rootResults),
      artifactHashes: { '3': hashArtifact(rootPlan) },
    });
    return { root, featureDir, rootRef };
  }

  const clean = { planned: 1, seen: 1, missing: 0, failed: 0, collisions: 0 };
  const featureRung = (snap) => snap.nextActions.find(a => a.command === 'aitri feature verify-run f1');

  it('covered: no rung, and the feature carries the root ref it is covered by', () => {
    const { root } = seedSealedProject({ f1: clean });
    try {
      const snap = buildProjectSnapshot(root);
      const f1 = snap.pipelines.find(p => p.scopeName === 'f1');
      assert.equal(f1.verify.refState, 'stale', 'precondition: the feature IS stale');
      assert.ok(f1.verify.coverage, 'expected coverage');
      assert.equal(f1.verify.coverage.by, 'root');
      assert.equal(f1.verify.coverage.ref, snap.pipelines[0].verify.ranRef);
      assert.equal(featureRung(snap), undefined, 'the re-verify rung is dropped');
    } finally { cleanup(root); }
  });

  it('a failing test of that feature in the root run keeps the rung and NAMES the failure', () => {
    const { root } = seedSealedProject({
      f1: { planned: 1, seen: 0, missing: 0, failed: 1, collisions: 0, failed_ids: ['TC-F1-001h'] },
    });
    try {
      const snap = buildProjectSnapshot(root);
      const rung = featureRung(snap);
      assert.ok(rung, 'a failure must keep the rung');
      assert.match(rung.reason, /1 of its test\(s\) FAILED in the root's run at HEAD: TC-F1-001h/);
    } finally { cleanup(root); }
  });

  it('a test of that feature that did not pass in the root run keeps the rung and names the ids', () => {
    const { root } = seedSealedProject({
      f1: { planned: 1, seen: 0, missing: 1, failed: 0, collisions: 0, missing_ids: ['TC-F1-001h'] },
    });
    try {
      const rung = featureRung(buildProjectSnapshot(root));
      assert.match(rung.reason, /1 of its test\(s\) did not pass in the root's run at HEAD: TC-F1-001h/);
    } finally { cleanup(root); }
  });

  it('a colliding TC id makes the root results unattributable — rung stays (ADR-092)', () => {
    const { root } = seedSealedProject({ f1: { ...clean, collisions: 1 } });
    try {
      const rung = featureRung(buildProjectSnapshot(root));
      assert.match(rung.reason, /also planned by another pipeline/);
    } finally { cleanup(root); }
  });

  it('no observation for that feature → rung stays with the generic staleness reason', () => {
    const { root } = seedSealedProject({ other: clean });
    try {
      const snap = buildProjectSnapshot(root);
      assert.equal(snap.pipelines.find(p => p.scopeName === 'f1').verify.coverage, undefined);
      assert.match(featureRung(snap).reason, /verify passed on an earlier code state/);
    } finally { cleanup(root); }
  });

  it('a root results file edited after its run covers nothing (the record must be bound)', () => {
    // The edit is the one that MATTERS: a recorded failure rewritten to say "all clear".
    const { root } = seedSealedProject({
      f1: { planned: 1, seen: 0, missing: 0, failed: 1, collisions: 0, failed_ids: ['TC-F1-001h'] },
    });
    try {
      const p = path.join(root, 'spec', '04_TEST_RESULTS.json');
      const d = JSON.parse(fs.readFileSync(p, 'utf8'));
      d.pipelines_observed.f1 = clean;          // "no failures here" — and the stamp says otherwise
      fs.writeFileSync(p, JSON.stringify(d, null, 2));
      const snap = buildProjectSnapshot(root);
      assert.equal(snap.pipelines[0].verify.resultsBinding, 'mismatch');
      assert.equal(snap.pipelines.find(p2 => p2.scopeName === 'f1').verify.coverage, undefined);
      assert.ok(featureRung(snap), 'the rung must survive a tampered record');
    } finally { cleanup(root); }
  });

  it('VERIFY-EXIT-GATE-0928: a root run whose runner exited non-zero with no parsed failure covers nothing', () => {
    const { root } = seedSealedProject(null);
    try {
      const rootResults = JSON.stringify({
        results: [{ tc_id: 'TC-001h', status: 'pass' }],
        summary: { total: 1, passed: 1, failed: 0, skipped: 0 },
        exit_code: 1,                              // red exit, every parsed TC green
        pipelines_observed: { f1: clean },
      });
      fs.writeFileSync(path.join(root, 'spec', '04_TEST_RESULTS.json'), rootResults);
      const cfgPath = path.join(root, '.aitri');
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      cfg.verifyResultsHash = hashResultsFile(rootResults);
      fs.writeFileSync(cfgPath, JSON.stringify(cfg));
      const snap = buildProjectSnapshot(root);
      const f1 = snap.pipelines.find(p2 => p2.scopeName === 'f1');
      assert.equal(f1.verify.coverage, undefined, 'a red root run cannot stand in for the feature');
      assert.equal(f1.verify.uncovered?.reason, 'root_run_red');
      assert.ok(featureRung(snap), 'the re-verify rung must survive');
    } finally { cleanup(root); }
  });

  it('a root run with a failing REQUIRED gate covers nothing', () => {
    const { root } = seedSealedProject(null);
    try {
      const rootResults = JSON.stringify({
        results: [{ tc_id: 'TC-001h', status: 'pass' }],
        summary: { total: 1, passed: 1, failed: 0, skipped: 0 },
        pipelines_observed: { f1: clean },
        quality_gates: [{ name: 'lint', command: 'x', required: true, status: 'fail', exit_code: 1 }],
      });
      fs.writeFileSync(path.join(root, 'spec', '04_TEST_RESULTS.json'), rootResults);
      const cfgPath = path.join(root, '.aitri');
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      cfg.verifyResultsHash = hashResultsFile(rootResults);
      fs.writeFileSync(cfgPath, JSON.stringify(cfg));
      const snap = buildProjectSnapshot(root);
      assert.equal(snap.pipelines.find(p => p.scopeName === 'f1').verify.coverage, undefined);
      assert.ok(featureRung(snap));
    } finally { cleanup(root); }
  });

  it('a root verdict that is itself stale covers nothing, and the feature keeps today’s wording', () => {
    const { root } = seedSealedProject({ f1: clean });
    try {
      write(root, 'src/later.js', 'export const y = 1;\n');
      git(root, ['add', '-A']);
      git(root, ['commit', '-q', '--no-verify', '-m', 'after the root run']);
      const snap = buildProjectSnapshot(root);
      assert.equal(snap.pipelines[0].verify.refState, 'stale');
      assert.equal(snap.pipelines.find(p => p.scopeName === 'f1').verify.coverage, undefined);
      assert.match(featureRung(snap).reason, /verify passed on an earlier code state/);
    } finally { cleanup(root); }
  });

  it('contained layout: code inside the feature dir moved after the root run → not covered', () => {
    // The ROOT frame calls everything under layoutRoot/ Aitri state, so root stays fresh
    // while the feature's own frame calls this file code. Coverage must not claim a run
    // that predates it.
    const { root } = seedSealedProject({ f1: clean },
      { layoutRoot: 'aitri', extraCommit: 'aitri/features/f1/src/inner.js' });
    try {
      const snap = buildProjectSnapshot(root);
      assert.equal(snap.pipelines[0].verify.refState, 'fresh', 'precondition: root reads fresh');
      const f1 = snap.pipelines.find(p => p.scopeName === 'f1');
      assert.equal(f1.verify.coverage, undefined, 'the feature’s own code moved — no coverage');
      assert.match(featureRung(snap).reason, /code inside this feature changed after the root run/);
    } finally { cleanup(root); }
  });

  it('status and resume show the coverage instead of a bare (stale), and the rung is gone', () => {
    const { root } = seedSealedProject({ f1: clean });
    try {
      const lines = [];
      const origLog = console.log;
      console.log = (...a) => lines.push(a.join(' '));
      try { cmdStatus({ dir: root, VERSION: '2.2.0-rc.18', args: [] }); } finally { console.log = origLog; }
      const statusText = lines.join('\n');
      assert.match(statusText, /f1\s+phases 5\/5 verify ✅.*\(covered by root @[0-9a-f]{7}\)/);

      let out = '';
      const origWrite = process.stdout.write.bind(process.stdout);
      process.stdout.write = (c) => { out += c; return true; };
      try { cmdResume({ dir: root }); } finally { process.stdout.write = origWrite; }
      const line = out.split('\n').find(l => l.includes('**f1**'));
      assert.match(line, /\(covered by root @[0-9a-f]{7}\)/);
      assert.ok(!line.includes('(stale)'), 'a covered feature must not also read (stale)');
      assert.ok(!line.includes('feature verify-run f1'), 'no rung on the line');
    } finally { cleanup(root); }
  });

  // ── The record is machine-written, but it lives in a hand-editable file ───────
  // Guarding on truthiness alone was fail-OPEN (`undefined > 0` is false, so absent
  // counters satisfied every check) and could THROW inside buildProjectSnapshot — which
  // every command builds, so a malformed value there is a dead CLI, not a wrong answer.
  describe('a malformed observation says nothing — it never covers, and never throws', () => {
    const cases = {
      'counters absent':            { planned: 1 },
      'counter is a string':        { planned: 1, seen: 1, missing: '0', failed: '0', collisions: '0' },
      'counter is a boolean':       { planned: true, seen: true, missing: 0, failed: 0, collisions: 0 },
      'counter is negative':        { planned: -1, seen: 0, missing: 0, failed: 0, collisions: 0 },
      'counter is a float':         { planned: 1.5, seen: 1, missing: 0, failed: 0, collisions: 0 },
      'failed_ids is a string':     { ...clean, failed: 1, seen: 0, failed_ids: 'TC-F1-001h' },
      'missing_ids is a string':    { ...clean, missing: 1, seen: 0, missing_ids: 'TC-F1-001h' },
      'entry is an array':          [],
      'entry is a string':          'covered',
      'entry is null':              null,
    };
    for (const [label, entry] of Object.entries(cases)) {
      it(`${label} → no coverage, rung kept, no throw`, () => {
        const { root } = seedSealedProject({ f1: entry });
        try {
          const snap = buildProjectSnapshot(root);   // must not throw
          const f1 = snap.pipelines.find(p => p.scopeName === 'f1');
          assert.equal(f1.verify.coverage, undefined, `${label} must not cover`);
          assert.ok(featureRung(snap), `${label} must keep the rung`);
        } finally { cleanup(root); }
      });
    }

    it('a prototype-polluting key does not reach the feature', () => {
      const { root } = seedSealedProject({ __proto__: clean });
      try {
        const snap = buildProjectSnapshot(root);
        assert.equal(snap.pipelines.find(p => p.scopeName === 'f1').verify.coverage, undefined);
      } finally { cleanup(root); }
    });
  });

  it('an unstamped test plan covers nothing — drift cannot be detected without a hash', () => {
    const { root } = seedSealedProject({ f1: clean }, { stampPlan: false });
    try {
      const snap = buildProjectSnapshot(root);
      const f1 = snap.pipelines.find(p => p.scopeName === 'f1');
      assert.equal(f1.verify.coverage, undefined);
      assert.equal(f1.verify.uncovered.reason, 'plan_unstamped');
      assert.ok(featureRung(snap));
    } finally { cleanup(root); }
  });

  it('a plan edited after the root run reads as drift and covers nothing', () => {
    const { root, featureDir } = seedSealedProject({ f1: clean });
    try {
      write(featureDir, 'spec/03_TEST_CASES.json',
        plan([makeTC('TC-F1-001h'), makeTC('TC-F1-999h')]));   // a TC the root run never saw
      const snap = buildProjectSnapshot(root);
      const f1 = snap.pipelines.find(p => p.scopeName === 'f1');
      assert.equal(f1.verify.coverage, undefined);
      assert.equal(f1.verify.uncovered.reason, 'plan_drift');
    } finally { cleanup(root); }
  });

  it('status --json carries no coverage state — the contract shape is unchanged', () => {
    const { root } = seedSealedProject({ f1: clean });
    try {
      let out = '';
      const orig = process.stdout.write.bind(process.stdout);
      process.stdout.write = (c) => { out += c; return true; };
      try { cmdStatus({ dir: root, VERSION: '2.2.0-rc.18', args: ['--json'] }); } finally { process.stdout.write = orig; }
      const json = JSON.parse(out);
      assert.ok(Array.isArray(json.features), 'features[] present');
      assert.ok(!/coverage|uncovered|ranRef|observed/.test(JSON.stringify(json.features)),
        'no coverage state may leak into the features contract');
      assert.equal(json.tests.rootObserved, undefined, 'the observation stays internal');
    } finally { cleanup(root); }
  });

  it('an in-flight feature (not sealed) is untouched by coverage', () => {
    const { root, featureDir } = seedSealedProject({ f1: clean });
    try {
      const cfgPath = path.join(featureDir, '.aitri');
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      cfg.approvedPhases = [1, 2, 3];          // still in flight
      cfg.verifyPassed = false;
      fs.writeFileSync(cfgPath, JSON.stringify(cfg));
      const snap = buildProjectSnapshot(root);
      const f1 = snap.pipelines.find(p => p.scopeName === 'f1');
      assert.equal(f1.verify.coverage, undefined);
      assert.equal(featureRung(snap), undefined, 'an in-flight feature has phase work, not a stale rung');
    } finally { cleanup(root); }
  });
});
