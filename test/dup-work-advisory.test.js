/**
 * DUP-WORK-ADVISORY-0904 (2.2.0-rc.22) — verify-run can see it ran the same work twice.
 *
 * Field (T-Ledger, 22 pipelines): ~480 s per verify-run of which the e2e suite ran twice (the
 * Playwright auto-run + an `e2e` gate over the same suite) and the unit suite ran again for a
 * command-mode coverage gate — 77 % of every run, invisible in a pass/fail summary. The only
 * detector was a nudge that grepped the literal "playwright" and missed `{name:"e2e",
 * command:"./e2e.sh"}`.
 *
 * Pins: (1) `hasPlaywrightGate` recognises a gate NAMED e2e (name token only — a lint command
 * over src/e2e/** is not an e2e gate); (2) `runQualityGates` hands the caller the TC ids each
 * gate's FULL output carried, without persisting them; (3) end to end: a gate whose output
 * repeats the auto-run's ids → advisory naming both durations and the share; a gate repeating
 * the runner's ids → the runner-duplicate advisory; a silent gate → no line; the nudge fires
 * for `{name:"e2e"}` + playwright config. Never blocks, never changes what is credited.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import path   from 'node:path';
import os     from 'node:os';

import { cmdVerifyRun, runQualityGates, hasPlaywrightGate } from '../lib/commands/verify.js';

const isWin = process.platform === 'win32';
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'aitri-dupwork-')); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }

describe('hasPlaywrightGate — an e2e gate by NAME counts (DUP-WORK-ADVISORY-0904)', () => {
  it('matches {name:"e2e"} whatever the command, and still matches playwright anywhere', () => {
    assert.equal(hasPlaywrightGate([{ name: 'e2e', command: '../e2e.sh' }]), true);
    assert.equal(hasPlaywrightGate([{ name: 'E2E', command: 'npm run test:e2e' }]), true);
    assert.equal(hasPlaywrightGate([{ name: 'smoke', command: 'npx playwright test --project smoke' }]), true);
  });
  it('does not match e2e as a path segment in a lint command (name only)', () => {
    assert.equal(hasPlaywrightGate([{ name: 'lint', command: 'eslint src/e2e/**' }]), false);
  });
});

describe('runQualityGates — optional TC-id sink (nothing persisted)', { skip: isWin }, () => {
  it('fills the sink with the ids a gate printed, and the artifact row is unchanged', () => {
    const dir = tmpDir();
    try {
      fs.writeFileSync(path.join(dir, 'gate.sh'), "#!/bin/sh\necho '✓ 1 [chromium] › e2e/x.spec.ts:3:1 › TC-001e flow'\necho '✔ TC-002h unit-ish'\n");
      fs.chmodSync(path.join(dir, 'gate.sh'), 0o755);
      const sink = new Map();
      const [row] = runQualityGates([{ name: 'e2e', command: './gate.sh' }], dir, { tcIdsByGate: sink });
      assert.deepEqual([...sink.get(0)].sort(), ['TC-001e', 'TC-002h'], 'keyed by index in the returned array');
      assert.deepEqual(Object.keys(row).sort(), ['command', 'duration_ms', 'exit_code', 'name', 'output', 'required', 'status'],
        'the sink adds no field to the artifact row');
      const [plain] = runQualityGates([{ name: 'e2e', command: './gate.sh' }], dir);
      assert.equal(plain.status, 'pass', 'no sink → behavior unchanged');
    } finally { cleanup(dir); }
  });
});

describe('verify-run — duplicate-work advisory', { skip: isWin }, () => {
  function seed(dir, gates, { gateScript }) {
    fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.aitri'), JSON.stringify({
      projectName: 'p', artifactsDir: 'spec', approvedPhases: [1, 2, 3, 4], completedPhases: [1, 2, 3, 4],
    }));
    fs.writeFileSync(path.join(dir, 'spec/01_REQUIREMENTS.json'), JSON.stringify({
      functional_requirements: [{ id: 'FR-001', title: 'r', priority: 'MUST', acceptance_criteria: ['a'] }],
      non_functional_requirements: [],
    }));
    fs.writeFileSync(path.join(dir, 'spec/03_TEST_CASES.json'), JSON.stringify({ test_cases: [
      { id: 'TC-001h', title: 'unit', requirement_id: 'FR-001', expected_result: 'r', type: 'unit' },
      { id: 'TC-001e', title: 'flow', requirement_id: 'FR-001', expected_result: 'r', type: 'e2e' },
    ] }));
    fs.writeFileSync(path.join(dir, 'spec/04_BUILD_REPORT.json'), JSON.stringify({
      files_created: ['x.js'], technical_debt: [], test_runner: 'node runner.js', test_files: ['runner.js'],
      quality_gates: gates,
    }));
    fs.writeFileSync(path.join(dir, 'runner.js'), "console.log('\\u2714 TC-001h unit (1ms)');\n");
    fs.writeFileSync(path.join(dir, 'gate.js'), gateScript);
    fs.writeFileSync(path.join(dir, 'playwright.config.js'), 'module.exports = {};\n');
    const bin = path.join(dir, 'shim-bin'); fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'npx'), "#!/bin/sh\necho '✓ 1 [chromium] › e2e/x.spec.ts:3:1 › TC-001e flow'\n");
    fs.chmodSync(path.join(bin, 'npx'), 0o755);
    return bin;
  }
  function run(dir, bin) {
    const origPath = process.env.PATH, origErr = process.stderr.write, origLog = console.log;
    let stderr = '';
    process.env.PATH = `${bin}:${origPath}`;
    process.stderr.write = (c) => { stderr += c; return true; }; console.log = () => {};
    try { cmdVerifyRun({ dir, args: [], flagValue: () => null, err: (m) => { throw new Error(m); } }); }
    finally { process.env.PATH = origPath; process.stderr.write = origErr; console.log = origLog; }
    return stderr;
  }

  it('a gate that re-runs the e2e suite → advisory with both durations and the share; the nudge fires for {name:"e2e"}', () => {
    const dir = tmpDir();
    try {
      const bin = seed(dir, [{ name: 'e2e', command: 'node gate.js', required: true }],
        { gateScript: "console.log('✓ 1 [chromium] › e2e/x.spec.ts:3:1 › TC-001e flow');\n" });
      const stderr = run(dir, bin);
      assert.match(stderr, /duplicate work: gate "e2e" re-ran 1 TC\(s\) the Playwright auto-run already credited/);
      assert.match(stderr, /auto-run \d+ s \+ gate \d+ s = \d+ % of this \d+ s run/);
      assert.match(stderr, /executes twice per verify-run/, 'the nudge now fires for a gate merely NAMED e2e');
      assert.match(stderr, /adds no protection/, 'post-rc.21 wording: the duplicate gate protects nothing');
      const d = JSON.parse(fs.readFileSync(path.join(dir, 'spec/04_TEST_RESULTS.json'), 'utf8'));
      assert.equal(d.results.find(r => r.tc_id === 'TC-001e').status, 'pass', 'credit is unchanged');
      assert.equal(d.quality_gates[0].status, 'pass', 'the gate verdict is unchanged');
      assert.ok(!('tc_ids' in d.quality_gates[0]), 'nothing new persisted');
    } finally { cleanup(dir); }
  });

  it('a gate that re-runs the unit suite → runner-duplicate advisory pointing at the threshold form', () => {
    const dir = tmpDir();
    try {
      const bin = seed(dir, [{ name: 'coverage', command: 'node gate.js', required: true }],
        { gateScript: "console.log('\\u2714 TC-001h unit (1ms)'); console.log('All files | 90.00 |');\n" });
      const stderr = run(dir, bin);
      assert.match(stderr, /duplicate work: gate "coverage" re-ran 1 TC\(s\) the test runner already credited/);
      assert.match(stderr, /prefer the threshold form/);
      assert.doesNotMatch(stderr, /the Playwright auto-run already credited/);
    } finally { cleanup(dir); }
  });

  it('an id printed by BOTH the runner and the auto-run is attributed to the runner (credit rule), not to the auto-run', () => {
    const dir = tmpDir();
    try {
      // runner prints TC-001h; the npx shim prints TC-001e; make the shim ALSO print TC-001h so
      // the id is shared, then a coverage gate re-prints TC-001h.
      const bin = seed(dir, [{ name: 'coverage', command: 'node gate.js', required: true }],
        { gateScript: "console.log('\\u2714 TC-001h unit (1ms)');\n" });
      fs.writeFileSync(path.join(bin, 'npx'), "#!/bin/sh\necho '✓ 1 [chromium] › e2e/x.spec.ts:3:1 › TC-001e flow'\necho '✓ 2 [chromium] › e2e/y.spec.ts:3:1 › TC-001h shared'\n");
      const stderr = run(dir, bin);
      assert.match(stderr, /gate "coverage" re-ran 1 TC\(s\) the test runner already credited/);
      assert.doesNotMatch(stderr, /gate "coverage" re-ran \d+ TC\(s\) the Playwright auto-run already credited/);
    } finally { cleanup(dir); }
  });

  it('a gate whose output carries no credited id → no advisory, and no nudge for a lint gate', () => {
    const dir = tmpDir();
    try {
      const bin = seed(dir, [{ name: 'lint', command: 'node gate.js', required: true }],
        { gateScript: "console.log('eslint: 0 problems in src/e2e/**');\n" });
      const stderr = run(dir, bin);
      assert.doesNotMatch(stderr, /duplicate work/);
      assert.doesNotMatch(stderr, /executes twice per verify-run/);
    } finally { cleanup(dir); }
  });
});
