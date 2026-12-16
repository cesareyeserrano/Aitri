/**
 * WORKPLAN-1215 A1 — proportional change, additive slice (2.2.0-rc.29):
 *  (1) an approved artifact edited in place and re-completed leaves `reapprovalPending[phase]`;
 *      `approve` then shows the diff (the drift path already did; this path re-stamped the hash
 *      and left the human blind — FB-SCOPE-CHANGE-0914 gap, lab 3) and clears the marker
 *  (2) `lastApprovedHashes[phase]` is stamped at approve and SURVIVES the cascade; `complete` on a
 *      cascaded artifact that is byte-identical to its last approval says so
 *  (3) a `run-phase` re-derivation clears the marker; a cascade clears it for downstream phases
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import path   from 'node:path';
import os     from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { saveConfig, loadConfig, hashArtifact, cascadeInvalidate, markReapprovalPending, stampLastApprovedHash } from '../lib/state.js';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'aitri.js');
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'aitri-a1-')); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
function cli(dir, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  return { out: (r.stdout || '').toString() + (r.stderr || '').toString(), status: r.status };
}
function git(dir, ...args) { return execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); }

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
const REQS = JSON.stringify({
  project_name: 'p', user_stories: [{ id: 'US-001', requirement_id: 'FR-001', acceptance_criteria: ['a'] }],
  functional_requirements: [{ id: 'FR-001', priority: 'MUST', title: 'Login', description: 'd', type: 'functional', acceptance_criteria: ['ok'] }],
  non_functional_requirements: [],
});

function seed(dir, { approved = [1, 2], completed = [1, 2] } = {}) {
  fs.mkdirSync(path.join(dir, 'spec'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'spec', '01_REQUIREMENTS.json'), REQS);
  fs.writeFileSync(path.join(dir, 'spec', '02_SYSTEM_DESIGN.md'), DESIGN);
  saveConfig(dir, {
    projectName: 'p', aitriVersion: '2.2.0-rc.29', artifactsDir: 'spec', currentPhase: 2,
    approvedPhases: approved, completedPhases: completed,
    artifactHashes: { '1': hashArtifact(REQS), '2': hashArtifact(DESIGN) },
    lastApprovedHashes: { '1': hashArtifact(REQS), '2': hashArtifact(DESIGN) },
  });
}

describe('(1) edit in place → complete → approve: the human sees the diff', () => {
  it('complete leaves the marker; approve prints RE-APPROVAL with the git diff and clears it', () => {
    const dir = tmpDir();
    try {
      seed(dir);
      git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 't@t'); git(dir, 'config', 'user.name', 't'); git(dir, 'config', 'commit.gpgsign', 'false');
      fs.writeFileSync(path.join(dir, '.gitignore'), '.aitri.local\n');
      git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'approved state');
      fs.writeFileSync(path.join(dir, 'spec', '02_SYSTEM_DESIGN.md'), DESIGN + '\n## Addendum\nSWITCH_TO_GRPC_MARKER after approval.\n');

      let r = cli(dir, 'complete', 'architecture');
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /approval withdrawn/);
      const c1 = loadConfig(dir);
      assert.ok(c1.reapprovalPending?.['2'], 'marker set for phase 2');
      assert.equal(c1.reapprovalPending['2'].prevHash, hashArtifact(DESIGN));
      assert.ok(!c1.approvedPhases.includes(2));

      r = cli(dir, 'approve', 'architecture');
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /RE-APPROVAL — 02_SYSTEM_DESIGN\.md was edited in place and re-completed/);
      assert.match(r.out, /\+.*SWITCH_TO_GRPC_MARKER/, 'the diff is shown, not just announced');
      const c2 = loadConfig(dir);
      assert.equal(c2.reapprovalPending, undefined, 'marker consumed');
      assert.ok(c2.approvedPhases.includes(2));
      const rec = (c2.driftReapprovals || []).find(e => String(e.phase) === '2');
      assert.equal(rec?.via, 'complete', 'the complete-path re-approval is recorded like a drift one (adversarial pass)');
      const ev = (c2.events || []).filter(e => e.event === 'approved').pop();
      assert.equal(ev?.afterEdit, true);
      assert.equal(c2.lastApprovedHashes['2'], hashArtifact(fs.readFileSync(path.join(dir, 'spec', '02_SYSTEM_DESIGN.md'), 'utf8')), 'last-approved hash follows the new approval');
    } finally { cleanup(dir); }
  });

  it('a plain approve (no in-place edit) prints no RE-APPROVAL block', () => {
    const dir = tmpDir();
    try {
      seed(dir, { approved: [1], completed: [1, 2] });
      const r = cli(dir, 'approve', 'architecture');
      assert.equal(r.status, 0, r.out);
      assert.doesNotMatch(r.out, /RE-APPROVAL/);
    } finally { cleanup(dir); }
  });
});

describe('(2) lastApprovedHashes survives the cascade; complete names an unchanged artifact', () => {
  it('cascadeInvalidate deletes artifactHashes but keeps lastApprovedHashes', () => {
    const config = { approvedPhases: [1, 2, 3], completedPhases: [1, 2, 3], artifactHashes: { '2': 'h2', '3': 'h3' }, lastApprovedHashes: { '2': 'h2', '3': 'h3' }, reapprovalPending: { '3': { at: 'x' } } };
    cascadeInvalidate(config, 1);
    assert.equal(config.artifactHashes['2'], undefined);
    assert.deepEqual(config.lastApprovedHashes, { '2': 'h2', '3': 'h3' });
    assert.equal(config.reapprovalPending, undefined, 'a cascaded phase will be re-derived — its marker is moot');
  });

  it('complete on a cascaded, byte-identical artifact says "byte-identical to the version last approved"', () => {
    const dir = tmpDir();
    try {
      seed(dir, { approved: [1], completed: [1] });                 // phase 2 reset by a cascade…
      const c = loadConfig(dir); c.cascadedPhases = ['2']; delete c.artifactHashes['2']; saveConfig(dir, c);
      let r = cli(dir, 'complete', 'architecture');                // …and re-derived identically
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /byte-identical to the version last approved/);
      assert.match(r.out, /aitri approve architecture/);
      // a changed re-derivation says nothing of the sort
      const c2 = loadConfig(dir); c2.cascadedPhases = ['2']; c2.completedPhases = [1]; saveConfig(dir, c2);
      fs.writeFileSync(path.join(dir, 'spec', '02_SYSTEM_DESIGN.md'), DESIGN + '\n## Addendum\nchanged by the upstream decision.\n');
      r = cli(dir, 'complete', 'architecture');
      assert.equal(r.status, 0, r.out);
      assert.doesNotMatch(r.out, /byte-identical/);
    } finally { cleanup(dir); }
  });
});

describe('(3) run-phase re-derivation clears the marker', () => {
  it('a genuine re-derivation drops reapprovalPending; an idempotent re-read (unchanged artifact) is a READ and keeps it', () => {
    const dir = tmpDir();
    try {
      seed(dir, { approved: [1], completed: [1, 2] });
      const c = loadConfig(dir); markReapprovalPending(c, 2, { prevHash: 'a', newHash: 'b' }); saveConfig(dir, c);
      let r = cli(dir, 'run-phase', 'architecture');                       // artifact unchanged → re-printed briefing only
      assert.equal(r.status, 0, r.out.slice(-500));
      assert.match(r.out, /re-printed the briefing without resetting its state/);
      assert.ok(loadConfig(dir).reapprovalPending?.['2'], 'a read does not consume the marker');
      fs.writeFileSync(path.join(dir, 'spec', '02_SYSTEM_DESIGN.md'), DESIGN + '\n## Addendum\nre-derived.\n');   // genuine re-do
      r = cli(dir, 'run-phase', 'architecture');
      assert.equal(r.status, 0, r.out.slice(-500));
      // rc.30: the in-place-edit marker is superseded by a `rederive` one (the phase had a last
      // approved hash), so `complete`/`approve` tell a sanctioned re-derivation from a hand edit.
      const m = loadConfig(dir).reapprovalPending?.['2'];
      assert.equal(m?.cause, 'rederive', 're-deriving supersedes the in-place-edit marker with a rederive marker');
      assert.equal(m.prevHash, hashArtifact(DESIGN));
      assert.equal(m.newHash, null);
    } finally { cleanup(dir); }
  });
});


describe('adversarial-pass pins — revert, no-git note, rehash', () => {
  it('edit → complete → revert → complete → approve: says "byte-identical", not "review what changed", and records nothing', () => {
    const dir = tmpDir();
    try {
      seed(dir);
      fs.writeFileSync(path.join(dir, 'spec', '02_SYSTEM_DESIGN.md'), DESIGN + '\n## Addendum\ntemporary.\n');
      let r = cli(dir, 'complete', 'architecture'); assert.equal(r.status, 0, r.out);
      fs.writeFileSync(path.join(dir, 'spec', '02_SYSTEM_DESIGN.md'), DESIGN);          // revert
      r = cli(dir, 'complete', 'architecture'); assert.equal(r.status, 0, r.out);
      assert.equal(loadConfig(dir).reapprovalPending, undefined, 'a revert to the approved content drops the marker at complete');
      r = cli(dir, 'approve', 'architecture'); assert.equal(r.status, 0, r.out);
      assert.doesNotMatch(r.out, /RE-APPROVAL/);
      assert.ok(!(loadConfig(dir).driftReapprovals || []).length, 'nothing to record — nothing changed');
    } finally { cleanup(dir); }
  });

  it('no git repository: the no-diff note says so instead of claiming the edit is committed', () => {
    const dir = tmpDir();
    try {
      seed(dir);
      fs.writeFileSync(path.join(dir, 'spec', '02_SYSTEM_DESIGN.md'), DESIGN + '\n## Addendum\nno git here.\n');
      let r = cli(dir, 'complete', 'architecture'); assert.equal(r.status, 0, r.out);
      r = cli(dir, 'approve', 'architecture'); assert.equal(r.status, 0, r.out);
      assert.match(r.out, /RE-APPROVAL/);
      assert.match(r.out, /no git repository — review the artifact with --show/);
      assert.doesNotMatch(r.out, /already committed/);
      assert.match(r.out, /approved hash [0-9a-f]{12} → current [0-9a-f]{12}/, 'the hashes the marker stores are shown');
    } finally { cleanup(dir); }
  });

  it('rehash stamps lastApprovedHashes too (the human declared this the approved content) — TTY simulated in a child', () => {
    const dir = tmpDir();
    try {
      seed(dir, { approved: [1, 2], completed: [1, 2] });
      const edited = DESIGN + '\n## Addendum\nbookkeeping drift.\n';
      fs.writeFileSync(path.join(dir, 'spec', '02_SYSTEM_DESIGN.md'), edited);
      const c = loadConfig(dir); stampLastApprovedHash(c, 2, 'stale'); saveConfig(dir, c);
      // rehash refuses unless git shows the artifact committed (it accepts bookkeeping drift, not edits)
      git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 't@t'); git(dir, 'config', 'user.name', 't'); git(dir, 'config', 'commit.gpgsign', 'false');
      fs.writeFileSync(path.join(dir, '.gitignore'), '.aitri.local\n');
      git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'committed edit, stale hash');
      // Same pattern as test/commands/rehash.test.js: only process.stdin.isTTY is simulated; the
      // dispatcher, the gates and the stdin read are production code reading a real pipe.
      const BIN_URL = new URL('../bin/aitri.js', import.meta.url).href;
      const prelude = `process.stdin.isTTY = true; await import(${JSON.stringify(BIN_URL)});`;
      const out = execFileSync(process.execPath, ['--input-type=module', '-e', prelude, 'dummy', 'rehash', 'architecture'],
        { cwd: dir, input: 'y\n', encoding: 'utf8' });
      assert.match(out, /rehashed|Drift cleared/i);
      const after = loadConfig(dir);
      assert.equal(after.artifactHashes['2'], hashArtifact(edited));
      assert.equal(after.lastApprovedHashes['2'], hashArtifact(edited), 'rehash stamps the last-approved hash as well');
    } finally { cleanup(dir); }
  });
});
