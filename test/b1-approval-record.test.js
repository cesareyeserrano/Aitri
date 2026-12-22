/**
 * WORKPLAN-1215 B1 — approval history stops evaporating; the approve event says how it was run (2.2.0-rc.32, ADR-099).
 * Panel record: docs/Aitri_Design_Notes/_TRACK-B-1215.md §8. Pins:
 *  (1) `events[]` retention — the 20-cap applies to NON-approval events; `approved`/`rejected` events survive it,
 *      with their own ceiling; order is preserved (a tail reader sees the most recent events as before)
 *  (2) the `approved` event carries `interactive` (stdin TTY — transport) and `agent`; a non-TTY approve records
 *      interactive:false; the event is NEVER a "pending confirmation" state (no such field, no such text)
 *  (3) `approvalTransportSummary` counts interactive / non-interactive (per agent) / unrecorded, and `approve 5`
 *      prints the line as a fact, not a verdict
 *  (4) `detectAgent` reads the variables Claude Code actually exports; a credential (`GEMINI_API_KEY`) alone is
 *      not a driver; the legacy names still work
 *  (5) `audit plan` asks for a reproduction before a finding becomes a bug
 *  (6) SCHEMA.md states the retention rule and the transport ceilings
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import path   from 'node:path';
import os     from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { appendEvent, trimEvents, isApprovalEvent, approvalTransportSummary, detectAgent, saveConfig, loadConfig,
         APPROVAL_EVENT_CAP } from '../lib/state.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI  = path.join(ROOT, 'bin', 'aitri.js');
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'aitri-b1-')); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
function cli(dir, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  return { out: (r.stdout || '').toString() + (r.stderr || '').toString(), status: r.status };
}
const reqs = () => JSON.stringify({
  project_name: 'p', user_stories: [{ id: 'US-001', requirement_id: 'FR-001', acceptance_criteria: ['a'] }],
  functional_requirements: [{ id: 'FR-001', priority: 'MUST', title: 'Login', description: 'd', type: 'functional', acceptance_criteria: ['ok'] }],
  non_functional_requirements: [],
});
const TRACE = JSON.stringify({
  project: 'p', version: '1.0.0', phases_completed: ['1', '2', '3', '4'], overall_status: 'compliant',
  requirement_compliance: [{ id: 'FR-001', level: 'complete', evidence: 'e', tc_ids: [] }],
});
function seed(dir, cfg, files = {}) {
  fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'spec', f), c);
  saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.32', artifactsDir: 'spec', ...cfg });
}
const ev = (event, i, extra = {}) => ({ at: new Date(2026, 0, 1, 0, i).toISOString(), event, phase: 1, ...extra });

// ── (1) retention ──────────────────────────────────────────────────────────────────

describe('events[] retention — approval-class events survive the 20-cap (rc.32)', () => {
  it('30 verify events + 7 approvals + 1 rejection → 20 non-approval kept, all 8 approval-class kept, order preserved', () => {
    const config = { events: [] };
    let i = 0;
    for (let k = 0; k < 7; k++) appendEvent(config, 'approved', k + 1, { tick: i++ });
    appendEvent(config, 'rejected', 3, { tick: i++ });
    for (let k = 0; k < 30; k++) appendEvent(config, 'verify-run', null, { tick: i++ });
    const approvals = config.events.filter(isApprovalEvent);
    const others    = config.events.filter(e => !isApprovalEvent(e));
    assert.equal(approvals.length, 8, 'no approval-class event evicted');
    assert.equal(others.length, 20, 'the flat cap still bounds the churn');
    const ticks = config.events.map(e => e.tick);
    assert.deepEqual(ticks, [...ticks].sort((a, b) => a - b), 'time order preserved');
    assert.equal(config.events.slice(-20).filter(isApprovalEvent).length, 0, 'a tail reader (Hub slice(-20)) still sees the 20 most recent events — here all verify');
  });
  it(`approval-class events have their own ceiling (${APPROVAL_EVENT_CAP}); the oldest approval drops first beyond it`, () => {
    const list = Array.from({ length: APPROVAL_EVENT_CAP + 3 }, (_, k) => ev('approved', k, { tick: k }));
    const out = trimEvents(list);
    assert.equal(out.length, APPROVAL_EVENT_CAP);
    assert.equal(out[0].tick, 3, 'the three oldest were dropped');
  });
  it('trimEvents tolerates a null element and a non-array', () => {
    assert.deepEqual(trimEvents(null), []);
    assert.equal(trimEvents([null, ev('approved', 1)]).length, 2);
  });
});

// ── (1b) retained approvals never become state (adversarial pass) ──────────────────

describe('retained approval events are a log, not a state', () => {
  it('status: the driftReapprovals fallback ignores a retained afterDrift approval of a phase the cascade withdrew', async () => {
    const { buildProjectSnapshot } = await import('../lib/snapshot.js');
    const dir = tmpDir();
    try {
      // pre-rc.25 shape: no driftReapprovals field → fallback scans events; phase 2 was re-approved after drift, then cascaded away
      seed(dir, { currentPhase: 2, approvedPhases: [1], completedPhases: [1],
        events: [ev('approved', 1, { interactive: true }), { at: new Date().toISOString(), event: 'approved', phase: 2, afterDrift: true }] },
        { '01_REQUIREMENTS.json': reqs() });
      const snap = buildProjectSnapshot(dir);
      const root = snap.pipelines.find(p => p.scopeType === 'root');
      assert.deepEqual(root.driftReapprovals, [], 'phase 2 is not approved → its old afterDrift event is not a current re-approval');
    } finally { cleanup(dir); }
  });
  it('adopt --upgrade inference: a retained approved event of a reset phase is not "completed since start"', async () => {
    const dir = tmpDir();
    try {
      // phase 2: started → approved → cascade reset → started again; 22 churn events evicted the first `started`/`completed`
      const events = [
        { at: '2026-01-01T00:00:00Z', event: 'approved', phase: 2 },
        { at: '2026-01-01T00:01:00Z', event: 'started',  phase: 2 },
        ...Array.from({ length: 22 }, (_, k) => ({ at: `2026-01-01T01:${String(k).padStart(2, '0')}:00Z`, event: 'reconcile-pending', phase: null })),
      ];
      seed(dir, { aitriVersion: '2.0.0', currentPhase: 2, approvedPhases: [1], completedPhases: [1], events },
        { '01_REQUIREMENTS.json': reqs(), '02_SYSTEM_DESIGN.md': '# d\n' });
      const r = cli(dir, 'adopt', '--upgrade');
      assert.equal(r.status, 0, r.out);
      const c = loadConfig(dir);
      assert.ok(!(c.completedPhases || []).map(String).includes('2'), 'phase 2 must not be inferred completed from a withdrawn approval');
      assert.match(r.out, /2\s+.*not auto-completed/, 'phase 2 is preserved for the operator, whatever the surviving non-approval evidence says');
    } finally { cleanup(dir); }
  });
});

// ── (2)+(3) the approved event's transport fields and the approve-5 line ───────────

describe('approved event — interactive + agent (transport, never a pending state)', () => {
  it('a non-TTY approve records interactive:false and an agent label; no "pending" field or text exists', () => {
    const dir = tmpDir();
    try {
      seed(dir, { currentPhase: 1, completedPhases: [1] }, { '01_REQUIREMENTS.json': reqs() });
      const r = cli(dir, 'approve', '1');
      assert.equal(r.status, 0, r.out);
      const c = loadConfig(dir);
      const last = c.events.filter(e => e.event === 'approved').pop();
      assert.equal(last.interactive, false);
      assert.equal(typeof last.agent, 'string');
      assert.ok(!('confirmed' in last) && !('mode' in last) && !c.approvals && !c.approvalsPending, 'the killed design left no trace');
      assert.ok(!/pending confirmation|unconfirmed/i.test(JSON.stringify(c)), 'nothing in state calls an approval pending');
    } finally { cleanup(dir); }
  });
  it('approvalTransportSummary: interactive / non-interactive per agent / unrecorded (pre-rc.32 events)', () => {
    const t = approvalTransportSummary([
      ev('approved', 1, { interactive: true }), ev('approved', 2, { interactive: false, agent: 'claude' }),
      ev('approved', 3, { interactive: false, agent: 'claude' }), ev('approved', 4, { interactive: false }),
      ev('approved', 5), ev('rejected', 6, { interactive: false }), ev('verify-run', 7), null,
    ]);
    assert.deepEqual(t, { interactive: 1, nonInteractive: 3, unrecorded: 1, agents: { claude: 2, unknown: 1 } });
  });
  it('approve 5 prints the transport line as a fact (counts), and never the word pending', () => {
    const dir = tmpDir();
    try {
      seed(dir, { currentPhase: 5, approvedPhases: [1, 2, 3, 4], completedPhases: [1, 2, 3, 4, 5], verifyPassed: true,
        events: [ev('approved', 1, { interactive: true }), ev('approved', 2, { interactive: false, agent: 'claude' }), ev('approved', 3)] },
        { '01_REQUIREMENTS.json': reqs(), '05_TRACEABILITY.json': TRACE });
      const r = cli(dir, 'approve', '5');
      assert.equal(r.status, 0, r.out);
      // 3 seeded + this approve (non-interactive) = 1 interactive · 2 non-interactive · 1 unrecorded
      assert.match(r.out, /Approvals on record: 1 interactive · 2 non-interactive \(agent: [^)]+\) · 1 before transport was recorded — how each approve was run \(transport\), not evidence of review\./);
      assert.ok(!/pending/i.test(r.out.split('Approvals on record')[1].split('\n')[0]), 'the line is a fact, not a nag');
    } finally { cleanup(dir); }
  });
});

// ── (4) detectAgent ────────────────────────────────────────────────────────────────

describe('detectAgent — the variables Claude Code actually exports (rc.32)', () => {
  const NAMES = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE', 'CLAUDE_CODE_ENTRY', 'CODEX_CLI', 'GEMINI_CLI', 'OPENCODE', 'CURSOR_TRACE_ID', 'GEMINI_API_KEY'];
  function withEnv(set, fn) {
    const saved = {};
    for (const k of NAMES) { saved[k] = process.env[k]; delete process.env[k]; }
    Object.assign(process.env, set);
    try { return fn(); }
    finally { for (const k of NAMES) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
  }
  it('CLAUDECODE=1 → claude (the live name); CLAUDE_CODE_ENTRYPOINT → claude', () => {
    assert.equal(withEnv({ CLAUDECODE: '1' }, detectAgent), 'claude');
    assert.equal(withEnv({ CLAUDE_CODE_ENTRYPOINT: 'cli' }, detectAgent), 'claude');
  });
  it('a credential alone is not a driver: GEMINI_API_KEY → unknown; with CLAUDECODE it is still claude', () => {
    assert.equal(withEnv({ GEMINI_API_KEY: 'x' }, detectAgent), 'unknown');
    assert.equal(withEnv({ GEMINI_API_KEY: 'x', CLAUDECODE: '1' }, detectAgent), 'claude');
  });
  it('legacy names still detect', () => {
    assert.equal(withEnv({ CLAUDE_CODE: '1' }, detectAgent), 'claude');
    assert.equal(withEnv({ CODEX_CLI: '1' }, detectAgent), 'codex');
  });
});

// ── (5)+(6) text pins ─────────────────────────────────────────────────────────────

describe('text pins (rc.32)', () => {
  it('audit plan asks for a reproduction before a finding becomes a bug, and the steps stay numbered without gaps', () => {
    const t = fs.readFileSync(path.join(ROOT, 'templates', 'phases', 'auditPlan.md'), 'utf8');
    assert.match(t, /\*\*Reproduce before you file\.\*\*/);
    assert.match(t, /marked `not reproduced` with the attempt/);
    const nums = [...t.matchAll(/^(\d+)\. /gm)].map(m => Number(m[1]));
    assert.deepEqual(nums, nums.map((_, i) => i + 1), `steps are 1..N without gaps or repeats: ${nums.join(',')}`);
  });
  it('SCHEMA.md states the retention rule and the transport ceilings', () => {
    const s = fs.readFileSync(path.join(ROOT, 'docs', 'integrations', 'SCHEMA.md'), 'utf8');
    assert.match(s, /approval-class events \(`approved`, `rejected`\) are retained past that cap/);
    assert.match(s, /`interactive`/);
    assert.match(s, /transport/i);
    assert.match(s, /PTY/);
  });
});
