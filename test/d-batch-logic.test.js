/**
 * WORKPLAN-1215 D-batch, logic half (2.2.0-rc.25) — one pin per verified defect from the
 * five-lab study (`FB-LAB-1209`):
 *
 *  D7  discovery `Evidence gaps:` captured as the whole bullet block, not its first line
 *  D13 a discovery artifact whose handoff is `blocked` reaches `status`/`resume`: the ladder
 *      says "waiting on the client" instead of proposing Phase 1
 *  D5  a runner result for a TC the plan still marks `automation: manual` is credited from the
 *      runner (evidence, not attestation) and the operator is told to fix the plan
 *  D14 a failing TC id also planned by another pipeline names that pipeline in the refusal
 *  D9  re-approvals after drift survive the 20-event cap (first-class `driftReapprovals`)
 *  FLAG `--flag=value` is accepted; a space-form value that looks like a flag is NOT taken as
 *      a value (the FB-BACKLOG-AMEND-0909 misroute hazard fails closed)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import path   from 'node:path';
import os     from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { saveConfig, loadConfig } from '../lib/state.js';
import { PHASE_DEFS } from '../lib/phases/index.js';
import { parseDiscoveryConfidence } from '../lib/phases/phaseDiscovery.js';
import { buildProjectSnapshot } from '../lib/snapshot.js';
import { cmdVerifyRun, cmdVerifyComplete } from '../lib/commands/verify.js';
import { cascadeInvalidate } from '../lib/state.js';
import { makeFlagValue } from '../lib/flags.js';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'aitri.js');
const isWin = process.platform === 'win32';

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'aitri-dbatch-')); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
function cli(dir, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  return { out: (r.stdout || '').toString() + (r.stderr || '').toString(), status: r.status };
}
function silenced(fn) {
  const origErr = process.stderr.write, origLog = console.log, origOut = process.stdout.write;
  let stderr = '';
  process.stderr.write = (c) => { stderr += c; return true; }; console.log = () => {}; process.stdout.write = () => true;
  try { fn(); } finally { process.stderr.write = origErr; console.log = origLog; process.stdout.write = origOut; }
  return stderr;
}

const discoveryWith = (confidenceBlock) => `# Problem Definition

## Problem

Users track invoices in spreadsheets and miss late payments.

## Users

- Freelancer: wants to get paid on time

## Success Criteria

- Overdue invoices trigger a reminder within 24 hours

## Out of Scope

- Payroll

## Discovery Confidence
${confidenceBlock}
`;

describe('D7 — discovery evidence gaps are captured as a block', () => {
  it('parseDiscoveryConfidence returns every bullet; the validator names them all', () => {
    const block = 'Confidence: medium\nEvidence gaps:\n- pricing model unclear\n- target market size unknown\n- no interview with agency owners\nHandoff decision: blocked — three open items';
    const parsed = parseDiscoveryConfidence(discoveryWith(block));
    assert.equal(parsed.confidence, 'medium');
    assert.equal(parsed.handoff, 'blocked');
    assert.equal(parsed.gaps.split('\n').length, 3, 'all three bullets, not just the first');
    assert.match(parsed.gaps, /agency owners/);
    assert.throws(() => PHASE_DEFS['discovery'].validate(discoveryWith(block)), (e) => {
      assert.match(e.message, /handoff is blocked/);
      assert.match(e.message, /target market size unknown/, 'second bullet reaches the operator');
      assert.match(e.message, /agency owners/, 'third bullet reaches the operator');
      return true;
    });
  });

  it('single-line gaps and "none" still work', () => {
    assert.equal(parseDiscoveryConfidence(discoveryWith('Confidence: high\nEvidence gaps: none\nHandoff decision: ready')).gaps, 'none');
    assert.equal(parseDiscoveryConfidence(discoveryWith('Confidence: high\nEvidence gaps: one thing\nHandoff decision: ready')).gaps, 'one thing');
    assert.equal(parseDiscoveryConfidence('# no section'), null);
  });
});

describe('D13 — a blocked discovery handoff reaches the ladder', () => {
  it('status proposes re-validating discovery ("waiting on the client"), not run-phase requirements', () => {
    const dir = tmpDir();
    try {
      fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
      saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.25', artifactsDir: 'spec', approvedPhases: [], completedPhases: [] });
      fs.writeFileSync(path.join(dir, 'spec', PHASE_DEFS['discovery'].artifact),
        discoveryWith('Confidence: medium\nEvidence gaps:\n- pricing unclear\nHandoff decision: blocked — waiting on client'));
      const snap = buildProjectSnapshot(dir);
      const root = snap.pipelines.find(p => p.scopeType === 'root');
      const disc = root.phases.find(p => p.key === 'discovery');
      assert.equal(disc?.handoff, 'blocked', 'the entry carries the handoff decision');
      const top = snap.nextActions[0];
      assert.match(top.command, /complete discovery/, `got ${top.command}`);
      assert.match(top.reason, /BLOCKED/);
      assert.ok(!snap.nextActions.some(a => /run-phase requirements/.test(a.command)), 'Phase 1 is not proposed while discovery is blocked');
    } finally { cleanup(dir); }
  });

  it('a ready handoff does not steer (Phase 1 proposed as before)', () => {
    const dir = tmpDir();
    try {
      fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
      saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.25', artifactsDir: 'spec', approvedPhases: [], completedPhases: [] });
      fs.writeFileSync(path.join(dir, 'spec', PHASE_DEFS['discovery'].artifact),
        discoveryWith('Confidence: high\nEvidence gaps: none\nHandoff decision: ready'));
      const snap = buildProjectSnapshot(dir);
      const root = snap.pipelines.find(p => p.scopeType === 'root');
      assert.equal(root.phases.find(p => p.key === 'discovery')?.handoff, 'ready', 'the decision is carried either way; only blocked steers');
      assert.ok(!snap.nextActions.some(a => /BLOCKED/.test(a.reason)));
    } finally { cleanup(dir); }
  });
});

function seedVerifyProject(dir, { tcs, runnerScript }) {
  fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
  saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.25', artifactsDir: 'spec', approvedPhases: [1, 2, 3, 4], completedPhases: [1, 2, 3, 4] });
  fs.writeFileSync(path.join(dir, 'spec/01_REQUIREMENTS.json'), JSON.stringify({
    functional_requirements: [{ id: 'FR-001', title: 'r', priority: 'MUST', acceptance_criteria: ['a'] }],
    non_functional_requirements: [],
  }));
  fs.writeFileSync(path.join(dir, 'spec/03_TEST_CASES.json'), JSON.stringify({ test_cases: tcs }));
  fs.writeFileSync(path.join(dir, 'spec/04_BUILD_REPORT.json'), JSON.stringify({
    files_created: ['x.js'], technical_debt: [], test_runner: 'node runner.js', test_files: ['runner.js'],
  }));
  fs.writeFileSync(path.join(dir, 'runner.js'), runnerScript);
}

describe('D5 — a runner result for a manual-marked TC is credited, and the plan is flagged', { skip: isWin }, () => {
  it('the TC reads pass from the runner, the note says the plan is stale, stderr tells the operator', () => {
    const dir = tmpDir();
    try {
      seedVerifyProject(dir, {
        tcs: [
          { id: 'TC-001h', title: 'unit', requirement_id: 'FR-001', expected_result: 'r', type: 'unit', automation: 'manual' },
          { id: 'TC-001f', title: 'still manual', requirement_id: 'FR-001', expected_result: 'r', type: 'unit', automation: 'manual' },
          { id: 'TC-002h', title: 'automated', requirement_id: 'FR-001', expected_result: 'r', type: 'unit' },   // so the runner actually spawns
        ],
        runnerScript: "console.log('\\u2714 TC-001h unit (1ms)');\nconsole.log('\\u2714 TC-002h unit (1ms)');\n",
      });
      const stderr = silenced(() => cmdVerifyRun({ dir, args: [], flagValue: () => null, err: (m) => { throw new Error(m); } }));
      const d = JSON.parse(fs.readFileSync(path.join(dir, 'spec/04_TEST_RESULTS.json'), 'utf8'));
      const credited = d.results.find(r => r.tc_id === 'TC-001h');
      assert.equal(credited.status, 'pass', 'runner evidence wins over the manual mark');
      assert.match(credited.notes, /plan marks manual/);
      assert.equal(d.results.find(r => r.tc_id === 'TC-001f').status, 'manual', 'a manual TC the runner did not touch stays manual');
      assert.match(stderr, /1 TC\(s\) marked manual in the plan were executed by the runner/);
      assert.match(stderr, /TC-001h/);
      assert.match(stderr, /automation.*03_TEST_CASES\.json/);
    } finally { cleanup(dir); }
  });
});

describe('D14 — a failing TC id planned by another pipeline names that pipeline', { skip: isWin }, () => {
  it('verify-complete refusal lists the other owner under the failing id; the gate is unchanged', () => {
    const root = tmpDir();
    try {
      seedVerifyProject(root, {
        tcs: [{ id: 'TC-001h', title: 'unit', requirement_id: 'FR-001', expected_result: 'r', type: 'unit' }],
        runnerScript: "console.log('\\u2716 TC-001h unit (1ms)');\n",
      });
      // a sibling feature that plans the SAME id (legacy collision, ADR-092)
      const fd = path.join(root, 'features', 'f1');
      fs.mkdirSync(path.join(fd, 'spec'), { recursive: true });
      saveConfig(fd, { projectName: 'f1', artifactsDir: 'spec', approvedPhases: [], completedPhases: [] });
      fs.writeFileSync(path.join(fd, 'spec/03_TEST_CASES.json'), JSON.stringify({ test_cases: [
        { id: 'TC-001h', title: 'theirs', requirement_id: 'FR-001', expected_result: 'r', type: 'unit' },
      ] }));
      silenced(() => cmdVerifyRun({ dir: root, args: [], flagValue: () => null, err: (m) => { throw new Error(m); } }));
      let msg = '';
      silenced(() => { try { cmdVerifyComplete({ dir: root, err: (m) => { throw new Error(m); } }); } catch (e) { msg = e.message; } });
      assert.match(msg, /1 test\(s\) failing/, 'still refused — a red run is red');
      assert.match(msg, /TC-001h/);
      assert.match(msg, /also planned by feature f1/, 'the other owner is named');
      assert.ok(!loadConfig(root).verifyPassed, 'no seal');
    } finally { cleanup(root); }
  });
});

describe('D9 — drift re-approvals survive the event cap', () => {
  it('snapshot prefers the first-class record; the event-log fallback still works for older projects', () => {
    const dir = tmpDir();
    try {
      fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
      saveConfig(dir, {
        projectName: 'p', aitriVersion: '2.2.0-rc.25', artifactsDir: 'spec', approvedPhases: [1], completedPhases: [1],
        driftReapprovals: [{ phase: 1, at: '2026-01-01T00:00:00.000Z' }],
        events: [],                               // the capped log has long forgotten it
      });
      let root = buildProjectSnapshot(dir).pipelines.find(p => p.scopeType === 'root');
      assert.deepEqual(root.driftReapprovals, [{ phase: 1, at: '2026-01-01T00:00:00.000Z' }]);

      const c = loadConfig(dir);
      delete c.driftReapprovals;
      // rc.32: approval events are retained past the cap, so the fallback reads only phases STILL approved
      c.approvedPhases = [1, 2]; c.completedPhases = [1, 2];
      c.events = [{ at: '2026-02-02T00:00:00.000Z', event: 'approved', phase: 2, afterDrift: true },
                  { at: '2026-02-03T00:00:00.000Z', event: 'approved', phase: 3, afterDrift: true }];   // phase 3 since withdrawn
      saveConfig(dir, c);
      root = buildProjectSnapshot(dir).pipelines.find(p => p.scopeType === 'root');
      assert.deepEqual(root.driftReapprovals, [{ phase: 2, at: '2026-02-02T00:00:00.000Z' }], 'fallback for pre-rc.25 projects — withdrawn phase 3 excluded');
    } finally { cleanup(dir); }
  });
});

describe('FLAG — `--flag=value` accepted; a flag-looking space-form value fails closed', () => {
  it('backlog add: `--problem=--files` stores the literal; `--problem --files` is reported missing, never misrouted', () => {
    const dir = tmpDir();
    try {
      fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
      saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.25', artifactsDir: 'spec', approvedPhases: [], completedPhases: [] });
      let r = cli(dir, 'backlog', 'add', '--title', 'T', '--priority', 'P2', '--problem=--files', '--files', 'lib/x.js');
      assert.equal(r.status, 0, r.out);
      const items = JSON.parse(fs.readFileSync(path.join(dir, 'spec', 'BACKLOG.json'), 'utf8')).items;
      assert.equal(items[0].problem, '--files', 'the = form carries a flag-looking value verbatim');
      assert.equal(items[0].files, 'lib/x.js', 'the later --files lookup is not hijacked by the value');

      r = cli(dir, 'backlog', 'add', '--title', 'T2', '--priority', 'P2', '--problem', '--files', '--files', 'lib/y.js');
      assert.notEqual(r.status, 0, 'fails closed');
      assert.match(r.out, /--problem is required/);
      const after = JSON.parse(fs.readFileSync(path.join(dir, 'spec', 'BACKLOG.json'), 'utf8')).items;
      assert.equal(after.length, 1, 'nothing was written with a misrouted field');
    } finally { cleanup(dir); }
  });
});

// ── Pins added after the rc.25 adversarial pass ──────────────────────────────────

describe('D5 guards (adversarial pass) — skip keeps manual; a colliding id never credits; a fresh fail beats a stale human pass', { skip: isWin }, () => {
  it('a runner `skip` for a manual-planned TC keeps it manual (tc verify still accepts it)', () => {
    const dir = tmpDir();
    try {
      seedVerifyProject(dir, {
        tcs: [
          { id: 'TC-001h', title: 'placeholder', requirement_id: 'FR-001', expected_result: 'r', type: 'unit', automation: 'manual' },
          { id: 'TC-002h', title: 'automated', requirement_id: 'FR-001', expected_result: 'r', type: 'unit' },
        ],
        // node:test TAP: a skipped placeholder for the manual TC, a pass for the automated one
        runnerScript: "console.log('TAP version 13');console.log('ok 1 - TC-001h manual QA # SKIP');console.log('ok 2 - TC-002h unit');console.log('1..2');\n",
      });
      const stderr = silenced(() => cmdVerifyRun({ dir, args: [], flagValue: () => null, err: (m) => { throw new Error(m); } }));
      const d = JSON.parse(fs.readFileSync(path.join(dir, 'spec/04_TEST_RESULTS.json'), 'utf8'));
      assert.equal(d.results.find(r => r.tc_id === 'TC-001h').status, 'manual', 'skip is not evidence of execution');
      assert.doesNotMatch(stderr, /marked manual in the plan were executed/);
    } finally { cleanup(dir); }
  });

  it('a manual-planned id another pipeline also plans is NOT credited from the runner (ADR-092 collision)', () => {
    const root = tmpDir();
    try {
      seedVerifyProject(root, {
        tcs: [
          { id: 'TC-003h', title: 'manual a11y check', requirement_id: 'FR-001', expected_result: 'r', type: 'unit', automation: 'manual' },
          { id: 'TC-002h', title: 'automated', requirement_id: 'FR-001', expected_result: 'r', type: 'unit' },
        ],
        runnerScript: "console.log('\\u2714 TC-003h the SIBLING feature test (1ms)');console.log('\\u2714 TC-002h unit (1ms)');\n",
      });
      const fd = path.join(root, 'features', 'f1');
      fs.mkdirSync(path.join(fd, 'spec'), { recursive: true });
      saveConfig(fd, { projectName: 'f1', artifactsDir: 'spec', approvedPhases: [], completedPhases: [] });
      fs.writeFileSync(path.join(fd, 'spec/03_TEST_CASES.json'), JSON.stringify({ test_cases: [
        { id: 'TC-003h', title: 'theirs, automated', requirement_id: 'FR-001', expected_result: 'r', type: 'unit' },
      ] }));
      const stderr = silenced(() => cmdVerifyRun({ dir: root, args: [], flagValue: () => null, err: (m) => { throw new Error(m); } }));
      const d = JSON.parse(fs.readFileSync(path.join(root, 'spec/04_TEST_RESULTS.json'), 'utf8'));
      const r = d.results.find(x => x.tc_id === 'TC-003h');
      assert.equal(r.status, 'manual', 'the sibling\'s pass must not credit the root\'s manual TC');
      assert.match(r.notes, /another pipeline plans the same TC id/);
      assert.match(stderr, /also planned by another pipeline/, 'the collision warning now covers manual ids too');
    } finally { cleanup(root); }
  });

  it('a fresh runner FAIL on a now-automated TC is not overwritten by the earlier manual pass', () => {
    const dir = tmpDir();
    try {
      seedVerifyProject(dir, {
        tcs: [
          { id: 'TC-001h', title: 'was manual', requirement_id: 'FR-001', expected_result: 'r', type: 'unit', automation: 'manual' },
          { id: 'TC-002h', title: 'automated', requirement_id: 'FR-001', expected_result: 'r', type: 'unit' },
        ],
        runnerScript: "console.log('\\u2716 TC-001h now automated and failing (1ms)');console.log('\\u2714 TC-002h unit (1ms)');\n",
      });
      fs.writeFileSync(path.join(dir, 'spec/04_TEST_RESULTS.json'), JSON.stringify({
        summary: { total: 2, passed: 1, failed: 0, skipped: 0 },
        results: [{ tc_id: 'TC-001h', status: 'pass', verified_manually: true, verified_at: '2026-01-01T00:00:00.000Z', notes: 'checked by hand' }],
      }));
      const stderr = silenced(() => cmdVerifyRun({ dir, args: [], flagValue: () => null, err: (m) => { throw new Error(m); } }));
      const d = JSON.parse(fs.readFileSync(path.join(dir, 'spec/04_TEST_RESULTS.json'), 'utf8'));
      const r = d.results.find(x => x.tc_id === 'TC-001h');
      assert.equal(r.status, 'fail', 'the runner\'s fresh verdict wins');
      assert.equal(r.downgraded_from?.status, 'pass', 'the overridden attestation is recorded, not erased');
      assert.match(stderr, /TC-001h: the runner reports FAIL; the earlier manual verification \(pass\) is NOT preserved/);
    } finally { cleanup(dir); }
  });
});

describe('D13 guard — a blocked discovery does not hijack a pipeline that already proceeded', () => {
  it('with phase 1 approved, the ladder proposes the next core phase, not discovery', () => {
    const dir = tmpDir();
    try {
      fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
      saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.25', artifactsDir: 'spec', approvedPhases: [1], completedPhases: [1] });
      fs.writeFileSync(path.join(dir, 'spec', PHASE_DEFS['discovery'].artifact),
        discoveryWith('Confidence: medium\nEvidence gaps:\n- pricing unclear\nHandoff decision: blocked — the human chose to proceed anyway'));
      fs.writeFileSync(path.join(dir, 'spec', '01_REQUIREMENTS.json'), JSON.stringify({ functional_requirements: [], non_functional_requirements: [], user_stories: [] }));
      const snap = buildProjectSnapshot(dir);
      assert.ok(!snap.nextActions.some(a => /BLOCKED/.test(a.reason)), 'the rung is suppressed once a core phase is approved');
    } finally { cleanup(dir); }
  });

  it('parser: `###` heading accepted, CRLF tolerated, a `---` footer does not become a gap; validator shares the parser', () => {
    const doc = discoveryWith('Confidence: low\r\nEvidence gaps:\r\n- one\r\n- two\r\n---\r\nfooter\r\nHandoff decision: ready').replace('## Discovery Confidence', '### Discovery Confidence');
    const parsed = parseDiscoveryConfidence(doc);
    assert.equal(parsed.confidence, 'low');
    assert.equal(parsed.gaps, '- one\n- two');
    assert.throws(() => PHASE_DEFS['discovery'].validate(doc), /confidence is low[\s\S]*- two/);
  });
});

describe('D9 hygiene — one entry per phase, pruned when a cascade re-opens the phase', () => {
  it('cascadeInvalidate drops the downstream phases\' entries and keeps the others', () => {
    const config = {
      approvedPhases: [1, 2, 3], completedPhases: [1, 2, 3], artifactHashes: {},
      driftReapprovals: [{ phase: 1, at: 'a' }, { phase: 2, at: 'b' }, { phase: 3, at: 'c' }],
    };
    cascadeInvalidate(config, 2);   // downstream: 3, 4, 5, review
    assert.deepEqual(config.driftReapprovals.map(e => e.phase), [1, 2]);
  });
});

describe('FLAG — one reader everywhere (lib/flags.js)', () => {
  it('`=` form, fail-closed space form with a stderr note, and the feature-scope parser is the same reader', () => {
    let warned = '';
    const fv = makeFlagValue(['add', '--problem', '--files', '--files', 'lib/x.js', '--title=--weird', '--priority', 'P2'], { warn: (m) => { warned += m; } });
    assert.equal(fv('--problem'), null);
    assert.match(warned, /value after --problem looks like a flag/);
    assert.equal(fv('--title'), '--weird');
    assert.equal(fv('--priority'), 'P2');
    assert.equal(fv('--missing'), null);
  });

  it('feature backlog accepts `--problem=…` (the old per-scope parser rejected the = form)', () => {
    const dir = tmpDir();
    try {
      fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
      saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.25', artifactsDir: 'spec', approvedPhases: [], completedPhases: [] });
      const fd = path.join(dir, 'features', 'f1');
      fs.mkdirSync(path.join(fd, 'spec'), { recursive: true });
      saveConfig(fd, { projectName: 'f1', createdAt: new Date().toISOString(), artifactsDir: 'spec', currentPhase: 0, approvedPhases: [], completedPhases: [] });
      const r = cli(dir, 'feature', 'backlog', 'f1', 'add', '--title=T', '--priority=P3', '--problem=--looks-like-a-flag');
      assert.equal(r.status, 0, r.out);
      const items = JSON.parse(fs.readFileSync(path.join(fd, 'spec', 'BACKLOG.json'), 'utf8')).items;
      assert.equal(items[0].problem, '--looks-like-a-flag');
    } finally { cleanup(dir); }
  });
});
