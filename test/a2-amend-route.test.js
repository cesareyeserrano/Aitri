/**
 * WORKPLAN-1215 A2 — the amend route is safe and taught (2.2.0-rc.30).
 * Pins for what the Track A2 panel found and decided (docs/Aitri_Design_Notes/_TRACK-A-1215.md §8):
 *  (1) `complete 5` / `approve 5` refuse without `verifyPassed` — one predicate with `run-phase 5`
 *      (before: only run-phase checked; the in-place amend route sealed a deploy unverified)
 *  (2) a cascade-reset artifact that comes back DIFFERENT from its last approval leaves a marker
 *      (`cause: 'cascade'`) and `approve` shows RE-APPROVAL — before, the cascade's deletion of
 *      `artifactHashes` left `complete` with nothing to compare and the human approved blind
 *  (3) a byte-identical re-approval prints RE-CONFIRMATION with the FR delta and records
 *      `via: 'reconfirm'`; a first approval prints nothing of the kind
 *  (4) `complete` of an edited approved artifact on a SEALED root is gated like `run-phase`
 *      (non-TTY refuses, nothing mutates); `--check` and a non-sealed root are untouched
 *  (5) the ladder proposes `complete` for a cascade-reset phase that is byte-identical to its
 *      last approval, `run-phase` for one that changed
 *  (6) the taught route: two sanctioned routes in AGENTS.md / build.md / reconcile.md
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import path   from 'node:path';
import os     from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { saveConfig, loadConfig, hashArtifact, cascadeInvalidate, computeFrContentHashes } from '../lib/state.js';
import { deployVerifyGate, frDeltaSince, idMentions } from '../lib/requirements.js';
import { topNextAction } from '../lib/snapshot.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI  = path.join(ROOT, 'bin', 'aitri.js');
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'aitri-a2-')); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
function cli(dir, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  return { out: (r.stdout || '').toString() + (r.stderr || '').toString(), status: r.status };
}

const DESIGN = `# System Design

## Executive Summary
We build a Node service. Decision: REST over gRPC because clients are browsers.
Justification: simplicity and broad client support outweigh streaming needs.

## System Architecture
Three components: API gateway, service layer, datastore.
The gateway routes requests to the service, which reads/writes the datastore.
Each component is independently deployable.

## Data Model
Users(id, email), Sessions(id, user_id, token). Normalized to 3NF.
Indexes on Users.email and Sessions.token for lookup performance.

## API Design
POST /login returns a token. GET /dashboard returns the view.
POST /export returns CSV. All endpoints require a valid bearer token except /login.

## Implementation Approach
FR-001: Login. Method: bcrypt compare + signed JWT. I/O: {email,password} → {token}. Failure: 401 on mismatch.
FR-001 is the only requirement this design serves; FR-001 again for emphasis.

## Security Design
TLS 1.3 everywhere. Tokens are short-lived JWTs with rotation.
Input is validated at the gateway; output is escaped at the view layer.

## Performance & Scalability
p99 < 200ms target. Horizontal scaling behind a load balancer.
Cache hot reads in an in-memory layer with a short TTL.

## Deployment Architecture
Containerized service deployed behind a reverse proxy.
Rolling deploys with health checks gate each step.

## Risk Analysis
- Risk 1: token theft — mitigated by short TTL and rotation.
- Risk 2: datastore outage — mitigated by replicas and failover.

## Technical Risk Flags
None detected — the stack is well understood and the scope is bounded.
The team has shipped comparable services before.
`;
const reqs = (title = 'Login') => JSON.stringify({
  project_name: 'p', user_stories: [{ id: 'US-001', requirement_id: 'FR-001', acceptance_criteria: ['a'] }],
  functional_requirements: [{ id: 'FR-001', priority: 'MUST', title, description: 'd', type: 'functional', acceptance_criteria: ['ok'] }],
  non_functional_requirements: [],
});
const TRACE = JSON.stringify({
  project: 'p', version: '1.0.0', phases_completed: ['1', '2', '3', '4'], overall_status: 'compliant',
  requirement_compliance: [{ id: 'FR-001', level: 'complete', evidence: 'e', tc_ids: [] }],
});

function seed(dir, cfg, files = {}) {
  fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'spec', f), c);
  saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.30', artifactsDir: 'spec', ...cfg });
}

// ── (1) phase-5 verify gate — one predicate, three callers ───────────────────────
describe('(1) complete 5 / approve 5 require verifyPassed (same predicate as run-phase 5)', () => {
  it('deployVerifyGate: null only on verifyPassed === true; scope tokens render in the remedy', () => {
    assert.equal(deployVerifyGate({ verifyPassed: true }), null);
    assert.match(deployVerifyGate({ verifyPassed: false }), /verify-run.*verify-complete/);
    assert.match(deployVerifyGate({}), /Phase 5 requires test verification first/);
    assert.match(deployVerifyGate({ verifyPassed: 'true' }), /verification first/, 'a string is not a verdict');
    assert.match(deployVerifyGate({}, { verb: 'feature ', arg: ' f1' }), /aitri feature verify-run f1/);
  });

  it('complete 5 refuses on an unverified tree and records nothing; --check still validates the shape', () => {
    const dir = tmpDir();
    try {
      seed(dir, { currentPhase: 5, approvedPhases: [1, 2, 3, 4], completedPhases: [1, 2, 3, 4], verifyPassed: false },
        { '01_REQUIREMENTS.json': reqs(), '05_TRACEABILITY.json': TRACE });
      let r = cli(dir, 'complete', 'deploy');
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /Phase 5 requires test verification first/);
      assert.ok(!loadConfig(dir).completedPhases.includes(5), 'nothing recorded');
      r = cli(dir, 'complete', 'deploy', '--check');
      assert.equal(r.status, 0, `--check is a dry validation of the artifact and stays exempt: ${r.out}`);
    } finally { cleanup(dir); }
  });

  it('approve 5 refuses on an unverified tree even when phase 5 was already completed (the amend-route case)', () => {
    const dir = tmpDir();
    try {
      // Cascade-reset shape: 5 completed again after an upstream amend, verifyPassed cleared by the cascade.
      seed(dir, { currentPhase: 5, approvedPhases: [1, 2, 3, 4], completedPhases: [1, 2, 3, 4, 5], verifyPassed: false },
        { '01_REQUIREMENTS.json': reqs(), '05_TRACEABILITY.json': TRACE });
      const r = cli(dir, 'approve', 'deploy');
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /Phase 5 requires test verification first/);
      assert.ok(!loadConfig(dir).approvedPhases.includes(5), 'the release was not sealed');
    } finally { cleanup(dir); }
  });
});

// ── (2) cascade-reset artifact that CHANGED → marker + RE-APPROVAL ───────────────
describe('(2) a cascade-reset artifact that differs from its last approval is not approved blind', () => {
  it('complete leaves cause:"cascade"; approve prints RE-APPROVAL naming the upstream reset', () => {
    const dir = tmpDir();
    try {
      const cfg = {
        currentPhase: 2, approvedPhases: [1, 2], completedPhases: [1, 2],
        artifactHashes: { '1': hashArtifact(reqs()), '2': hashArtifact(DESIGN) },
        lastApprovedHashes: { '1': hashArtifact(reqs()), '2': hashArtifact(DESIGN) },
      };
      cascadeInvalidate(cfg, 1);                       // as a re-approval of 1 does
      assert.equal(cfg.artifactHashes['2'], undefined, 'precondition: the cascade deleted the hash');
      seed(dir, cfg, { '01_REQUIREMENTS.json': reqs(), '02_SYSTEM_DESIGN.md': DESIGN + '\n## Addendum\nNow with gRPC.\n' });
      let r = cli(dir, 'complete', 'architecture');
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /DIFFERS from the version last approved/);
      const c = loadConfig(dir);
      assert.equal(c.reapprovalPending?.['2']?.cause, 'cascade');
      assert.equal(c.reapprovalPending['2'].prevHash, hashArtifact(DESIGN));
      r = cli(dir, 'approve', 'architecture');
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /RE-APPROVAL — 02_SYSTEM_DESIGN\.md was reset by an upstream change and DIFFERS/);
      assert.ok(!/RE-CONFIRMATION/.test(r.out), 'a changed artifact is not a re-confirmation');
      const after = loadConfig(dir);
      assert.equal(after.reapprovalPending, undefined, 'marker consumed');
      assert.ok(after.events.some(e => e.event === 'approved' && String(e.phase) === '2' && e.afterEdit === true));
    } finally { cleanup(dir); }
  });
  it('ADVERSARIAL PIN: the sanctioned run-phase re-derivation is NOT read as a hand edit — no RE-APPROVAL, no drift record', () => {
    const dir = tmpDir();
    try {
      const cfg = {
        currentPhase: 2, approvedPhases: [1, 2], completedPhases: [1, 2],
        artifactHashes: { '1': hashArtifact(reqs()), '2': hashArtifact(DESIGN) },
        lastApprovedHashes: { '1': hashArtifact(reqs()), '2': hashArtifact(DESIGN) },
      };
      cascadeInvalidate(cfg, 1);
      seed(dir, cfg, { '01_REQUIREMENTS.json': reqs(), '02_SYSTEM_DESIGN.md': DESIGN });
      let r = cli(dir, 'run-phase', 'architecture');                     // sanctioned re-derivation
      assert.equal(r.status, 0, r.out.slice(-400));
      const m = loadConfig(dir).reapprovalPending?.['2'];
      assert.equal(m?.cause, 'rederive'); assert.equal(m.prevHash, hashArtifact(DESIGN)); assert.equal(m.newHash, null);
      fs.writeFileSync(path.join(dir, 'spec', '02_SYSTEM_DESIGN.md'), DESIGN + '\n## Addendum\nregenerated against the new FRs.\n');
      r = cli(dir, 'complete', 'architecture');
      assert.equal(r.status, 0, r.out);
      assert.ok(!/DIFFERS from the version last approved/.test(r.out), 'a regeneration is expected to differ');
      assert.equal(loadConfig(dir).reapprovalPending['2'].cause, 'rederive', 'complete keeps the cause');
      r = cli(dir, 'approve', 'architecture');
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /was re-derived after an upstream change and differs from the version last approved \(expected/);
      assert.ok(!/RE-APPROVAL|RE-CONFIRMATION|```diff/.test(r.out), 'no re-approval block, no diff dump');
      const c = loadConfig(dir);
      assert.equal(c.reapprovalPending, undefined);
      assert.ok(!(c.driftReapprovals || []).some(e => String(e.phase) === '2'), 'not a drift re-approval');
      const ev = [...c.events].reverse().find(e => e.event === 'approved' && String(e.phase) === '2');
      assert.equal(ev.afterEdit, undefined); assert.equal(ev.afterDrift, undefined);
      assert.ok(!/Re-approved after drift/.test(cli(dir, 'status').out), 'status prints no false drift warning');
    } finally { cleanup(dir); }
  });
  it('ADVERSARIAL PIN: a re-derivation that comes back byte-identical clears the rederive marker and gets RE-CONFIRMATION', () => {
    const dir = tmpDir();
    try {
      const cfg = {
        currentPhase: 2, approvedPhases: [1, 2], completedPhases: [1, 2],
        artifactHashes: { '1': hashArtifact(reqs()), '2': hashArtifact(DESIGN) },
        lastApprovedHashes: { '1': hashArtifact(reqs()), '2': hashArtifact(DESIGN) },
      };
      cascadeInvalidate(cfg, 1);
      seed(dir, cfg, { '01_REQUIREMENTS.json': reqs(), '02_SYSTEM_DESIGN.md': DESIGN });
      assert.equal(cli(dir, 'run-phase', 'architecture').status, 0);
      let r = cli(dir, 'complete', 'architecture');                       // unchanged bytes
      assert.match(r.out, /byte-identical to the version last approved/);
      assert.equal(loadConfig(dir).reapprovalPending, undefined, 'identical regeneration clears the marker');
      r = cli(dir, 'approve', 'architecture');
      assert.match(r.out, /RE-CONFIRMATION/);
    } finally { cleanup(dir); }
  });
});

// ── (3) byte-identical re-approval → RE-CONFIRMATION with the FR delta ──────────
describe('(3) a byte-identical re-approval is informed, and recorded as such', () => {
  it('prints the FR delta since that approval with mention counts, records via:"reconfirm"', () => {
    const dir = tmpDir();
    try {
      const oldReqs = JSON.parse(reqs('Login'));
      const cfg = {
        currentPhase: 2, approvedPhases: [1, 2], completedPhases: [1, 2],
        artifactHashes: { '1': hashArtifact(reqs('Login')), '2': hashArtifact(DESIGN) },
        lastApprovedHashes: { '1': hashArtifact(reqs('Login')), '2': hashArtifact(DESIGN) },
        frSnapshots: { '2': ['FR-001'] },
        frContentSnapshots: { '2': computeFrContentHashes(oldReqs) },
      };
      cascadeInvalidate(cfg, 1);
      // Phase 1 re-approved with a MODIFIED FR-001 (title changed); 2 comes back identical.
      cfg.approvedPhases = [1]; cfg.completedPhases = [1];
      cfg.artifactHashes['1'] = hashArtifact(reqs('Sign in'));
      seed(dir, cfg, { '01_REQUIREMENTS.json': reqs('Sign in'), '02_SYSTEM_DESIGN.md': DESIGN });
      let r = cli(dir, 'complete', 'architecture');
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /byte-identical to the version last approved/);
      r = cli(dir, 'approve', 'architecture');
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /RE-CONFIRMATION — 02_SYSTEM_DESIGN\.md is byte-identical/);
      const mentions = idMentions(DESIGN, ['FR-001'])['FR-001'];
      assert.ok(mentions >= 3, `fixture mentions FR-001 ${mentions}×`);
      assert.match(r.out, new RegExp(`~ modified since then: FR-001 \\(mentioned here ×${mentions}\\)`));
      const c = loadConfig(dir);
      const ev = [...c.events].reverse().find(e => e.event === 'approved' && String(e.phase) === '2');
      assert.equal(ev.via, 'reconfirm');
      assert.ok(!Array.isArray(c.driftReapprovals) || !c.driftReapprovals.some(e => String(e.phase) === '2'),
        'a re-confirmation is not a drift re-approval (status would print a false drift warning)');
    } finally { cleanup(dir); }
  });

  it('frDeltaSince: null without a snapshot; names added/removed/modified; idMentions does not match prefixes', () => {
    assert.equal(frDeltaSince({}, 2, JSON.parse(reqs())), null);
    const cfg = { frSnapshots: { '2': ['FR-001', 'FR-009'] }, frContentSnapshots: { '2': computeFrContentHashes(JSON.parse(reqs('Login'))) } };
    const cur = JSON.parse(reqs('Sign in')); cur.functional_requirements.push({ id: 'FR-002', priority: 'MUST', title: 'x', description: 'd', type: 'functional', acceptance_criteria: ['a'] });
    const d = frDeltaSince(cfg, 2, cur, computeFrContentHashes);
    assert.deepEqual(d, { added: ['FR-002'], removed: ['FR-009'], modified: ['FR-001'], contentKnown: true, any: true });
    assert.deepEqual(idMentions('FR-001 FR-0010 FR-001x FR-001.', ['FR-001']), { 'FR-001': 2 });
  });

  it('a FIRST approval of a phase prints no RE-CONFIRMATION and no via', () => {
    const dir = tmpDir();
    try {
      seed(dir, { currentPhase: 2, approvedPhases: [1], completedPhases: [1, 2], artifactHashes: { '1': hashArtifact(reqs()) } },
        { '01_REQUIREMENTS.json': reqs(), '02_SYSTEM_DESIGN.md': DESIGN });
      const r = cli(dir, 'approve', 'architecture');
      assert.equal(r.status, 0, r.out);
      assert.ok(!/RE-CONFIRMATION|RE-APPROVAL/.test(r.out), r.out);
      const ev = [...loadConfig(dir).events].reverse().find(e => e.event === 'approved' && String(e.phase) === '2');
      assert.equal(ev.via, undefined);
    } finally { cleanup(dir); }
  });
});

// ── (4) sealed-root guard on complete ─────────────────────────────────────────────
describe('(4) complete of an edited approved artifact on a SEALED root is gated like run-phase', () => {
  // Phase 2's artifact is used because its validator has no root floors (phase 1 needs 5/3/3).
  const sealed = () => ({
    currentPhase: 5, approvedPhases: [1, 2, 3, 4, 5], completedPhases: [1, 2, 3, 4, 5], verifyPassed: true,
    artifactHashes: { '2': hashArtifact(DESIGN) }, lastApprovedHashes: { '2': hashArtifact(DESIGN) },
  });
  const EDITED = DESIGN + '\n## Addendum\nNow with gRPC.\n';
  it('non-TTY refuses before any mutation and names both routes (feature init / a human in the terminal)', () => {
    const dir = tmpDir();
    try {
      seed(dir, sealed(), { '01_REQUIREMENTS.json': reqs(), '02_SYSTEM_DESIGN.md': EDITED });
      const before = JSON.stringify(loadConfig(dir).approvedPhases);
      const r = cli(dir, 'complete', 'architecture');
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /Pipeline is complete — all phases are approved/);
      assert.match(r.out, /cascade-invalidate tests, build, deploy, review/);
      assert.match(r.out, /aitri feature init/);
      assert.match(r.out, /a human runs 'aitri complete architecture'/);
      const c = loadConfig(dir);
      assert.equal(JSON.stringify(c.approvedPhases), before, 'no approval withdrawn');
      assert.equal(c.reapprovalPending, undefined, 'no marker');
      assert.ok(!(c.events || []).some(e => e.event === 'completed' && String(e.phase) === '2'), 'no completed event');
    } finally { cleanup(dir); }
  });
  it('--check stays a dry validation; an UNCHANGED artifact on a sealed root completes as before', () => {
    const dir = tmpDir();
    try {
      seed(dir, sealed(), { '01_REQUIREMENTS.json': reqs(), '02_SYSTEM_DESIGN.md': EDITED });
      const chk = cli(dir, 'complete', 'architecture', '--check');
      assert.equal(chk.status, 0, chk.out);
      fs.writeFileSync(path.join(dir, 'spec', '02_SYSTEM_DESIGN.md'), DESIGN);   // back to the approved bytes
      const r = cli(dir, 'complete', 'architecture');
      assert.equal(r.status, 0, r.out);
      assert.deepEqual(loadConfig(dir).approvedPhases, [1, 2, 3, 4, 5], 'idempotent re-complete keeps the seal');
    } finally { cleanup(dir); }
  });
  it('ADVERSARIAL PIN: parity with run-phase — an edited approved discovery (empty cascade) on a sealed root completes non-TTY', () => {
    const dir = tmpDir();
    try {
      const DISC = '# Discovery\n\n## Problem\nx\n\n## Users\nu\n\n## Success Criteria\ns\n\n## Out of Scope\no\n\n## Discovery Confidence\nConfidence: high\nHandoff decision: ready\nEvidence gaps: none\n';
      seed(dir, { ...sealed(), approvedPhases: ['discovery', 1, 2, 3, 4, 5], completedPhases: ['discovery', 1, 2, 3, 4, 5],
        artifactHashes: { '2': hashArtifact(DESIGN), discovery: hashArtifact(DISC) } },
        { '01_REQUIREMENTS.json': reqs(), '02_SYSTEM_DESIGN.md': DESIGN, '00_DISCOVERY.md': DISC + 'edited\n' });
      const r = cli(dir, 'complete', 'discovery');
      assert.equal(r.status, 0, r.out);                       // not vacuous: the validator accepted the artifact
      assert.match(r.out, /approval withdrawn/);               // and the ungated path ran to its end
      assert.ok(!/Pipeline is complete — all phases are approved/.test(r.out), `discovery has no cascade and must not be gated here: ${r.out}`);
    } finally { cleanup(dir); }
  });
  it('a NON-sealed root is untouched: the edit withdraws the approval and cascades, non-TTY', () => {
    const dir = tmpDir();
    try {
      seed(dir, { currentPhase: 2, approvedPhases: [1, 2], completedPhases: [1, 2], artifactHashes: { '1': hashArtifact(reqs()), '2': hashArtifact(DESIGN) } },
        { '01_REQUIREMENTS.json': reqs(), '02_SYSTEM_DESIGN.md': EDITED });
      const r = cli(dir, 'complete', 'architecture');
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /approval withdrawn/);
      assert.deepEqual(loadConfig(dir).approvedPhases, [1]);
    } finally { cleanup(dir); }
  });
});

// ── (5) ladder: identical reset phase → complete; changed → run-phase ─────────────
describe('(5) the next-action ladder tells a byte-identical reset phase from a changed one', () => {
  function cascadedTo2(dir, designOnDisk) {
    const cfg = {
      currentPhase: 2, approvedPhases: [1, 2], completedPhases: [1, 2],
      artifactHashes: { '1': hashArtifact(reqs()), '2': hashArtifact(DESIGN) },
      lastApprovedHashes: { '1': hashArtifact(reqs()), '2': hashArtifact(DESIGN) },
    };
    cascadeInvalidate(cfg, 1);
    cfg.approvedPhases = [1]; cfg.completedPhases = [1];
    seed(dir, cfg, { '01_REQUIREMENTS.json': reqs(), '02_SYSTEM_DESIGN.md': designOnDisk });
  }
  it('identical on disk → complete (reason names the FR delta at approve)', () => {
    const dir = tmpDir();
    try {
      cascadedTo2(dir, DESIGN);
      const next = topNextAction(dir);
      assert.match(next.command, /complete architecture/);
      assert.match(next.reason, /byte-identical to its last approved version/);
    } finally { cleanup(dir); }
  });
  it('changed on disk → run-phase (C5b unchanged); no lastApprovedHashes (pre-rc.29) → run-phase too', () => {
    const dir = tmpDir();
    try {
      cascadedTo2(dir, DESIGN + '\nchanged\n');
      assert.match(topNextAction(dir).command, /run-phase architecture/);
      const c = loadConfig(dir); delete c.lastApprovedHashes;
      fs.writeFileSync(path.join(dir, 'spec', '02_SYSTEM_DESIGN.md'), DESIGN); saveConfig(dir, c);
      assert.match(topNextAction(dir).command, /run-phase architecture/, 'never a false "identical" without the approved hash');
    } finally { cleanup(dir); }
  });
});

// ── (6) the taught route ──────────────────────────────────────────────────────────
describe('(6) guidance: two sanctioned routes, neither skips verification', () => {
  const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  it('AGENTS.md teaches both routes and the RE-CONFIRMATION relay', () => {
    const t = read('templates/AGENTS.md');
    assert.match(t, /Two sanctioned routes, same gates/);
    assert.match(t, /amend in place/);
    assert.match(t, /`complete 5` \/ `approve 5` refuse until `verify-complete` passes/);
    assert.match(t, /RE-CONFIRMATION/);
    assert.ok(!/each must be re-derived \(run-phase → complete → approve\)/.test(t), 'the re-derive-only sentence is gone');
  });
  it('reconcile.md routes fr-change to both routes; build.md no longer says every phase re-runs', () => {
    assert.match(read('templates/phases/reconcile.md'), /\*amend in place\*/);
    assert.match(read('templates/phases/reconcile.md'), /Neither route skips verification/);
    assert.ok(!/each phase re-runs\/re-approves/.test(read('templates/phases/build.md')));
  });
});
