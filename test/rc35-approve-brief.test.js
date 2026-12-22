/**
 * 2.2.0-rc.35 — APPROVE-READ-1218 + FEATURE-BASELINE-1218 (T-Ledger field validation).
 * Pins:
 *  (1) the last block before the y/N is a 1-3 line brief: what changed, what to look at, what y does
 *  (2) a terminal approval ends with a line saying it was saved; a cancelled one says nothing was
 *  (3) re-running approve on an approved, unchanged phase says so and names what it would reset
 *  (4) feature scope never advises `aitri reconcile` from the feature's own baseline; root still does
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs   from 'node:fs';
import path from 'node:path';
import os   from 'node:os';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hashArtifact, loadConfig, saveConfig } from '../lib/state.js';
import { approvalBrief, attention, readDiff } from '../lib/approve-brief.js';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'aitri.js');
const BIN_URL = new URL('../bin/aitri.js', import.meta.url).href;
const tmpDir  = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aitri-rc35-'));
const cleanup = (d) => fs.rmSync(d, { recursive: true, force: true });
const write = (dir, rel, c) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); };
const git = (dir, ...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a],
  { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
// Only process.stdin.isTTY is simulated (same pattern as rehash.test.js).
function tty(dir, input, ...args) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e',
    `process.stdin.isTTY = true; await import(${JSON.stringify(BIN_URL)});`, 'dummy', ...args], { cwd: dir, input, encoding: 'utf8' });
  return { out: r.stdout, err: r.stderr, status: r.status };
}
const agent = (dir, ...args) => {
  const r = spawnSync(process.execPath, [BIN, ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
  return { out: r.stdout + r.stderr, status: r.status };
};

const DESIGN = '# Design\n\n## Executive Summary\n\nThe panel says «Password updated» on success.\n\n## Data Model\n\nNone.\n';
function project({ edited = false, approved = [1, 2, 3], reapproval = false } = {}) {
  const dir = tmpDir();
  git(dir, 'init', '-q');
  write(dir, 'spec/01_REQUIREMENTS.json', JSON.stringify({ functional_requirements: [{ id: 'FR-001', title: 'Reset', priority: 'MUST' }] }));
  write(dir, 'spec/02_SYSTEM_DESIGN.md', DESIGN);
  write(dir, 'spec/03_TEST_CASES.json', JSON.stringify({ test_cases: [] }));
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'base');
  if (edited) write(dir, 'spec/02_SYSTEM_DESIGN.md', DESIGN.replace('updated', 'changed'));
  const h = (f) => hashArtifact(fs.readFileSync(path.join(dir, 'spec', f), 'utf8'));
  saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.35', artifactsDir: 'spec', currentPhase: 2,
    approvedPhases: approved, completedPhases: [1, 2, 3],
    artifactHashes: { '1': h('01_REQUIREMENTS.json'), ...(approved.includes(2) ? { '2': hashArtifact(DESIGN) } : {}), '3': h('03_TEST_CASES.json') },
    ...(reapproval ? { lastApprovedHashes: { '2': hashArtifact(DESIGN) }, reapprovalPending: { '2': { prevHash: hashArtifact(DESIGN), cause: 'edit' } } } : {}) });
  return dir;
}
/** Text between the last IN SHORT and the prompt's question mark. */
const lastBrief = (out) => out.slice(out.lastIndexOf('IN SHORT'), out.lastIndexOf('(y/N)'));

describe('(1) the brief is the last block before the prompt', () => {
  it('an edited artifact: the replaced words and what y does, then the question, nothing else', () => {
    const dir = project({ edited: true, approved: [1], reapproval: true });
    try {
      const { out, status } = tty(dir, 'y\n', 'approve', 'architecture');
      assert.equal(status, 0, out);
      const b = lastBrief(out).trimEnd().split('\n').filter(l => l.trim());
      assert.equal(b.length, 4, b.join('\n'));          // heading, change, y, question
      assert.match(b[1], /02_SYSTEM_DESIGN\.md CHANGED since its last approval — \+1\/−1 line\(s\): "Password updated" → "Password changed"$/);
      assert.match(b[2], /y = approves architecture\. +Any other answer saves nothing\./);
      assert.match(b[3], /Have you reviewed/);
    } finally { cleanup(dir); }
  });

  it('says so when the diff is measured from a commit that is not the approved version', () => {
    const dir = project({ edited: true, approved: [1], reapproval: true });
    try {
      const c = loadConfig(dir); c.reapprovalPending['2'].prevHash = 'other'; saveConfig(dir, c);
      assert.match(lastBrief(tty(dir, 'y\n', 'approve', 'architecture').out), /measured from the last commit: earlier changes are NOT counted here/);
    } finally { cleanup(dir); }
  });

  it('a drift approval shows it before BOTH prompts, with the phases it resets', () => {
    const dir = project({ edited: true });
    try {
      const { out } = tty(dir, 'n\n', 'approve', 'architecture');
      assert.match(lastBrief(out), /CHANGED since its last approval[\s\S]*RESETS tests, to be approved again/);
      assert.match(out, /One more confirmation follows/);
    } finally { cleanup(dir); }
  });

  it('a byte-identical re-approval says nothing changed; agent mode prints the brief without a y line', () => {
    const dir = project({ approved: [1] });
    try {
      const c = loadConfig(dir); c.lastApprovedHashes = { '2': hashArtifact(DESIGN) }; saveConfig(dir, c);
      const { out, status } = agent(dir, 'approve', 'architecture');
      assert.equal(status, 0, out);
      assert.match(out, /IN SHORT\n  02_SYSTEM_DESIGN\.md has NOT changed since its last approval\./);
      assert.ok(!/y = approves/.test(out));
      assert.ok(!/✅ DONE/.test(out), 'agent mode never claims a human approval');
    } finally { cleanup(dir); }
  });

  it('edited between complete and a FIRST approve: never claims an earlier approval', () => {
    const dir = project({ edited: true, approved: [1] });
    try {
      const c = loadConfig(dir); c.artifactHashes['2'] = hashArtifact(DESIGN); saveConfig(dir, c);
      const b = lastBrief(tty(dir, 'n\n', 'approve', 'architecture').out);
      assert.match(b, /CHANGED since it was completed — \+1/);
      assert.ok(!/last approval|measured from/.test(b));
    } finally { cleanup(dir); }
  });

  it('first approval names the size', () => {
    const dir = project({ approved: [1] });
    try {
      assert.match(lastBrief(tty(dir, 'y\n', 'approve', 'architecture').out), /First approval of 02_SYSTEM_DESIGN\.md — Sections \(2\)/);
    } finally { cleanup(dir); }
  });
});

describe('(2) the outcome is unmistakable', () => {
  it('approved: the last line says it is saved', () => {
    const dir = project({ approved: [1] });
    try {
      const { out } = tty(dir, 'y\n', 'approve', 'architecture');
      assert.match(out.trimEnd().split('\n').pop(), /^✅ DONE — your approval of architecture is saved\. 2\/5 core phases approved\.$/);
    } finally { cleanup(dir); }
  });
  it('the early return after approve 1 (UX required) also ends with it', () => {
    const dir = project({ approved: [] });
    try {
      write(dir, 'spec/01_REQUIREMENTS.json', JSON.stringify({ functional_requirements: [{ id: 'FR-001', title: 'Screen', type: 'UX', priority: 'MUST' }] }));
      const c = loadConfig(dir); delete c.artifactHashes['1']; saveConfig(dir, c);
      const { out } = tty(dir, 'y\n', 'approve', 'requirements');
      assert.match(out, /run-phase ux/);
      assert.match(out.trimEnd().split('\n').pop(), /^✅ DONE — your approval of requirements is saved/);
    } finally { cleanup(dir); }
  });
  it('cancelled: says nothing was saved, and nothing was', () => {
    const dir = project({ approved: [1] });
    try {
      const before = fs.readFileSync(path.join(dir, '.aitri'), 'utf8');
      const r = tty(dir, 'n\n', 'approve', 'architecture');
      assert.equal(r.status, 1);
      assert.match(r.err, /NOT APPROVED — approval cancelled, nothing was saved/);
      assert.equal(fs.readFileSync(path.join(dir, '.aitri'), 'utf8'), before);
    } finally { cleanup(dir); }
  });
});

describe('(3) approving again when unsure it went through', () => {
  it('says ALREADY APPROVED and names the phases a second y resets — the ones it really resets', () => {
    const dir = project();
    try {
      const { out } = tty(dir, 'y\n', 'approve', 'architecture');
      assert.match(lastBrief(out), /architecture is ALREADY APPROVED; 02_SYSTEM_DESIGN\.md matches the approved version on record/);
      assert.match(lastBrief(out), /RESETS tests, to be approved again/);
      assert.deepEqual(loadConfig(dir).approvedPhases, [1, 2]);
    } finally { cleanup(dir); }
  });
});

describe('adversarial-pass pins', () => {
  it('a second approve build warns that it clears the verification, and it does', () => {
    const dir = project();
    try {
      write(dir, 'spec/04_BUILD_REPORT.json', '{}');
      const c = loadConfig(dir); c.approvedPhases = [1, 2, 3, 4]; c.completedPhases = [1, 2, 3, 4]; c.verifyPassed = true;
      c.artifactHashes['4'] = hashArtifact('{}'); saveConfig(dir, c);
      assert.match(lastBrief(tty(dir, 'y\n', 'approve', 'build').out), /RESETS the test verification/);
      assert.equal(loadConfig(dir).verifyPassed, false);
    } finally { cleanup(dir); }
  });
  it('edit, complete, commit, edit again: says earlier changes are not counted', () => {
    const dir = project({ approved: [1], reapproval: true });
    try {
      const b = DESIGN.replace('updated', 'in plaintext');
      write(dir, 'spec/02_SYSTEM_DESIGN.md', b); git(dir, 'commit', '-qam', 'b');
      const c = loadConfig(dir); c.artifactHashes['2'] = hashArtifact(b); saveConfig(dir, c);
      write(dir, 'spec/02_SYSTEM_DESIGN.md', b.replace('None', 'Some'));
      assert.match(lastBrief(tty(dir, 'n\n', 'approve', 'architecture').out), /CHANGED since its last approval .*earlier changes are NOT counted here/);
    } finally { cleanup(dir); }
  });
  it('no approved hash on record: never claims "matches" or "first"', () => {
    const dir = project();
    try {
      let c = loadConfig(dir); delete c.artifactHashes['2']; saveConfig(dir, c);
      assert.match(lastBrief(tty(dir, 'n\n', 'approve', 'architecture').out), /ALREADY APPROVED; no approved version .* on record/);
      c = loadConfig(dir); c.approvedPhases = [1]; c.frSnapshots = { '2': ['FR-001'] }; saveConfig(dir, c);
      assert.match(lastBrief(tty(dir, 'n\n', 'approve', 'architecture').out), /^IN SHORT\n  Approval of .*no approved version on record/);
    } finally { cleanup(dir); }
  });
  it('the FR delta never speaks for NFRs, nor for content it has no record of', () => {
    const of = (contentKnown) => approvalBrief({ key: 'k', artifact: 'a', kind: 'same', delta: { added: [], removed: [], modified: [], any: false, contentKnown } })[0];
    assert.match(of(true), /No FR was added, removed or modified/);
    assert.match(of(false), /No FR was added or removed since then/);
  });
  it('unrelated lines are not paired; an insertion is shown; a partial view says so', () => {
    const diff = (b) => readDiff('diff --git a/x b/x\n@@ -1 +1 @@\n' + b);
    assert.deepEqual(diff('-- Timeout: 30 s\n-- Retries: 3\n+- Retries: 5\n+- Owner: ops\n').replacements, []);
    const line = (d) => approvalBrief({ key: 'k', artifact: 'a', kind: 'changed', diff: d, headIsApproved: true })[0];
    assert.match(line(diff('-store passwords\n+never store passwords\n')), /added "never"$/);
    assert.match(line(diff('-a 1\n+a 2\n+b\n')), /see the diff above$/);
    assert.match(line(diff(`-MUST ${'w '.repeat(60)}MUST\n+MAY ${'w '.repeat(60)}MAY\n`)), /there is more, see the diff above$/);
  });
  it('contained layout: approve build names undeclared code inside the feature folder, which the root never reports', () => {
    const dir = tmpDir();
    try {
      git(dir, 'init', '-q');
      const f = path.join(dir, 'aitri/features/x');
      for (const n of ['01_REQUIREMENTS.json', '02_SYSTEM_DESIGN.md', '03_TEST_CASES.json', '04_BUILD_REPORT.json']) write(f, `spec/${n}`, '{}');
      write(f, 'src/b.js', '1\n'); write(dir, 'src/a.js', '1\n');
      git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'base');
      const reconcileState = { baseRef: git(dir, 'rev-parse', 'HEAD'), method: 'git', status: 'resolved' };
      saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.35', layoutRoot: 'aitri', artifactsDir: 'aitri/product/spec', approvedPhases: [], completedPhases: [], reconcileState });
      saveConfig(f, { projectName: 'x', aitriVersion: '2.2.0-rc.35', artifactsDir: 'spec', approvedPhases: [1, 2, 3], completedPhases: [1, 2, 3, 4], reconcileState });
      write(f, 'src/b.js', '2\n'); write(dir, 'src/a.js', '2\n');
      git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'change');
      const { out, status } = tty(dir, 'y\n', 'feature', 'approve', 'x', 'build');
      assert.equal(status, 0, out);
      assert.match(out, /1 committed file\(s\) inside this feature's folder are not declared[\s\S]*• src\/b\.js/);
      assert.match(out, /the ROOT reconcile baseline NOT advanced[\s\S]*src\/a\.js/);
      assert.match(out.trimEnd().split('\n').pop(), /your approval of build \(x\) is saved\. 4\/5/);
    } finally { cleanup(dir); }
  });
});

describe('brief units', () => {
  it('readDiff: counts, groups identical replacements, keeps signs, ignores uneven hunks', () => {
    const d = readDiff('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-say **old** now\n+say **new** now\n@@ -9 +9 @@\n-say **old** here\n+say **new** here\n@@ -20 +20 @@\n-min -5\n+min 5\n@@ -30 +30,2 @@\n-a\n+b\n+c\n');
    assert.equal(d.added, 5); assert.equal(d.removed, 4);
    assert.deepEqual(d.replacements, [{ from: 'say **old', to: 'say **new', n: 2 }, { from: 'min -5', to: 'min 5', n: 1 }]);
  });
  it('a long unbroken token shows the part that differs', () => {
    const long = 'k'.repeat(90);
    const [r] = readDiff(`diff --git a/x b/x\n@@ -1 +1 @@\n-${long}OLD\n+${long}NEW\n`).replacements;
    assert.match(r.from, /^…k{20}OLD$/); assert.match(r.to, /NEW$/);
  });
  it('a removed line that starts with -- is content, not a header', () => {
    assert.equal(readDiff('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +0,0 @@\n--- rule\n').removed, 1);
  });
  it('attention names assumed inputs, out-of-scope needs and debt; malformed input is silent', () => {
    assert.match(attention(1, JSON.stringify({ idea_provenance: { users: 'assumed', problem: 'confirmed' }, coverage_map: [{ disposition: 'out_of_scope' }, null] })),
      /assumed, not confirmed by you: users · 1 client need/);
    assert.match(attention(4, JSON.stringify({ technical_debt: [{ fr_id: 'FR-014' }, null] })), /1 technical-debt entry \(FR-014\)/);
    for (const bad of ['{', 'null', '[]', '{"technical_debt":"x"}']) assert.equal(attention(4, bad), '');
  });
  it('never more than three lines', () => {
    const b = approvalBrief({ key: 'build', artifact: 'a', kind: 'changed', look: 'x', resets: ['deploy'] });
    assert.equal(b.length, 3);
  });
});

describe('(4) feature scope gives no reconcile advice it cannot honour', () => {
  it('feature status is silent about the feature baseline; the root still reports its own', () => {
    const dir = tmpDir();
    try {
      git(dir, 'init', '-q');
      write(dir, 'src/a.js', '1\n'); write(dir, 'features/x/src/b.js', '1\n');
      git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'base');
      const baseRef = git(dir, 'rev-parse', 'HEAD');
      const cfg = (n) => ({ projectName: n, aitriVersion: '2.2.0-rc.35', artifactsDir: 'spec', currentPhase: 4, approvedPhases: [1, 2, 3, 4], completedPhases: [1, 2, 3, 4],
        reconcileState: { baseRef, method: 'git', status: 'resolved' } });
      for (const d of [dir, path.join(dir, 'features/x')]) {
        for (const f of ['01_REQUIREMENTS.json', '02_SYSTEM_DESIGN.md', '03_TEST_CASES.json', '04_BUILD_REPORT.json']) write(d, `spec/${f}`, '{}');
        saveConfig(d, cfg(path.basename(d)));
      }
      write(dir, 'src/a.js', '2\n'); write(dir, 'features/x/src/b.js', '2\n');
      git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'change');
      const root = agent(dir, 'status').out;
      assert.match(root, /changed outside pipeline .* run: aitri reconcile/);
      const feat = agent(dir, 'feature', 'status', 'x').out;
      assert.ok(!/reconcile|outside pipeline/.test(feat), feat);
      const j = JSON.parse(agent(dir, 'feature', 'status', 'x', '--json').out);
      assert.equal(j.reconcile.uncountedFiles, null);
      assert.equal(j.reconcile.baseRef, baseRef);
    } finally { cleanup(dir); }
  });
});
