/**
 * WORKPLAN-1215 DV — briefing projection (2.2.0-rc.27).
 *
 * `run-phase` applies the PRODUCER's `extractContext` to every consumed input before any
 * briefing is built (phase 1 → `extractRequirements`, phase 3 → `extractTestIndex`), so the
 * build and review briefings never carried the raw artifacts — the first cut of this slice
 * "projected" them a second time and measured its win against the disk file (adversarial
 * pass, rc.27). The pins below compose the REAL flow (extractContext → buildBriefing):
 *  (1) `extractTestIndex` forwards the fields the builder and reviewer act on and never got —
 *      `frs`, `automation`, `manual_reason`, `downgraded_from`, `stub` — and still drops the
 *      QA-internal execution fields (steps, preconditions, test_data, notes)
 *  (2) the review briefing, built from the projected inputs, shows automation/manual_reason and
 *      no steps; the reviewer's `priority` survives (its FAIL criterion names "critical TC")
 *  (3) the build briefing's authorship lock lists `id (FRs)` — multi-FR TCs no longer render
 *      `(undefined)` — and does not repeat the titles the Test Specs block carries
 *  (4) every `run-phase` prints one factual size line on stderr: total + inputs as injected
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import path   from 'node:path';
import os     from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { extractTestIndex } from '../lib/phases/context.js';
import { PHASE_DEFS } from '../lib/phases/index.js';
import { saveConfig } from '../lib/state.js';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'aitri.js');
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'aitri-dv-')); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }

const PLAN = JSON.stringify({
  test_plan: { strategy: 'unit' },
  test_cases: [
    {
      id: 'TC-001h', title: 'Reminder is sent on the due date', requirement_id: 'FR-001', user_story_id: 'US-001', ac_id: 'AC-001',
      type: 'unit', scenario: 'happy_path', automation: 'manual', manual_reason: 'needs a real SMTP relay',
      given: 'an invoice due today', when: 'the scheduler ticks', then: 'exactly one reminder email is queued',
      expected_result: 'one reminder queued', steps: ['seed invoice', 'tick', 'assert queue'], preconditions: ['SMTP stub'],
      test_data: { invoice: 'INV-1' }, priority: 'critical', notes: 'flaky on CI', downgraded_from: 'fail',
    },
    { id: 'TC-002e', title: 'Multi-FR flow', frs: ['FR-001', 'FR-002'], type: 'e2e', scenario: 'edge_case', priority: 'high',
      given: 'g', when: 'w', then: 't', expected_result: 'r', stub: true },
  ],
});
const REQS = JSON.stringify({
  project_name: 'p', project_summary: 'LONG SUMMARY THAT ONLY PHASE 2 READS',
  functional_requirements: [
    { id: 'FR-001', title: 'Reminders', description: 'send reminders', priority: 'MUST', type: 'functional', acceptance_criteria: ['queued once'] },
    { id: 'FR-002', title: 'Second', description: 'd', priority: 'SHOULD', type: 'functional', acceptance_criteria: ['x'] },
  ],
  user_stories: [{ id: 'US-001', requirement_id: 'FR-001', acceptance_criteria: [{ id: 'AC-001', given: 'g', when: 'w', then: 't' }] }],
  non_functional_requirements: [],
});
// what run-phase actually hands the consumers (lib/commands/run-phase.js: producer extractContext)
const projected = () => ({
  '01_REQUIREMENTS.json': PHASE_DEFS[1].extractContext(REQS),
  '03_TEST_CASES.json':   PHASE_DEFS[3].extractContext(PLAN),
});

describe('(1) extractTestIndex — the projection every consumer receives', () => {
  it('forwards frs / automation / manual_reason / downgraded_from / stub; still drops steps, preconditions, test_data, notes', () => {
    const tcs = JSON.parse(extractTestIndex(PLAN)).test_cases;
    const a = tcs[0], b = tcs[1];
    assert.equal(a.automation, 'manual');
    assert.equal(a.manual_reason, 'needs a real SMTP relay');
    assert.equal(a.downgraded_from, 'fail');
    assert.equal(a.priority, 'critical', 'the reviewer FAIL criterion reads TC priority');
    assert.equal(a.then, 'exactly one reminder email is queued');
    for (const k of ['steps', 'preconditions', 'test_data', 'notes']) assert.ok(!(k in a), `${k} is QA-internal`);
    assert.deepEqual(b.frs, ['FR-001', 'FR-002'], 'multi-FR mapping reaches the builder');
    assert.equal(b.stub, true);
    assert.ok(!('automation' in b) && !('frs' in a), 'optional fields are omitted when absent — the projection does not grow for plans without them');
    assert.equal(extractTestIndex('not json'), 'not json', 'falls back to raw');
  });
});

describe('(2) review briefing — built from the projected inputs, as run-phase builds it', () => {
  it('shows automation/manual_reason/priority and the AC behavior; no steps, no project_summary', () => {
    const b = PHASE_DEFS['review'].buildBriefing({
      dir: '/tmp/p', artifactsBase: '/tmp/p/spec', feedback: '',
      inputs: { ...projected(), '04_BUILD_REPORT.json': '{"files_created":["src/a.js"]}' },
    });
    assert.ok(!b.includes('LONG SUMMARY THAT ONLY PHASE 2 READS'), 'project_summary is projected out upstream');
    assert.ok(b.includes('exactly one reminder email is queued'), 'the AC behavior the reviewer checks against');
    assert.ok(b.includes('"automation": "manual"') && b.includes('needs a real SMTP relay'), 'the reviewer can tell a justified manual test from skipped automation (ARTIFACTS.md)');
    assert.ok(b.includes('"downgraded_from": "fail"'), 'an automation downgrade is visible to the reviewer');
    assert.ok(b.includes('"priority": "critical"'));
    assert.ok(!b.includes('seed invoice'), 'steps are not injected');
    assert.ok(!b.includes('flaky on CI'), 'notes are not injected');
  });
});

describe('(3) build briefing — lock lists id + FR mapping, no titles, multi-FR rendered', () => {
  it('as run-phase builds it: no (undefined), no repeated titles; the title stays in the Test Specs block', () => {
    const b = PHASE_DEFS[4].buildBriefing({
      dir: '/tmp/p', artifactsBase: '/tmp/p/spec', feedback: '', failingTests: [],
      inputs: { ...projected(), '02_SYSTEM_DESIGN.md': '# D' }, config: {},
    });
    const lock = b.slice(b.indexOf('## Test Authorship Lock'), b.indexOf('PROHIBITED'));
    assert.match(lock, /^\s+TC-001h \(FR-001\)$/m, 'single-FR line = id + FR');
    assert.match(lock, /^\s+TC-002e \(FR-001, FR-002\)$/m, 'multi-FR line lists every FR');
    assert.ok(!lock.includes('undefined'), 'no (undefined) for frs[] TCs');
    assert.ok(!lock.includes('Reminder is sent'), 'titles are not repeated in the lock');
    assert.ok(b.includes('Reminder is sent on the due date'), 'the title is in the Test Specs block');
    assert.ok(b.includes('"automation": "manual"'), 'the builder knows which TC is manual and must not try to automate it');
  });
});

describe('(4) run-phase prints one size line', () => {
  it('stderr carries the briefing size and the inputs as injected', () => {
    const dir = tmpDir();
    try {
      fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
      saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.27', artifactsDir: 'spec', approvedPhases: [1, 2], completedPhases: [1, 2] });
      fs.writeFileSync(path.join(dir, 'spec', '01_REQUIREMENTS.json'), REQS);
      fs.writeFileSync(path.join(dir, 'spec', '02_SYSTEM_DESIGN.md'), '# Design\n\n## System Architecture\n\nx\n');
      const r = spawnSync(process.execPath, [CLI, 'run-phase', 'tests'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
      const err = (r.stderr || '').toString();
      assert.equal(r.status, 0, err + (r.stdout || '').toString().slice(-400));
      assert.match(err, /\[aitri\] briefing: \d+ KB — inputs as injected: .*01_REQUIREMENTS\.json \d+ KB/);
    } finally { cleanup(dir); }
  });
});
