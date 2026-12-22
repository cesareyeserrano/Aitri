/**
 * WORKPLAN-1215 D-batch, prompts/text half (2.2.0-rc.26) — pins for the lab defects that
 * live in templates, personas and CLI text (`FB-LAB-1209`):
 *
 *  D2  the discovery template no longer dictates `supersedes IDEA.md §X` (the line `approve 1`
 *      rejects), and `complete discovery` warns about a seed-file citation where the fix is cheap
 *  D10 `feature status` prints feature-scoped commands; `approve review` after deploy does not
 *      send the agent back into Phase 5; help names the review PHASE vs `aitri review`; the
 *      skipped-TC label says what to do instead of "no marker detected"
 *  D11 the no-build-step case of the @aitri-trace rule is named (template + persona)
 *  D12 the UX/build imperatives are conditional on the product having a visual layer
 *  deploy.md: a client-imposed constraint is a decision, not debt
 *  M4b parallel-branch merge guidance lives in templates/AGENTS.md (pinned in
 *      test/agent-instructions.test.js)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import path   from 'node:path';
import os     from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { saveConfig } from '../lib/state.js';
import { rescopeCommand } from '../lib/commands/status.js';
import { CONSTRAINTS as UX_CONSTRAINTS } from '../lib/personas/ux.js';
import { CONSTRAINTS as DEV_CONSTRAINTS } from '../lib/personas/developer.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI  = path.join(ROOT, 'bin', 'aitri.js');
const tpl  = (f) => fs.readFileSync(path.join(ROOT, 'templates', 'phases', f), 'utf8');

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'aitri-dbatch-text-')); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
function cli(dir, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  return { out: (r.stdout || '').toString() + (r.stderr || '').toString(), status: r.status };
}

const discovery = (resolutions) => `# Problem Definition

## Problem

Users track invoices in spreadsheets and miss late payments.

## Users

- Freelancer: wants to get paid on time

## Success Criteria

- Overdue invoices trigger a reminder within 24 hours

## Out of Scope

- Payroll

## Resolutions

${resolutions}

## Discovery Confidence
Confidence: high
Evidence gaps: none
Handoff decision: ready
`;

describe('D2 — the seed-file catch-22', () => {
  it('the discovery template says "the seed brief", not the literal file name, and explains why', () => {
    const t = tpl('phaseDiscovery.md');
    assert.match(t, /supersedes the seed brief §X/);
    assert.doesNotMatch(t, /supersedes IDEA\.md §X/);
    assert.match(t, /approve 1`? archives the seed/);
  });

  it('`complete discovery` warns when the artifact cites the seed file; silent when it does not', () => {
    const dir = tmpDir();
    try {
      fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
      saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.26', artifactsDir: 'spec', approvedPhases: [], completedPhases: [] });
      fs.writeFileSync(path.join(dir, 'IDEA.md'), '# Seed\n');   // the advisory fires only while the seed exists
      fs.writeFileSync(path.join(dir, 'spec', '00_DISCOVERY.md'), discovery('- reminders → email only → supersedes IDEA.md §3 (SMS dropped)'));
      let r = cli(dir, 'complete', 'discovery');
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /cites the seed file by name/);
      assert.match(r.out, /approve 1`? archives the seed/);

      fs.writeFileSync(path.join(dir, 'spec', '00_DISCOVERY.md'), discovery('- reminders → email only → supersedes the seed brief §3 (SMS dropped)'));
      // a sibling feature's own citation must not be attributed to the root artifact (adversarial pass)
      const fd = path.join(dir, 'features', 'f1');
      fs.mkdirSync(path.join(fd, 'spec'), { recursive: true });
      fs.writeFileSync(path.join(fd, 'spec', '00_DISCOVERY.md'), discovery('- x → y → supersedes IDEA.md §1'));
      r = cli(dir, 'complete', 'discovery');
      assert.equal(r.status, 0, r.out);
      assert.doesNotMatch(r.out, /cites the seed file by name/);
    } finally { cleanup(dir); }
  });
});

describe('D10 — CLI text', () => {
  it('rescopeCommand turns root rungs into feature-scoped ones and leaves project-level commands alone', () => {
    assert.equal(rescopeCommand('aitri complete 3', '/root', 'auth'), 'aitri feature complete auth 3');
    assert.equal(rescopeCommand('aitri verify-run', '/root', 'auth'), 'aitri feature verify-run auth');
    assert.equal(rescopeCommand('aitri tc verify', '/root', 'auth'), 'aitri feature tc auth verify', 'the name goes before the sub-verb');
    assert.equal(rescopeCommand('aitri reconcile --resolve', '/root', 'auth'), 'aitri reconcile --resolve', 'root-only command untouched');
    assert.equal(rescopeCommand('aitri audit', '/root', 'auth'), 'aitri audit', 'the P9 code audit is root-only — `feature audit <name>` without `requirements` is refused');
    assert.equal(rescopeCommand('aitri feature approve auth 1', '/root', 'auth'), 'aitri feature approve auth 1', 'already scoped');
    assert.equal(rescopeCommand('aitri complete 3', null, null), 'aitri complete 3', 'root scope: no-op');
  });

  it('`feature status <name>` prints feature-scoped next actions (text and --json)', () => {
    const dir = tmpDir();
    try {
      fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
      saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.26', artifactsDir: 'spec', approvedPhases: [], completedPhases: [] });
      const fd = path.join(dir, 'features', 'auth');
      fs.mkdirSync(path.join(fd, 'spec'), { recursive: true });
      saveConfig(fd, { projectName: 'auth', createdAt: new Date().toISOString(), artifactsDir: 'spec', currentPhase: 0, approvedPhases: [], completedPhases: [] });
      let r = cli(dir, 'feature', 'status', 'auth');
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /→ Next: aitri feature run-phase auth requirements/, r.out);
      // the phase table is rescoped too (an in-progress phase prints "Run: …")
      fs.writeFileSync(path.join(fd, 'spec', '01_REQUIREMENTS.json'), '{}');
      r = cli(dir, 'feature', 'status', 'auth');
      assert.match(r.out, /Run: aitri feature complete auth requirements/, r.out);
      assert.doesNotMatch(r.out, /Run: aitri complete requirements/);
      r = cli(dir, 'feature', 'status', 'auth', '--json');
      assert.equal(r.status, 0, r.out);
      const json = JSON.parse(r.out.slice(r.out.indexOf('{')));
      assert.ok(json.nextActions.every(a => !/^aitri (run-phase|complete|approve) /.test(a.command)), 'no unprefixed phase command leaks');
    } finally { cleanup(dir); }
  });

  it('help names the review PHASE and distinguishes `aitri review`; `feature audit` is listed', () => {
    const dir = tmpDir();
    try {
      const r = cli(dir, 'help', '--all');
      assert.match(r.out, /run-phase\/complete\/approve review, before verify-run/);
      assert.match(r.out, /'aitri review' = cross-artifact check, not this/);
      assert.match(r.out, /aitri feature audit\s+<name> requirements/, 'only the requirements audit exists at feature scope');
    assert.doesNotMatch(r.out, /feature audit\s+<name> \[plan/);
    } finally { cleanup(dir); }
  });

  it('`approve review` after Phase 5 is approved routes to status, not back into deploy', () => {
    const dir = tmpDir();
    try {
      fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
      saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.26', artifactsDir: 'spec',
        approvedPhases: [1, 2, 3, 4, 5], completedPhases: [1, 2, 3, 4, 5, 'review'], verifyPassed: true });
      fs.writeFileSync(path.join(dir, 'spec', '04_CODE_REVIEW.md'), '# Code Review\n\n## Verdict\nPASS\n\nReviewer: independent\n');
      const r = cli(dir, 'approve', 'review');
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /aitri status/);
      assert.doesNotMatch(r.out, /next action is:\s*\n\s*aitri run-phase deploy/);
    } finally { cleanup(dir); }
  });
});

describe('D11 / D12 / deploy — prompt and persona content pins', () => {
  it('@aitri-trace: the no-build-step case is named in the template and the persona', () => {
    assert.match(tpl('build.md'), /When the source IS the served asset and there is no build step/);
    assert.match(DEV_CONSTRAINTS, /when there is NO build step keep the traces in test names/);
  });

  it('UX imperatives are conditional on a visual layer; developer does not add a layout the spec rules out', () => {
    assert.match(UX_CONSTRAINTS, /Define Design Tokens whenever the product has a visual layer/);
    assert.match(UX_CONSTRAINTS, /keep the .## Design Tokens. heading \(the validator requires it\)/, 'the exemption must not dictate a shape complete ux refuses (same class as D2)');
    assert.match(UX_CONSTRAINTS, /Not applicable — per <NFR-id or the quoted constraint>/);
    assert.match(UX_CONSTRAINTS, /silence about visuals is NOT an exemption/);
    assert.doesNotMatch(UX_CONSTRAINTS, /Always define Design Tokens — every product has a visual layer/);
    assert.match(UX_CONSTRAINTS, /the states that APPLY to it/);
    assert.match(DEV_CONSTRAINTS, /when a UX spec or visual requirement exists/);
    assert.match(DEV_CONSTRAINTS, /plain functional output IS the requirement/);
    assert.match(tpl('phaseUX.md'), /required whenever the product has a visual layer/);
    assert.doesNotMatch(tpl('phaseUX.md'), /\*\*always required\*\*/);
  });

  it('deploy.md: a client-imposed constraint is a decision, not debt', () => {
    assert.match(tpl('deploy.md'), /A constraint the CLIENT imposed .* is a DECISION recorded in the requirements, not technical debt/);
  });
});
