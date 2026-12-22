/**
 * WORKPLAN-1215 C1 — "spec still true" defects (2.2.0-rc.28, FB-LAB-1209):
 *  D3  a TC that targets an NFR is exempt from user_story_id / ac_id (NFRs have no stories; forcing
 *      the link made agents invent one — lab 1: four fake links in the traceability matrix)
 *  D4  `complete 3` blocks on a declared acceptance criterion no TC references — the SAME predicate
 *      verify-complete reports as `untested` (one function, lib/requirements.js#untestedAcIds)
 *  D6  fr_coverage carries NFR ids too (a MUST NFR whose tests skipped was invisible at the gate)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import path   from 'node:path';
import os     from 'node:os';

import { PHASE_DEFS } from '../lib/phases/index.js';
import { untestedAcIds } from '../lib/requirements.js';
import { buildACCoverage } from '../lib/verify-parsers.js';
import { saveConfig, hashResultsFile } from '../lib/state.js';
import { cmdVerifyRun } from '../lib/commands/verify.js';

const isWin = process.platform === 'win32';
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'aitri-c1-')); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
function silenced(fn) {
  const o = process.stderr.write, l = console.log, w = process.stdout.write; let err = '';
  process.stderr.write = (c) => { err += c; return true; }; console.log = () => {}; process.stdout.write = () => true;
  try { fn(); } finally { process.stderr.write = o; console.log = l; process.stdout.write = w; }
  return err;
}

// 'e' and 'f' cases are integration-typed so the critical-flow gate (≥2 integration/e2e on a
// backend-only surface) is satisfied — these pins are about the AC/NFR checks, not that gate.
const tc = (id, reqId, scenario, extra = {}) => ({
  id, requirement_id: reqId, title: `T ${id}`, type: scenario === 'happy_path' ? 'unit' : 'integration', scenario,
  user_story_id: 'US-001', ac_id: 'AC-001', given: 'g', when: 'w', then: 't',
  expected_result: 'HTTP 200 with expected response', steps: ['s'], preconditions: [], test_data: {}, priority: 'high', ...extra,
});
const triple = (prefix, reqId, extra) => [
  tc(`${prefix}h`, reqId, 'happy_path', extra), tc(`${prefix}e`, reqId, 'edge_case', extra), tc(`${prefix}f`, reqId, 'negative', extra),
];
const REQS = {
  functional_requirements: [{ id: 'FR-001', priority: 'MUST', title: 'r', acceptance_criteria: ['a'] }],
  non_functional_requirements: [{ id: 'NFR-001', priority: 'MUST', category: 'Performance', requirement: 'p95 < 200 ms', acceptance_criteria: ['measured'] }],
  user_stories: [{ id: 'US-001', requirement_id: 'FR-001', acceptance_criteria: [{ id: 'AC-001', given: 'g', when: 'w', then: 't' }] }],
};
function writeReqs(dir, reqs = REQS) { fs.writeFileSync(path.join(dir, '01_REQUIREMENTS.json'), JSON.stringify(reqs)); }

describe('D3 — NFR-targeted TCs need no user story / acceptance criterion', () => {
  it('an NFR TC without user_story_id and ac_id passes; an FR TC without ac_id still fails', () => {
    const dir = tmpDir();
    try {
      writeReqs(dir);
      const plan = { test_plan: {}, test_cases: [
        ...triple('TC-001', 'FR-001'),
        ...triple('TC-NFR-001', 'NFR-001', { user_story_id: undefined, ac_id: undefined }),
      ] };
      assert.doesNotThrow(() => PHASE_DEFS[3].validate(JSON.stringify(plan), { dir, config: {} }));
      const bad = JSON.parse(JSON.stringify(plan)); delete bad.test_cases[0].ac_id;
      assert.throws(() => PHASE_DEFS[3].validate(JSON.stringify(bad), { dir, config: {} }), /Missing ac_id in test_cases: TC-001h/);
    } finally { cleanup(dir); }
  });

  it('a multi-FR TC whose frs[] are all NFRs is exempt; one that mixes an FR is not', () => {
    const dir = tmpDir();
    try {
      writeReqs(dir, { ...REQS, non_functional_requirements: [...REQS.non_functional_requirements, { id: 'NFR-002', priority: 'MUST', category: 'Security', requirement: 's', acceptance_criteria: ['x'] }] });
      const mk = (frs, extra) => ({ ...tc('TC-X-001h', undefined, 'happy_path', extra), requirement_id: undefined, frs });
      const base = [...triple('TC-001', 'FR-001'), ...triple('TC-NFR-001', 'NFR-001', { user_story_id: undefined, ac_id: undefined }), ...triple('TC-NFR-002', 'NFR-002', { user_story_id: undefined, ac_id: undefined })];
      const ok  = { test_plan: {}, test_cases: [...base, mk(['NFR-001', 'NFR-002'], { user_story_id: undefined, ac_id: undefined })] };
      assert.doesNotThrow(() => PHASE_DEFS[3].validate(JSON.stringify(ok), { dir, config: {} }));
      const mixed = { test_plan: {}, test_cases: [...base, mk(['FR-001', 'NFR-001'], { user_story_id: undefined, ac_id: undefined })] };
      assert.throws(() => PHASE_DEFS[3].validate(JSON.stringify(mixed), { dir, config: {} }), /Missing (ac_id|user_story_id) in test_cases: TC-X-001h/);
    } finally { cleanup(dir); }
  });
});

describe('D4 — one AC→TC predicate for complete 3 and verify-complete', () => {
  it('untestedAcIds lists declared criteria no TC references; [] without structured ACs', () => {
    const reqs = { user_stories: [{ id: 'US-001', requirement_id: 'FR-001', acceptance_criteria: [{ id: 'AC-001' }, { id: 'AC-002' }] }] };
    assert.deepEqual(untestedAcIds(reqs, [{ id: 'TC-1', ac_id: 'AC-001' }]), ['AC-002']);
    assert.deepEqual(untestedAcIds({ user_stories: [{ id: 'US-001', acceptance_criteria: ['plain string'] }] }, []), []);
  });

  it('complete 3 blocks when a declared AC has no TC, naming it — after the invented-id check', () => {
    const dir = tmpDir();
    try {
      writeReqs(dir, { ...REQS, user_stories: [{ id: 'US-001', requirement_id: 'FR-001', acceptance_criteria: [{ id: 'AC-001', given: 'g', when: 'w', then: 't' }, { id: 'AC-002', given: 'g', when: 'w', then: 't2' }] }] });
      const nfr = triple('TC-NFR-001', 'NFR-001', { user_story_id: undefined, ac_id: undefined });   // the MUST NFR needs TCs regardless
      const plan = { test_plan: {}, test_cases: [...triple('TC-001', 'FR-001'), ...nfr] };   // every FR TC → AC-001; AC-002 has none
      assert.throws(() => PHASE_DEFS[3].validate(JSON.stringify(plan), { dir, config: {} }), /acceptance criterion\(s\) have no test case referencing them via ac_id: AC-002/);
      const fixed = { test_plan: {}, test_cases: [...triple('TC-001', 'FR-001').map((t, i) => i === 1 ? { ...t, ac_id: 'AC-002' } : t), ...nfr] };
      assert.doesNotThrow(() => PHASE_DEFS[3].validate(JSON.stringify(fixed), { dir, config: {} }));
      const invented = { test_plan: {}, test_cases: [...triple('TC-001', 'FR-001').map((t, i) => i === 1 ? { ...t, ac_id: 'AC-BOGUS' } : t), ...nfr] };
      assert.throws(() => PHASE_DEFS[3].validate(JSON.stringify(invented), { dir, config: {} }), /AC references not found/, 'an invented id is reported before the coverage gap');
    } finally { cleanup(dir); }
  });

  it('buildACCoverage marks the same ids untested, and a referenced-but-not-run AC as uncovered', () => {
    const reqs = { user_stories: [{ id: 'US-001', requirement_id: 'FR-001', acceptance_criteria: [{ id: 'AC-001' }, { id: 'AC-002' }, { id: 'AC-003' }] }] };
    const tcs = [{ id: 'TC-1', ac_id: 'AC-001' }, { id: 'TC-2', ac_id: 'AC-002' }];
    const cov = buildACCoverage([{ tc_id: 'TC-1', status: 'pass' }, { tc_id: 'TC-2', status: 'skip' }], tcs, reqs);
    assert.equal(cov.find(a => a.ac_id === 'AC-001').status, 'covered');
    assert.equal(cov.find(a => a.ac_id === 'AC-002').status, 'uncovered', 'a TC exists but did not run');
    assert.equal(cov.find(a => a.ac_id === 'AC-003').status, 'untested', 'no TC references it — the complete 3 predicate');
  });
});

describe('D6 — fr_coverage carries NFR ids', { skip: isWin }, () => {
  it('verify-run writes an entry for the NFR with its runner evidence', () => {
    const dir = tmpDir();
    try {
      fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
      saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.28', artifactsDir: 'spec', approvedPhases: [1, 2, 3, 4], completedPhases: [1, 2, 3, 4] });
      fs.writeFileSync(path.join(dir, 'spec/01_REQUIREMENTS.json'), JSON.stringify(REQS));
      fs.writeFileSync(path.join(dir, 'spec/03_TEST_CASES.json'), JSON.stringify({ test_cases: [
        { id: 'TC-001h', title: 'fr', requirement_id: 'FR-001', expected_result: 'r', type: 'unit' },
        { id: 'TC-NFR-001h', title: 'perf', requirement_id: 'NFR-001', expected_result: 'r', type: 'unit' },
      ] }));
      fs.writeFileSync(path.join(dir, 'spec/04_BUILD_REPORT.json'), JSON.stringify({ files_created: ['x.js'], technical_debt: [], test_runner: 'node runner.js', test_files: ['runner.js'] }));
      fs.writeFileSync(path.join(dir, 'runner.js'), "console.log('\\u2714 TC-001h fr (1ms)');\n");   // the NFR test never ran
      silenced(() => cmdVerifyRun({ dir, args: [], flagValue: () => null, err: (m) => { throw new Error(m); } }));
      const d = JSON.parse(fs.readFileSync(path.join(dir, 'spec/04_TEST_RESULTS.json'), 'utf8'));
      const nfr = d.fr_coverage.find(c => c.fr_id === 'NFR-001');
      assert.ok(nfr, 'the NFR has a coverage entry');
      assert.equal(nfr.tests_skipped, 1);
      assert.equal(nfr.status, 'partial', 'its test skipped — visible now, instead of only in the rc.73 advisory');
      assert.equal(d.fr_coverage.find(c => c.fr_id === 'FR-001').status, 'covered');
    } finally { cleanup(dir); }
  });

  it('an NFR no TC targets gets NO entry (a zero-TC entry would read "partial" and trip downstream readers)', () => {
    const dir = tmpDir();
    try {
      fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
      saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.28', artifactsDir: 'spec', approvedPhases: [1, 2, 3, 4], completedPhases: [1, 2, 3, 4] });
      fs.writeFileSync(path.join(dir, 'spec/01_REQUIREMENTS.json'), JSON.stringify({ ...REQS, non_functional_requirements: [
        ...REQS.non_functional_requirements, { id: 'NFR-002', priority: 'SHOULD', category: 'Usability', requirement: 'u', acceptance_criteria: ['x'] },
      ] }));
      fs.writeFileSync(path.join(dir, 'spec/03_TEST_CASES.json'), JSON.stringify({ test_cases: [
        { id: 'TC-001h', title: 'fr', requirement_id: 'FR-001', expected_result: 'r', type: 'unit' },
        { id: 'TC-NFR-001h', title: 'perf', requirement_id: 'NFR-001', expected_result: 'r', type: 'unit' },
      ] }));
      fs.writeFileSync(path.join(dir, 'spec/04_BUILD_REPORT.json'), JSON.stringify({ files_created: ['x.js'], technical_debt: [], test_runner: 'node runner.js', test_files: ['runner.js'] }));
      fs.writeFileSync(path.join(dir, 'runner.js'), "console.log('\\u2714 TC-001h fr (1ms)');console.log('\\u2714 TC-NFR-001h perf (1ms)');\n");
      silenced(() => cmdVerifyRun({ dir, args: [], flagValue: () => null, err: (m) => { throw new Error(m); } }));
      const d = JSON.parse(fs.readFileSync(path.join(dir, 'spec/04_TEST_RESULTS.json'), 'utf8'));
      assert.ok(d.fr_coverage.find(c => c.fr_id === 'NFR-001'), 'targeted NFR has an entry');
      assert.ok(!d.fr_coverage.find(c => c.fr_id === 'NFR-002'), 'an untargeted SHOULD NFR has none');
    } finally { cleanup(dir); }
  });

  it('phase 5 claim-vs-evidence joins FR entries only — an NFR claimed complete over weak evidence is not refused (rc.73 doctrine)', () => {
    const dir = tmpDir();
    try {
      fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'spec/01_REQUIREMENTS.json'), JSON.stringify(REQS));
      const results = JSON.stringify({
        executed_at: 'x', summary: { total: 2, passed: 1, failed: 0, skipped: 1 },
        results: [{ tc_id: 'TC-001h', status: 'pass' }, { tc_id: 'TC-NFR-001h', status: 'skip' }],
        fr_coverage: [
          { fr_id: 'FR-001',  tests_passing: 1, tests_failing: 0, tests_skipped: 0, tests_manual: 0, status: 'covered' },
          { fr_id: 'NFR-001', tests_passing: 0, tests_failing: 0, tests_skipped: 1, tests_manual: 0, status: 'partial' },
        ],
      });
      fs.writeFileSync(path.join(dir, 'spec/04_TEST_RESULTS.json'), results);
      saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.28', artifactsDir: 'spec', approvedPhases: [1, 2, 3, 4], completedPhases: [1, 2, 3, 4], verifyResultsHash: hashResultsFile(results) });
      const proof = (nfrLevel) => JSON.stringify({
        project: 'p', version: '1.0.0', version_source: 'team', phases_completed: [1, 2, 3, 4, 5], overall_status: 'compliant',
        requirement_compliance: [{ id: 'FR-001', level: 'complete' }, { id: 'NFR-001', level: nfrLevel }],
      });
      assert.doesNotThrow(() => PHASE_DEFS[5].validate(proof('complete'), { dir, config: { artifactsDir: 'spec', verifyResultsHash: hashResultsFile(results) } }), 'NFR evidence is advisory');
      const badFr = proof('complete').replace('"fr_id":"FR-001"', '"fr_id":"FR-001"');
      const weakResults = results.replace('"status":"covered"', '"status":"partial"');
      fs.writeFileSync(path.join(dir, 'spec/04_TEST_RESULTS.json'), weakResults);
      assert.throws(() => PHASE_DEFS[5].validate(badFr, { dir, config: { artifactsDir: 'spec', verifyResultsHash: hashResultsFile(weakResults) } }), /claim a level above their test evidence[\s\S]*FR-001/, 'an FR over-claim is still refused');
    } finally { cleanup(dir); }
  });
});

describe('ac_id value check covers frs[] TCs (adversarial pass)', () => {
  it('an invented ac_id on a multi-FR TC is reported as not declared', () => {
    const dir = tmpDir();
    try {
      writeReqs(dir, { ...REQS, functional_requirements: [...REQS.functional_requirements, { id: 'FR-002', priority: 'MUST', title: 'r2', acceptance_criteria: ['b'] }] });
      const multi = { ...tc('TC-M-001h', undefined, 'happy_path', { ac_id: 'AC-BOGUS' }), requirement_id: undefined, frs: ['FR-001', 'FR-002'] };
      const plan = { test_plan: {}, test_cases: [...triple('TC-001', 'FR-001'), ...triple('TC-002', 'FR-002'), ...triple('TC-NFR-001', 'NFR-001', { user_story_id: undefined, ac_id: undefined }), multi] };
      assert.throws(() => PHASE_DEFS[3].validate(JSON.stringify(plan), { dir, config: {} }), /TC-M-001h: ac_id "AC-BOGUS" is not a declared acceptance-criterion id/);
    } finally { cleanup(dir); }
  });
});
