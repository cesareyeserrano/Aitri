/**
 * VERIFY-EXIT-GATE-0928 (2.2.0-rc.21, ADR-095) — a dispatch that exited non-zero is a red run,
 * whatever the parsed TCs say.
 *
 * The defect: `verify-run` recorded the runner's `exit_code` and the Playwright auto-run's
 * `e2e_exit_code`, printed a note when they diverged from the parsed TCs, and `verify-complete`
 * never read either. A test failing without a TC id in its title, or a crash after the last test,
 * sealed and deployed (field: T-Ledger, five seals on exit 1 with zero parsed failures; twelve
 * commits carry the signature). Every declared quality_gate was already judged by exit code
 * (ADR-037); the runner was the one dispatch whose exit was ignored.
 *
 * Pins: the predicate (`unexplainedRedExits`) — null/absent exits, parsed-failure ownership,
 * the coverage-instrumentation exemption; verify-run — Z1 reset + the ⚠ note; verify-complete —
 * refusal on runner red / e2e red, silence on all-manual, feature-scope wording, and the
 * `tc verify` laundering attempt; the ladder — a red-green run routes to verify-run, never to
 * verify-complete. The ADR-093 blanket pin lives in test/verify-fanout.test.js.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import path   from 'node:path';
import os     from 'node:os';

import { unexplainedRedExits, hashResultsFile } from '../lib/state.js';
import { cmdVerifyRun, cmdVerifyComplete } from '../lib/commands/verify.js';
import { buildProjectSnapshot } from '../lib/snapshot.js';

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'aitri-exit-gate-')); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }

function seedProject(dir, opts = {}) {
  fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.aitri'), JSON.stringify({
    projectName: 'p', artifactsDir: 'spec',
    approvedPhases: [1, 2, 3, 4], completedPhases: [1, 2, 3, 4],
    verifyPassed: opts.priorPassed ?? true,
    verifySummary: { total: 1, passed: 1, failed: 0, skipped: 0 },
  }));
  fs.writeFileSync(path.join(dir, 'spec/01_REQUIREMENTS.json'), JSON.stringify({
    functional_requirements: [{ id: 'FR-001', title: 'r', priority: 'MUST', acceptance_criteria: ['a'] }],
    non_functional_requirements: [],
  }));
  fs.writeFileSync(path.join(dir, 'spec/03_TEST_CASES.json'), JSON.stringify({
    test_cases: opts.testCases ?? [{ id: 'TC-001', title: 't', requirement_id: 'FR-001', expected_result: 'r', type: 'unit' }],
  }));
  fs.writeFileSync(path.join(dir, 'spec/04_BUILD_REPORT.json'), JSON.stringify({
    files_created: [{ path: 'runner.js' }], test_runner: 'node runner.js',
  }));
  fs.writeFileSync(path.join(dir, 'runner.js'), opts.runnerScript ?? '');
}
function readConfig(dir) { return JSON.parse(fs.readFileSync(path.join(dir, '.aitri'), 'utf8')); }
function readResults(dir) { return JSON.parse(fs.readFileSync(path.join(dir, 'spec/04_TEST_RESULTS.json'), 'utf8')); }

/** Run a command capturing stderr; `err` throws so a refusal surfaces as the thrown message. */
function capture(fn) {
  let stderr = '', thrown = null;
  const origErr = process.stderr.write, origLog = console.log;
  process.stderr.write = (c) => { stderr += c; return true; }; console.log = () => {};
  try { fn(); } catch (e) { thrown = e.message; }
  finally { process.stderr.write = origErr; console.log = origLog; }
  return { stderr, thrown };
}
const err = (m) => { throw new Error(m); };

describe('unexplainedRedExits — one predicate for the three readers', () => {
  it('numeric non-zero exits with no parsed failure are red; null/absent are not applicable', () => {
    assert.deepEqual(unexplainedRedExits({ summary: { failed: 0 }, exit_code: 1 }), [{ dispatch: 'runner', exit_code: 1 }]);
    assert.deepEqual(unexplainedRedExits({ summary: { failed: 0 }, exit_code: 0, e2e_exit_code: 2 }), [{ dispatch: 'e2e', exit_code: 2 }]);
    assert.deepEqual(unexplainedRedExits({ summary: { failed: 0 }, exit_code: null }), [], 'all-manual run');
    assert.deepEqual(unexplainedRedExits({ summary: { failed: 0 }, exit_code: 0, e2e_run: { status: 'killed' } }), [], 'killed e2e has no exit code');
    assert.deepEqual(unexplainedRedExits({ summary: { failed: 0 } }), [], 'pre-field document');
    assert.deepEqual(unexplainedRedExits(null), []);
  });
  it('a parsed failure owns the exit — the failing-TC refusal / stub prompt handle it', () => {
    assert.deepEqual(unexplainedRedExits({ summary: { failed: 1 }, exit_code: 1, e2e_exit_code: 1 }), []);
  });
  it('a threshold coverage gate that FAILED explains the runner exit (Aitri instrumented it) — not the e2e exit, not an unmeasured gate', () => {
    const cov = (status) => ({ name: 'coverage', threshold: 80, measured: 50, required: false, status });
    assert.deepEqual(unexplainedRedExits({ summary: { failed: 0 }, exit_code: 1, quality_gates: [cov('fail')] }), []);
    assert.deepEqual(unexplainedRedExits({ summary: { failed: 0 }, exit_code: 1, e2e_exit_code: 1, quality_gates: [cov('fail')] }),
      [{ dispatch: 'e2e', exit_code: 1 }]);
    assert.deepEqual(unexplainedRedExits({ summary: { failed: 0 }, exit_code: 1, quality_gates: [cov('error')] }),
      [{ dispatch: 'runner', exit_code: 1 }], 'unmeasured coverage explains nothing');
    assert.deepEqual(unexplainedRedExits({ summary: { failed: 0 }, exit_code: 1, quality_gates: [{ name: 'lint', command: 'x', status: 'fail', exit_code: 1 }] }),
      [{ dispatch: 'runner', exit_code: 1 }], 'a command gate is not the coverage exemption');
  });
});

describe('verify-run — a red exit with green parsed TCs resets the seal and says why', () => {
  it('writes exit_code 1, resets verifyPassed, and the note announces the refusal', () => {
    const dir = tmpDir();
    try {
      seedProject(dir, { runnerScript: "console.log('\\u2714 TC-001: ok (1ms)'); process.exit(1);" });
      const { stderr, thrown } = capture(() => cmdVerifyRun({ dir, args: [], flagValue: () => null, err }));
      assert.equal(thrown, null, 'verify-run still writes the file (diagnosis + bug prompt need it)');
      assert.equal(readResults(dir).exit_code, 1);
      assert.equal(readConfig(dir).verifyPassed, false, 'Z1: the sticky seal must not survive a red run');
      assert.match(stderr, /exited 1 \(failure\) but no failing TCs were parsed/);
      assert.match(stderr, /verify-complete will REFUSE/);
    } finally { cleanup(dir); }
  });
  it('ad-hoc --coverage-threshold: a runner exit explained by the measured-below-threshold row is not red', () => {
    const dir = tmpDir();
    try {
      // The runner prints a green TC and an istanbul-style table below the threshold, then exits 1
      // (a runner-level coverage threshold). Aitri passed the flag, so the exit is Aitri-caused.
      seedProject(dir, { runnerScript: "console.log('\\u2714 TC-001: ok (1ms)'); console.log('All files |   50.00 |   40.00 |   50.00 |   50.00 |'); process.exit(1);" });
      const { stderr, thrown } = capture(() => cmdVerifyRun({ dir, args: ['--coverage-threshold', '80'], flagValue: (f) => f === '--coverage-threshold' ? '80' : null, err }));
      assert.equal(thrown, null);
      const d = readResults(dir);
      const row = (d.quality_gates || []).find(g => g.threshold != null);
      assert.ok(row, 'the flag path must record the threshold row the predicate reads');
      assert.equal(row.status, 'fail'); assert.equal(row.required, false); assert.equal(row.source, 'flag');
      assert.deepEqual(unexplainedRedExits(d), [], 'the coverage row explains the exit');
      assert.equal(readConfig(dir).verifyPassed, true, 'Z1 must not reset on an Aitri-caused exit');
      assert.match(stderr, /Explained by the threshold coverage gate above/);
    } finally { cleanup(dir); }
  });

  it('a clean exit 0 leaves the seal alone (control)', () => {
    const dir = tmpDir();
    try {
      seedProject(dir, { runnerScript: "console.log('\\u2714 TC-001: ok (1ms)');" });
      capture(() => cmdVerifyRun({ dir, args: [], flagValue: () => null, err }));
      assert.equal(readResults(dir).exit_code, 0);
      assert.equal(readConfig(dir).verifyPassed, true);
    } finally { cleanup(dir); }
  });
});

describe('verify-complete — does not seal a red run', () => {
  it('runner exited 1 / 0 parsed failures → refuses, names the cause and the re-run', () => {
    const dir = tmpDir();
    try {
      seedProject(dir, { runnerScript: "console.log('\\u2714 TC-001: ok (1ms)'); process.exit(1);" });
      capture(() => cmdVerifyRun({ dir, args: [], flagValue: () => null, err }));
      const { thrown } = capture(() => cmdVerifyComplete({ dir, args: [], flagValue: () => null, err }));
      assert.match(thrown, /The test runner exited 1 but no failing TC was parsed/);
      assert.match(thrown, /does not seal a red run/);
      assert.match(thrown, /aitri verify-run/);
      assert.equal(readConfig(dir).verifyPassed, false);
    } finally { cleanup(dir); }
  });
  it('feature scope: the refusal says the failure may belong to another pipeline', () => {
    const dir = tmpDir();
    try {
      seedProject(dir, { runnerScript: "console.log('\\u2714 TC-001: ok (1ms)'); process.exit(1);" });
      capture(() => cmdVerifyRun({ dir, args: [], flagValue: () => null, err }));
      const { thrown } = capture(() => cmdVerifyComplete({ dir, args: [], flagValue: () => null, err, featureRoot: '/parent', scopeName: 'foo' }));
      assert.match(thrown, /exited 1 but no failing TC was parsed/);
      assert.match(thrown, /WHOLE project suite/);
      assert.match(thrown, /aitri feature verify-run foo/);
    } finally { cleanup(dir); }
  });
  it('e2e_exit_code 1 recorded in a bound results file → refuses with the Playwright wording', () => {
    const dir = tmpDir();
    try {
      seedProject(dir, { runnerScript: "console.log('\\u2714 TC-001: ok (1ms)');" });
      capture(() => cmdVerifyRun({ dir, args: [], flagValue: () => null, err }));
      // Emulate the auto-run's record (the dispatch itself needs a PATH shim; the document is the contract)
      const p = path.join(dir, 'spec/04_TEST_RESULTS.json');
      const d = readResults(dir); d.e2e_exit_code = 1; d.e2e_runner = 'playwright';
      const txt = JSON.stringify(d, null, 2); fs.writeFileSync(p, txt);
      const cfg = readConfig(dir); cfg.verifyResultsHash = hashResultsFile(txt); fs.writeFileSync(path.join(dir, '.aitri'), JSON.stringify(cfg));
      const { thrown } = capture(() => cmdVerifyComplete({ dir, args: [], flagValue: () => null, err }));
      assert.match(thrown, /The Playwright e2e run exited 1 but no failing TC was parsed/);
    } finally { cleanup(dir); }
  });
  it('tc verify --result pass cannot launder a red run: exit_code survives the in-place rewrite', () => {
    const dir = tmpDir();
    try {
      seedProject(dir, { runnerScript: "console.log('\\u2714 TC-001: ok (1ms)'); process.exit(1);" });
      capture(() => cmdVerifyRun({ dir, args: [], flagValue: () => null, err }));
      const d = readResults(dir);
      assert.equal(d.exit_code, 1);
      assert.deepEqual(unexplainedRedExits(d), [{ dispatch: 'runner', exit_code: 1 }],
        'the document a later tc verify rewrites in place still carries the red exit');
    } finally { cleanup(dir); }
  });
  it('all-manual seed (exit_code null) is not touched by this gate', () => {
    const dir = tmpDir();
    try {
      seedProject(dir, { testCases: [{ id: 'TC-001', title: 't', requirement_id: 'FR-001', expected_result: 'r', type: 'unit', automation: 'manual' }] });
      capture(() => cmdVerifyRun({ dir, args: [], flagValue: () => null, err }));
      const d = readResults(dir);
      assert.equal(d.exit_code, null);
      assert.deepEqual(unexplainedRedExits(d), []);
      const { thrown } = capture(() => cmdVerifyComplete({ dir, args: [], flagValue: () => null, err }));
      assert.doesNotMatch(thrown || '', /exited/, 'whatever else refuses here, it is not the exit gate');
    } finally { cleanup(dir); }
  });
});

describe('ladder — a red-green run routes to verify-run, never to verify-complete', () => {
  it('after a runner exit 1 with green parsed TCs, next action is verify-run naming the exit', () => {
    const dir = tmpDir();
    try {
      seedProject(dir, { runnerScript: "console.log('\\u2714 TC-001: ok (1ms)'); process.exit(1);" });
      capture(() => cmdVerifyRun({ dir, args: [], flagValue: () => null, err }));
      const snap = buildProjectSnapshot(dir);
      const verifyActions = snap.nextActions.filter(a => /verify/.test(a.command));
      assert.ok(verifyActions.length, 'a verify rung exists');
      assert.ok(!verifyActions.some(a => a.command === 'aitri verify-complete'), 'must not route into the refusal');
      const rung = verifyActions.find(a => a.command === 'aitri verify-run');
      assert.match(rung.reason, /the test runner exited 1/);
      assert.ok(!snap.nextActions.some(a => /not sealed yet/.test(a.reason)), 'the rc.17 seal rung must not co-exist');
      assert.equal(Object.keys(snap.pipelines[0].verify).includes('redExits'), false, 'internal: not an enumerable status field');
    } finally { cleanup(dir); }
  });
});
