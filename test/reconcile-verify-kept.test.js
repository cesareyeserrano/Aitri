/**
 * FB-VERIFY-COST-0914 bucket C (2.2.0-rc.20) — `reconcile` entering pending must not
 * clear a verify verdict that already certifies the drifted code.
 *
 * The defect: the transition INTO pending cleared `verifyPassed` unconditionally, on the
 * assumption that the verdict predates the drift. Since rc.15 the verdict is bound to the
 * commit it certified (`verifyRanRef`), so the assumption is checkable — and when the
 * verify ran AT HEAD (every drifted file already committed and seen), the clear only
 * forced a `verify-complete` re-run that re-granted the identical verdict. Field: T-Ledger
 * 14/15/28-sep-2026 — `verify-run` + `verify-complete`, then a `reconcile` "just to list
 * the files", then `--resolve` refused with "verify has not passed for current code".
 *
 * Pins: (1) verdict bound to HEAD → kept, event says so; (2) verdict bound to a commit
 * BEFORE the drift → still cleared (the protection the clear exists for is untouched);
 * (3) an unbound verdict (no ref stamp: non-git / pre-rc.15) → still cleared; (4) growth
 * already inside the certified HEAD → kept; (5) a DIRTY verdict → cleared (adversarial
 * pass: revert the uncommitted edit and HEAD's content was never tested, yet the tree is
 * clean); (6) `--resolve` itself re-checks freshness (ADR-094): kept verdict + a later commit
 * to an already-pending path → refuses as stale, even though plain `reconcile` sees no set
 * growth; (7) kept + clean + fresh → `--resolve` passes the mechanical gates and reaches the
 * human TTY gate (the field claim: no re-verify between `verify-complete` and `--resolve`).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import path   from 'node:path';
import os     from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { saveConfig, loadConfig } from '../lib/state.js';
import { buildProjectSnapshot } from '../lib/snapshot.js';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'aitri.js');

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'aitri-rec-kept-')); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
function git(dir, ...args) {
  return execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
}
function initGit(dir) {
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@t.co');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'commit.gpgsign', 'false');
}
function commitAll(repo, msg) {
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', msg);
  return git(repo, 'rev-parse', 'HEAD');
}
function cli(dir, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  return (r.stdout || '').toString() + (r.stderr || '').toString();
}

/** Phase-4-approved git project, verify green, baseline at HEAD. Returns the baseline SHA. */
function seedProject(repo) {
  const A = 'spec';
  fs.mkdirSync(path.join(repo, A), { recursive: true });
  const w = (f, c) => fs.writeFileSync(path.join(repo, A, f), c);
  w('01_REQUIREMENTS.json', JSON.stringify({
    project_name: 'p', user_stories: [{ id: 'US-001' }],
    functional_requirements: [{ id: 'FR-001', priority: 'MUST', title: 't', acceptance_criteria: ['AC'] }],
    non_functional_requirements: [],
  }));
  w('02_SYSTEM_DESIGN.md', '# Design\n');
  w('03_TEST_CASES.json', JSON.stringify({ test_cases: [{ id: 'TC-001h', requirement_id: 'FR-001', type: 'unit' }] }));
  w('04_BUILD_REPORT.json', JSON.stringify({ files_created: ['src/a.js'] }));
  w('04_CODE_REVIEW.md', '# Review\n');
  w('04_TEST_RESULTS.json', JSON.stringify({
    summary: { total: 1, passed: 1, failed: 0, skipped: 0 },
    results: [{ tc_id: 'TC-001h', status: 'pass' }],
    fr_coverage: [{ fr_id: 'FR-001', status: 'covered', tests_passing: 1, tests_failing: 0 }],
  }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'export const v = 1;\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.aitri.local\n');
  saveConfig(repo, {
    projectName: 'p', aitriVersion: '2.2.0-rc.20', artifactsDir: A,
    currentPhase: 4, approvedPhases: [1, 2, 3, 4], completedPhases: [1, 2, 3, 4],
    verifyPassed: true, verifySummary: { total: 1, passed: 1, failed: 0 },
  });
  const base = commitAll(repo, 'base');
  const cfg = loadConfig(repo);
  cfg.reconcileState = { baseRef: base, method: 'git', status: 'resolved', lastRun: new Date().toISOString() };
  saveConfig(repo, cfg);
  return base;
}

function driftCommit(repo) {
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'export const v = 2;\n');
  return commitAll(repo, 'off-pipeline fix');
}

function lastReconcileEvent(repo) {
  const ev = (loadConfig(repo).events || []).filter(e => e.event === 'reconcile-pending' || e.type === 'reconcile-pending');
  return ev[ev.length - 1];
}

describe('reconcile keeps a verify verdict that already certifies the drift (FB-VERIFY-COST-0914 C)', () => {
  it('verdict bound to HEAD (verify ran after the drift commit) → kept, event says kept', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      seedProject(repo);
      const head = driftCommit(repo);
      const c = loadConfig(repo);
      c.verifyRanRef = head; c.verifyRanDirty = false;   // what verify-run stamps at this HEAD
      saveConfig(repo, c);

      const out = cli(repo, 'reconcile');
      assert.match(out, /verify verdict kept/, 'the operator is told the verdict survives');
      assert.doesNotMatch(out, /verifyPassed cleared/);
      const after = loadConfig(repo);
      assert.equal(after.verifyPassed, true, 'a verdict over HEAD covers every drifted commit');
      assert.ok(after.verifySummary, 'the summary is kept with it');
      assert.equal(after.reconcileState.status, 'pending', 'pending is still entered — only the clear is skipped');
      const ev = lastReconcileEvent(repo);
      assert.ok(ev, 'the transition into pending is still recorded');
      assert.equal(ev.verifyPassedKept, true);
      assert.equal(ev.verifyPassedCleared, undefined);
    } finally { cleanup(repo); }
  });

  it('verdict bound to a commit BEFORE the drift → still cleared', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      const base = seedProject(repo);
      const c = loadConfig(repo);
      c.verifyRanRef = base; c.verifyRanDirty = false;   // verify ran on the pre-drift tree
      saveConfig(repo, c);
      driftCommit(repo);

      const out = cli(repo, 'reconcile');
      assert.match(out, /verifyPassed cleared/);
      assert.equal(loadConfig(repo).verifyPassed, false, 'a verdict that predates the drift is stale proof');
      assert.equal(lastReconcileEvent(repo).verifyPassedCleared, true);
    } finally { cleanup(repo); }
  });

  it('unbound verdict (no ref stamp) → still cleared, as before rc.20', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      seedProject(repo);
      driftCommit(repo);
      assert.equal(loadConfig(repo).verifyRanRef, undefined, 'fixture precondition: no stamp');

      const out = cli(repo, 'reconcile');
      assert.match(out, /verifyPassed cleared/);
      assert.equal(loadConfig(repo).verifyPassed, false, 'without a ref there is nothing to compare — refuse-not-pass');
    } finally { cleanup(repo); }
  });

  it('growth while pending: new drift already contained in the certified HEAD → kept', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      seedProject(repo);
      driftCommit(repo);
      cli(repo, 'reconcile');                                  // pending; unbound verdict cleared
      // A second off-pipeline commit, then verify runs at that HEAD and seals.
      fs.writeFileSync(path.join(repo, 'src', 'b.js'), 'export const w = 1;\n');
      const head2 = commitAll(repo, 'second fix');
      const c = loadConfig(repo);
      c.verifyPassed = true; c.verifySummary = { total: 1, passed: 1, failed: 0 };
      c.verifyRanRef = head2; c.verifyRanDirty = false;
      saveConfig(repo, c);

      const out = cli(repo, 'reconcile');                      // drift set GREW (src/b.js) — but head2 contains it
      assert.match(out, /verify verdict kept/);
      assert.equal(loadConfig(repo).verifyPassed, true);
      const ev = lastReconcileEvent(repo);
      assert.equal(ev.verifyPassedKept, true);
      assert.equal(ev.grew, 1, 'growth is still recorded');
    } finally { cleanup(repo); }
  });

  it('DIRTY verdict (verify ran over uncommitted edits, later reverted) → cleared, not kept', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      seedProject(repo);
      const head = driftCommit(repo);
      const c = loadConfig(repo);
      c.verifyRanRef = head; c.verifyRanDirty = true;    // verify saw HEAD + an uncommitted a.js v3
      saveConfig(repo, c);
      // the edit is reverted: tree clean, HEAD content (v2) never under test
      const out = cli(repo, 'reconcile');
      assert.match(out, /verifyPassed cleared/);
      assert.doesNotMatch(out, /verify verdict kept/);
      assert.equal(loadConfig(repo).verifyPassed, false);
    } finally { cleanup(repo); }
  });

  it('--resolve refuses a kept verdict once a later commit touches an already-pending path', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      seedProject(repo);
      const head = driftCommit(repo);
      const c = loadConfig(repo);
      c.verifyRanRef = head; c.verifyRanDirty = false;
      saveConfig(repo, c);
      assert.match(cli(repo, 'reconcile'), /verify verdict kept/);
      // Same path, newer content: the pending SET does not grow, so plain reconcile is silent…
      fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'export const v = 5;\n');
      commitAll(repo, 'another fix on the same file');
      const again = cli(repo, 'reconcile');
      assert.doesNotMatch(again, /verifyPassed cleared|NEW off-pipeline/);
      assert.equal(loadConfig(repo).verifyPassed, true, 'set-level bookkeeping cannot see it (documented)');
      // …but the gate asks the ref, not the set.
      const out = cli(repo, 'reconcile', '--resolve');
      assert.match(out, /Cannot resolve — verify has not passed for current code/);
      assert.match(out, /behavioral code changed since the verify/);
      assert.equal(loadConfig(repo).reconcileState.status, 'pending', 'baseline not advanced');
    } finally { cleanup(repo); }
  });

  it('--resolve refuses a DIRTY-sealed verdict even when the tree is clean now', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      seedProject(repo);
      const head = driftCommit(repo);
      const c = loadConfig(repo);
      c.reconcileState = { ...c.reconcileState, status: 'pending', pendingFiles: ['src/a.js'], pendingFilesFrame: 'pipeline' };
      c.verifyRanRef = head; c.verifyRanDirty = true; c.verifyPassed = true;
      saveConfig(repo, c);
      const out = cli(repo, 'reconcile', '--resolve');
      assert.match(out, /ran over UNCOMMITTED behavioral changes/);
      assert.match(out, /gitignore files the test run generates/, "the dirty remedy names the non-commit exit too");
      assert.equal(loadConfig(repo).reconcileState.status, 'pending');
    } finally { cleanup(repo); }
  });

  it('kept + clean + fresh → --resolve passes the mechanical gates and reaches the TTY gate', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      seedProject(repo);
      const head = driftCommit(repo);
      const c = loadConfig(repo);
      c.verifyRanRef = head; c.verifyRanDirty = false;
      saveConfig(repo, c);
      assert.match(cli(repo, 'reconcile'), /verify verdict kept/);
      // reconcile wrote .aitri (pending state) — Aitri's own files never trip the tree gate
      const out = cli(repo, 'reconcile', '--resolve');
      assert.doesNotMatch(out, /has not passed for current code/);
      assert.doesNotMatch(out, /uncommitted behavioral changes/);
      assert.match(out, /Cannot resolve non-interactively/, 'only the human gate remains');
    } finally { cleanup(repo); }
  });

  it('ladder: pending + sealed verdict gone STALE → no --resolve rung (it would refuse); verify-run leads', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      seedProject(repo);
      const head = driftCommit(repo);
      const c = loadConfig(repo);
      c.verifyRanRef = head; c.verifyRanDirty = false;
      saveConfig(repo, c);
      cli(repo, 'reconcile');                                   // kept, pending
      fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'export const v = 5;\n');
      commitAll(repo, 'same-path commit after the seal');      // verdict now stale
      const snap = buildProjectSnapshot(repo);
      assert.ok(!snap.nextActions.some(a => a.command === 'aitri reconcile --resolve'),
        'the ladder must not send the operator into a refusal');
      const first = snap.nextActions.find(a => a.command === 'aitri verify-run');
      assert.ok(first, 'P5 verify-run rung exists');
    } finally { cleanup(repo); }
  });

  it('ladder: pending + DIRTY-sealed verdict → a verify-run rung with the commit-first reason, no --resolve', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      seedProject(repo);
      const head = driftCommit(repo);
      const c = loadConfig(repo);
      c.reconcileState = { ...c.reconcileState, status: 'pending', pendingFiles: ['src/a.js'], pendingFilesFrame: 'pipeline' };
      c.verifyRanRef = head; c.verifyRanDirty = true; c.verifyPassed = true;
      saveConfig(repo, c);
      const snap = buildProjectSnapshot(repo);
      assert.ok(!snap.nextActions.some(a => a.command === 'aitri reconcile --resolve'));
      const rung = snap.nextActions.find(a => a.command === 'aitri verify-run' && /uncommitted behavioral/.test(a.reason));
      assert.ok(rung, 'dirty has no P5 rung — P4 must supply the exit');
      assert.equal(rung.priority, 4);
    } finally { cleanup(repo); }
  });

  it('ladder: pending + FRESH sealed verdict → --resolve is still the closer', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      seedProject(repo);
      const head = driftCommit(repo);
      const c = loadConfig(repo);
      c.verifyRanRef = head; c.verifyRanDirty = false;
      saveConfig(repo, c);
      cli(repo, 'reconcile');
      const snap = buildProjectSnapshot(repo);
      assert.ok(snap.nextActions.some(a => a.command === 'aitri reconcile --resolve'));
    } finally { cleanup(repo); }
  });
});
