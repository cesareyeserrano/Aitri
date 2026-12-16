/**
 * WORKPLAN-1215 D1 / FB-LAB-1209 (2.2.0-rc.24) — `approve 4` advances the reconcile
 * baseline ONLY over files the approved build report declares.
 *
 * The defect: approving build stamped `reconcileState = resolved @ HEAD` unconditionally,
 * so every committed off-pipeline file since the previous baseline was silently baselined —
 * whether `reconcile` had listed it as pending or nobody had run `reconcile` at all. That
 * bypassed every `--resolve` gate (TTY, verdict at HEAD, blocking bugs, clean tree). Labs
 * 1/2 reproduced it; lab 2 also paid seven extra commands because the build's own files,
 * committed AFTER approve, landed past the fresh baseline and read as drift.
 *
 * Pins: (1) undeclared committed drift on a `resolved` baseline → baseline held, file named,
 * approval still recorded, event carries `baselineHeld`; (2) drift fully declared by the
 * report → baseline advances to HEAD as before; (3) `pending` state with an undeclared
 * pending file → stays pending at the old baseRef (the laundering path, closed); (4) a
 * declared file left uncommitted → warning names it, baseline still advances (no undeclared
 * committed drift); (5) first approval with no prior baseline → stamped as before (fresh
 * clone / first run unaffected); (6)–(8) matcher; (7) the real laundering sequence (pending →
 * re-derive → approve) is held because the cascade keeps the baseline; (9) sibling-feature
 * root hold + release, feature configs in the shape `feature init` writes; (10) `.aitri.local`
 * through the shared reader; (11) a report the baseline already sealed vouches for nothing;
 * (12) the ladder never proposes reconcile over an in-progress rebuild; (13) a feature hold
 * judges root/sibling artifacts in the root frame (contained layout).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import path   from 'node:path';
import os     from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { saveConfig, loadConfig } from '../lib/state.js';
import { declaredBuildFiles, isDeclared, normPath, normDeclaration } from '../lib/baseline-hold.js';
import { changedBehavioralFiles } from '../lib/git-frame.js';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'aitri.js');

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'aitri-bl-hold-')); }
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
  return { out: (r.stdout || '').toString() + (r.stderr || '').toString(), status: r.status };
}

/**
 * Git project with phases 1–3 approved and phase 4 completed (not approved); build report
 * declares `src/a.js`. Returns the commit the previous baseline points at.
 */
function seedProject(repo, { declared = ['src/a.js'], baseline = 'resolved' } = {}) {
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
  w('04_BUILD_REPORT.json', JSON.stringify({ files_created: declared, test_files: ['test/a.test.js'] }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'test'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'export const v = 1;\n');
  fs.writeFileSync(path.join(repo, 'test', 'a.test.js'), 'test\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.aitri.local\n');
  saveConfig(repo, {
    projectName: 'p', aitriVersion: '2.2.0-rc.24', artifactsDir: A,
    currentPhase: 4, approvedPhases: [1, 2, 3], completedPhases: [1, 2, 3, 4],
  });
  const base = commitAll(repo, 'base');
  if (baseline) {
    const cfg = loadConfig(repo);
    cfg.reconcileState = { baseRef: base, method: 'git', status: baseline, lastRun: new Date().toISOString() };
    saveConfig(repo, cfg);
  }
  return base;
}

function commitFile(repo, rel, content, msg) {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), content);
  return commitAll(repo, msg);
}

describe('approve 4 advances the reconcile baseline only over declared files (WORKPLAN-1215 D1)', () => {
  it('(1) undeclared committed drift on a resolved baseline → baseline HELD, file named, approval recorded', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      const base = seedProject(repo);
      commitFile(repo, 'src/alien.js', 'export const x = 1;\n', 'off-pipeline change nobody reconciled');
      const { out, status } = cli(repo, 'approve', '4');
      assert.equal(status, 0, out);
      assert.match(out, /reconcile baseline NOT advanced/, 'the hold is announced');
      assert.match(out, /src\/alien\.js/, 'the undeclared file is named');
      assert.match(out, /aitri reconcile/, 'the route is reconcile, not a silent stamp');
      const c = loadConfig(repo);
      assert.ok(c.approvedPhases.includes(4), 'the approval itself is recorded — only the baseline side effect is held');
      assert.equal(c.reconcileState.baseRef, base, 'baseline stays where it was');
      assert.equal(c.reconcileState.status, 'resolved', 'approve does not write pending — reconcile is the only pending writer');
      const ev = (c.events || []).filter(e => (e.event || e.type) === 'approved').pop();
      assert.equal(ev?.baselineHeld, 1, 'the event records how many files held the baseline');
    } finally { cleanup(repo); }
  });

  it('(2) committed drift fully declared by the build report → baseline advances to HEAD', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      seedProject(repo);
      fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'export const v = 2;\n');
      // the build rewrites its report too — a report the baseline already sealed vouches for nothing (pin 11)
      const head = commitFile(repo, 'spec/04_BUILD_REPORT.json',
        JSON.stringify({ files_created: ['src/a.js'], test_files: ['test/a.test.js'], technical_debt: [] }), 'the build, committed before approve');
      const { out, status } = cli(repo, 'approve', '4');
      assert.equal(status, 0, out);
      assert.doesNotMatch(out, /NOT advanced/);
      const c = loadConfig(repo);
      assert.equal(c.reconcileState.baseRef, head, 'declared files are sealed by the approval');
      assert.equal(c.reconcileState.status, 'resolved');
    } finally { cleanup(repo); }
  });

  it('(3) pending state with an undeclared pending file → stays pending at the old baseRef (laundering closed)', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      const base = seedProject(repo, { baseline: 'pending' });
      commitFile(repo, 'src/alien.js', 'export const x = 1;\n', 'drift already listed as pending');
      const c0 = loadConfig(repo);
      c0.reconcileState.pendingFiles = ['src/alien.js'];
      c0.reconcileState.pendingFilesFrame = 'pipeline';
      saveConfig(repo, c0);
      const { out, status } = cli(repo, 'approve', '4');
      assert.equal(status, 0, out);
      assert.match(out, /NOT advanced/);
      const c = loadConfig(repo);
      assert.equal(c.reconcileState.status, 'pending', 'pending is not laundered into resolved');
      assert.equal(c.reconcileState.baseRef, base);
      assert.deepEqual(c.reconcileState.pendingFiles, ['src/alien.js'], 'the pending set survives untouched');
    } finally { cleanup(repo); }
  });

  it('(4) a declared file left uncommitted → warning names it; baseline still advances', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      const base = seedProject(repo);
      const stale = '2000-01-01T00:00:00.000Z';
      { const c0 = loadConfig(repo); c0.reconcileState.lastRun = stale; saveConfig(repo, c0); }
      fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'export const v = 3;\n');   // declared, not committed
      const { out, status } = cli(repo, 'approve', '4');
      assert.equal(status, 0, out);
      assert.match(out, /declared build file is uncommitted/);
      assert.match(out, /src\/a\.js/);
      assert.match(out, /Commit the build before approving/);
      const c = loadConfig(repo);
      assert.equal(c.reconcileState.baseRef, base, 'HEAD did not move, so the baseline equals the previous one — still stamped resolved');
      assert.equal(c.reconcileState.status, 'resolved');
      assert.ok(c.reconcileState.lastRun > stale, 'the stamp DID happen (lastRun advanced) — not merely left alone');
      const ev = (c.events || []).filter(e => (e.event || e.type) === 'approved').pop();
      assert.equal(ev?.baselineHeld, undefined, 'no hold recorded');
    } finally { cleanup(repo); }
  });

  it('(5) first approval with no prior baseline → stamped at HEAD as before', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      seedProject(repo, { baseline: null });
      const head = commitFile(repo, 'src/alien.js', 'x\n', 'anything committed before the first baseline is pre-history');
      const { out, status } = cli(repo, 'approve', '4');
      assert.equal(status, 0, out);
      assert.doesNotMatch(out, /NOT advanced/);
      const c = loadConfig(repo);
      assert.equal(c.reconcileState.baseRef, head);
      assert.equal(c.reconcileState.status, 'resolved');
    } finally { cleanup(repo); }
  });

  it('(6) matcher: `./`-prefixed and suffix declarations match; unrelated paths do not', () => {
    const declared = declaredBuildFiles({ files_created: ['./src/a.js'], files_modified: ['lib/deep/b.js'], test_files: [' test/a.test.js '] });
    assert.deepEqual(declared.sort(), ['lib/deep/b.js', 'src/a.js', 'test/a.test.js']);
    assert.equal(isDeclared('src/a.js', declared), true);
    assert.equal(isDeclared(':/repo-sub/lib/deep/b.js', declared), true, 'repo-relative drift matches a declaration with a directory segment');
    assert.equal(isDeclared('deep/b.js', declared), false, 'a longer declaration never covers a shorter drift path');
    assert.equal(isDeclared('src/alien.js', declared), false);
    assert.equal(isDeclared('xsrc/a.js', declared), false, 'suffix must start at a segment boundary');
  });

  it('(7) the real laundering sequence — pending → re-derive build (complete 4) → approve 4 — is HELD (cascade keeps the baseline)', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      const base = seedProject(repo);
      // first approval seals the declared build at HEAD
      let r = cli(repo, 'approve', '4'); assert.equal(r.status, 0, r.out);
      const sealed = git(repo, 'rev-parse', 'HEAD');
      assert.equal(loadConfig(repo).reconcileState.baseRef, sealed);
      // off-pipeline change, detected
      commitFile(repo, 'src/alien.js', 'export const x = 1;\n', 'off-pipeline');
      r = cli(repo, 'reconcile'); assert.equal(r.status, 0, r.out);
      assert.equal(loadConfig(repo).reconcileState.status, 'pending');
      // the "sanctioned route": re-derive build → complete 4 (cascade) → approve 4
      fs.writeFileSync(path.join(repo, 'spec', '04_BUILD_REPORT.json'),
        JSON.stringify({ files_created: ['src/a.js'], test_files: ['test/a.test.js'], technical_debt: [], test_runner: 'node --test test/' }));
      r = cli(repo, 'complete', '4'); assert.equal(r.status, 0, r.out);
      const afterComplete = loadConfig(repo);
      assert.ok(!afterComplete.approvedPhases.includes(4), 'complete 4 withdrew the approval (the cascade path ran)');
      assert.ok(afterComplete.reconcileState?.baseRef, 'cascade keeps the baseline');
      assert.equal(afterComplete.reconcileState.status, 'pending');
      r = cli(repo, 'approve', '4'); assert.equal(r.status, 0, r.out);
      assert.match(r.out, /NOT advanced/);
      assert.match(r.out, /src\/alien\.js/);
      const c = loadConfig(repo);
      assert.equal(c.reconcileState.baseRef, sealed, 'the re-derivation did not launder the alien file');
      assert.equal(c.reconcileState.status, 'pending');
    } finally { cleanup(repo); }
  });

  it('(8) annotated declarations ("path (FR-…)") match their path; a bare basename does not cover the tree', () => {
    assert.equal(normDeclaration('src/app/globals.css (FR-801: tokens, dark mode)'), 'src/app/globals.css');
    assert.equal(normDeclaration('scripts/design-tokens.sh — generated from ADR-01'), 'scripts/design-tokens.sh');
    const declared = declaredBuildFiles({ files_modified: ['src/app/globals.css (FR-801: tokens)', 'index.js', 'lib/'] });
    assert.equal(isDeclared('src/app/globals.css', declared), true);
    assert.equal(isDeclared('packages/other/index.js', declared), false, 'a bare basename declaration covers only itself');
    assert.equal(isDeclared('index.js', declared), true);
    assert.equal(isDeclared('lib/deep/x.js', declared), true, 'a directory declaration covers its subtree');
    assert.equal(isDeclared('packages/x/lib/y.js', declared), false, 'a dir/ declaration covers one directory, not every same-named dir');
    assert.equal(normPath('src/My App (v2)/secret.tsx'), 'src/My App (v2)/secret.tsx', 'drift paths keep their parentheses');
  });

  it('(9) feature approve: root baseline held by a SIBLING feature\'s undeclared commit, released when the sibling declares it', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      const A = 'spec';
      const w = (d, f, c) => { fs.mkdirSync(path.join(d, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); };
      const mkFeature = (name, declared) => {
        const fd = path.join(repo, 'features', name);
        w(fd, `${A}/01_REQUIREMENTS.json`, JSON.stringify({ project_name: name, user_stories: [{ id: 'US-001' }],
          functional_requirements: [{ id: 'FR-001', priority: 'MUST', title: 't', acceptance_criteria: ['AC'] }], non_functional_requirements: [] }));
        w(fd, `${A}/02_SYSTEM_DESIGN.md`, '# D\n');
        w(fd, `${A}/03_TEST_CASES.json`, JSON.stringify({ test_cases: [{ id: 'TC-001h', requirement_id: 'FR-001', type: 'unit' }] }));
        w(fd, `${A}/04_BUILD_REPORT.json`, JSON.stringify({ files_created: declared }));
        // the shape `feature init` writes: NO aitriVersion (2nd adversarial pass)
        saveConfig(fd, { projectName: name, createdAt: new Date().toISOString(), artifactsDir: A, currentPhase: 4,
          approvedPhases: [1, 2, 3], completedPhases: [1, 2, 3, 4] });
        return fd;
      };
      saveConfig(repo, { projectName: 'root', aitriVersion: '2.2.0-rc.24', artifactsDir: A, currentPhase: 1, approvedPhases: [], completedPhases: [] });
      w(repo, '.gitignore', '.aitri.local\n');
      const fa = mkFeature('alpha', ['src/alpha.js']);
      const fb = mkFeature('beta',  []);                      // beta has not written its report yet
      w(repo, 'src/alpha.js', 'a\n');
      const base = commitAll(repo, 'base');
      { const c = loadConfig(repo); c.reconcileState = { baseRef: base, method: 'git', status: 'resolved', lastRun: new Date().toISOString() }; saveConfig(repo, c); }
      commitFile(repo, 'src/beta.js', 'b\n', 'beta WIP, undeclared by any report');
      let r = cli(repo, 'feature', 'approve', 'alpha', '4'); assert.equal(r.status, 0, r.out);
      assert.match(r.out, /ROOT reconcile baseline NOT advanced/);
      assert.match(r.out, /src\/beta\.js/);
      assert.equal(loadConfig(repo).reconcileState.baseRef, base, 'root held: beta.js is declared by no pipeline');
      const evA = (loadConfig(fa).events || []).filter(e => (e.event || e.type) === 'approved').pop();
      assert.equal(evA?.rootBaselineHeld, 1);
      // beta now declares its file → the union covers every committed file → root advances
      fs.writeFileSync(path.join(fb, A, '04_BUILD_REPORT.json'), JSON.stringify({ files_created: ['src/beta.js'] }));
      const head = commitAll(repo, 'beta report');
      r = cli(repo, 'feature', 'approve', 'beta', '4'); assert.equal(r.status, 0, r.out);
      assert.doesNotMatch(r.out, /ROOT reconcile baseline NOT advanced/);
      assert.equal(loadConfig(repo).reconcileState.baseRef, head, 'union of declarations released the root');
    } finally { cleanup(repo); }
  });

  it('(10) a feature\'s .aitri.local does not count as project code in the root frame (filter fix, pinned through the shared reader)', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      saveConfig(repo, { projectName: 'root', aitriVersion: '2.2.0-rc.24', artifactsDir: 'spec', approvedPhases: [], completedPhases: [] });
      const base = commitAll(repo, 'base');
      fs.mkdirSync(path.join(repo, 'features', 'f1'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'features', 'f1', '.aitri.local'), '{}');
      fs.writeFileSync(path.join(repo, 'features', 'f1', '.aitri'), '{}');
      fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', 'real.js'), 'x\n');
      commitAll(repo, 'state + code');
      assert.deepEqual(changedBehavioralFiles(repo, base, loadConfig(repo)), ['src/real.js']);
    } finally { cleanup(repo); }
  });

  it('(11) a report the baseline already sealed vouches for nothing: re-approving it after an off-pipeline edit to a declared file is HELD', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      seedProject(repo);
      let r = cli(repo, 'approve', '4'); assert.equal(r.status, 0, r.out);          // seals report + src/a.js
      const sealed = git(repo, 'rev-parse', 'HEAD');
      commitFile(repo, 'src/a.js', 'export const v = 99;\n', 'off-pipeline edit to a file the OLD report declares');
      r = cli(repo, 'approve', '4'); assert.equal(r.status, 0, r.out);              // re-approve, report byte-identical
      assert.match(r.out, /NOT advanced/);
      assert.match(r.out, /src\/a\.js/);
      assert.equal(loadConfig(repo).reconcileState.baseRef, sealed, 'a months-old declaration cannot launder today\'s edit');
    } finally { cleanup(repo); }
  });

  it('(12) the ladder never proposes reconcile over an in-progress rebuild (baseline kept through cascade)', () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      seedProject(repo);
      let r = cli(repo, 'approve', '4'); assert.equal(r.status, 0, r.out);
      commitFile(repo, 'src/alien.js', 'x\n', 'off-pipeline');
      r = cli(repo, 'reconcile'); assert.equal(r.status, 0, r.out);
      assert.equal(loadConfig(repo).reconcileState.status, 'pending');
      // mid-rebuild state: phase 4 no longer approved, baseline still pending
      const c0 = loadConfig(repo); c0.approvedPhases = [1, 2, 3]; c0.completedPhases = [1, 2, 3]; saveConfig(repo, c0);
      r = cli(repo, 'status', '--json'); assert.equal(r.status, 0, r.out);
      const json = JSON.parse(r.out.slice(r.out.indexOf('{')));
      const cmds = (json.nextActions || []).map(a => a.command);
      assert.ok(cmds.length > 0, 'ladder has rungs');
      assert.ok(!cmds.some(c => /aitri reconcile/.test(c)), `no reconcile rung while phase 4 is not approved — got ${cmds.join(' | ')}`);
    } finally { cleanup(repo); }
  });

  it('(13) a feature hold judges root/sibling artifacts in the root frame (contained layout) — artifacts are not drift', async () => {
    const repo = tmpDir();
    try {
      initGit(repo);
      saveConfig(repo, { projectName: 'root', aitriVersion: '2.2.0-rc.24', layoutRoot: 'aitri', artifactsDir: 'aitri/product/spec', approvedPhases: [], completedPhases: [] });
      const fd = path.join(repo, 'aitri', 'features', 'f1');
      fs.mkdirSync(path.join(fd, 'spec'), { recursive: true });
      saveConfig(fd, { projectName: 'f1', artifactsDir: 'spec', approvedPhases: [], completedPhases: [] });
      fs.mkdirSync(path.join(repo, 'aitri', 'product', 'spec'), { recursive: true });
      fs.writeFileSync(path.join(repo, '.gitignore'), '.aitri.local\n');
      const base = commitAll(repo, 'base');
      fs.writeFileSync(path.join(repo, 'aitri', 'product', 'spec', '01_REQUIREMENTS.json'), '{}');
      fs.mkdirSync(path.join(repo, 'aitri', 'features', 'f2', 'spec'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'aitri', 'features', 'f2', 'spec', '05_X.json'), '{}');
      fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', 'code.js'), 'x\n');
      commitAll(repo, 'root spec + sibling artifact + real code');
      const { verifyRefRootCtx } = await import('../lib/git-frame.js');
      const rootCtx = verifyRefRootCtx(repo, loadConfig(repo));
      const seen = changedBehavioralFiles(fd, base, loadConfig(fd), rootCtx);
      assert.deepEqual(seen, [':/src/code.js'], 'only the real code counts; root and sibling artifacts are judged in the root frame');
    } finally { cleanup(repo); }
  });
});
