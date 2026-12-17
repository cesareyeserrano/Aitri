/**
 * 2.2.0-rc.34 — the amend route on a project sealed BEFORE rc.29, and root drift that belongs
 * to a feature (found rehearsing the rc.24–rc.33 field validation on a clone of a real project).
 * Pins:
 *  (1) a cascade over phases with no `lastApprovedHashes` carries the approved hash over, so an
 *      edited downstream artifact reaches approve as RE-APPROVAL and an untouched one as
 *      RE-CONFIRMATION; a phase that was NOT approved leaves no such record
 *  (2) the root reconcile impact looks trace ids, TC ids and literals up in every feature's spec,
 *      names the owner, and keeps every owner of a shared id
 *  (3) no printed command is `aitri feature reconcile` — it does not exist
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import path   from 'node:path';
import os     from 'node:os';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cascadeInvalidate, hashArtifact, loadConfig, saveConfig } from '../lib/state.js';
import { computeChangeImpact, renderChangeImpact } from '../lib/change-impact.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI  = path.join(ROOT, 'bin', 'aitri.js');
const tmpDir  = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aitri-rc34-'));
const cleanup = (dir) => fs.rmSync(dir, { recursive: true, force: true });
function write(dir, rel, content) {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content, 'utf8');
}
function git(dir, ...args) {
  if (!path.resolve(dir).startsWith(path.resolve(os.tmpdir()))) throw new Error(`fixture git outside tmp: ${dir}`);
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args],
    { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
}
function cli(dir, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  return { out: r.stdout.toString() + r.stderr.toString(), status: r.status };
}

describe('(1) cascade on a project approved before rc.29', () => {
  it('carries the approved hash of approved phases only, and prefers it over an older record', () => {
    const c = { approvedPhases: [1, 2, 3], completedPhases: [1, 2, 3, 4],
      artifactHashes: { '1': 'h1', '2': 'h2', '3': 'h3', '4': 'h4' }, lastApprovedHashes: { '3': 'older' } };
    cascadeInvalidate(c, 1);
    assert.equal(c.lastApprovedHashes['2'], 'h2');
    assert.equal(c.lastApprovedHashes['3'], 'h3');
    assert.equal(c.lastApprovedHashes['4'], undefined, 'completed but never approved — nothing was accepted');
    assert.deepEqual(c.artifactHashes, { '1': 'h1' });
  });

  it('the real route: edited downstream → RE-APPROVAL; untouched downstream → RE-CONFIRMATION', () => {
    const sections = ['Executive Summary', 'System Architecture', 'Data Model', 'API Design', 'Implementation Approach',
      'Security Design', 'Performance & Scalability', 'Deployment Architecture', 'Risk Analysis', 'Technical Risk Flags', 'Traceability Checklist'];
    const design = '# Design\n\n' + sections.map(s => `## ${s}\n\nFR-001 is served by the greeter module. ${'It keeps no state and fails closed. '.repeat(6)}\n`).join('\n');
    for (const edited of [true, false]) {
      const dir = tmpDir();
      try {
        const cfg = { projectName: 'p', aitriVersion: '2.2.0-rc.23', artifactsDir: 'spec', currentPhase: 2, approvedPhases: [1, 2], completedPhases: [1, 2],
          artifactHashes: { '1': 'r', '2': hashArtifact(design) } };            // no lastApprovedHashes: pre-rc.29
        cascadeInvalidate(cfg, 1);
        cfg.approvedPhases = [1]; cfg.completedPhases = [1];
        write(dir, 'spec/01_REQUIREMENTS.json', JSON.stringify({ functional_requirements: [{ id: 'FR-001', title: 'Greeting', priority: 'MUST' }] }));
        cfg.artifactHashes['1'] = hashArtifact(fs.readFileSync(path.join(dir, 'spec/01_REQUIREMENTS.json'), 'utf8'));
        write(dir, 'spec/02_SYSTEM_DESIGN.md', edited ? design + '\nNow with gRPC.\n' : design);
        saveConfig(dir, cfg);
        const done = cli(dir, 'complete', 'architecture');
        assert.equal(done.status, 0, done.out);
        const r = cli(dir, 'approve', 'architecture');
        assert.equal(r.status, 0, r.out);
        assert.match(r.out, edited ? /RE-APPROVAL — 02_SYSTEM_DESIGN\.md was reset by an upstream change and DIFFERS/ : /RE-CONFIRMATION — 02_SYSTEM_DESIGN\.md is byte-identical/);
      } finally { cleanup(dir); }
    }
  });
});

const FEATURE_REQS = { functional_requirements: [{ id: 'FR-900', title: 'Reset', description: 'Shows "Password updated".', priority: 'MUST' }] };
const FEATURE_TCS  = { test_cases: [{ id: 'TC-RST-001h', requirement_id: 'FR-900' }] };

describe('(2) root drift is measured against the feature specs too', () => {
  function repo() {
    const dir = tmpDir();
    git(dir, 'init', '-q');
    write(dir, 'spec/01_REQUIREMENTS.json', JSON.stringify({ functional_requirements: [{ id: 'FR-001', title: 'Home' }] }));
    write(dir, 'spec/03_TEST_CASES.json', JSON.stringify({ test_cases: [{ id: 'TC-001h', requirement_id: 'FR-001' }] }));
    write(dir, 'spec/04_BUILD_REPORT.json', JSON.stringify({ test_files: ['tests/reset.test.js'] }));
    write(dir, 'features/reset/spec/01_REQUIREMENTS.json', JSON.stringify(FEATURE_REQS));
    write(dir, 'features/reset/spec/03_TEST_CASES.json', JSON.stringify(FEATURE_TCS));
    saveConfig(path.join(dir, 'features/reset'), { projectName: 'reset', aitriVersion: '2.2.0-rc.23', artifactsDir: 'spec', approvedPhases: [1, 2, 3, 4], completedPhases: [1, 2, 3, 4] });
    write(dir, 'src/reset.js', '/** @aitri-trace FR-ID: FR-900, FR-777 */\nexport const t = "Password updated";\n');
    write(dir, 'tests/reset.test.js', '// @aitri-tc TC-RST-001h\nassert.equal(t, "Password updated");\n');
    git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'base');
    const baseRef = git(dir, 'rev-parse', 'HEAD');
    write(dir, 'src/reset.js', '/** @aitri-trace FR-ID: FR-900, FR-777 */\nexport const t = "Password changed";\n');
    write(dir, 'tests/reset.test.js', '// @aitri-tc TC-RST-001h\nassert.equal(t, "Password changed");\n');
    git(dir, 'commit', '-qam', 'rename');
    saveConfig(dir, { projectName: 'p', aitriVersion: '2.2.0-rc.23', artifactsDir: 'spec', currentPhase: 4, approvedPhases: [1, 2, 3, 4], completedPhases: [1, 2, 3, 4],
      reconcileState: { baseRef, method: 'git', status: 'resolved' } });
    return dir;
  }

  it('the root reconcile briefing names the feature that owns the FR, the TC and the promised text', () => {
    const dir = repo();
    try {
      const { out } = cli(dir, 'reconcile');
      assert.match(out, /FRs traced:\s+\[reset\] FR-900 /);
      assert.match(out, /trace ids not in 01_REQUIREMENTS \(root or any feature\): FR-777/);
      assert.match(out, /TCs touched: \[reset\] TC-RST-001h\s+→ FRs \[reset\] FR-900/);
      assert.match(out, /− "Password updated"\s+in reset\/01_REQUIREMENTS\.json\s+— left test file\(s\): tests\/reset\.test\.js/);
    } finally { cleanup(dir); }
  });

  it('a malformed feature spec degrades the fact; the briefing still renders', () => {
    const dir = repo();
    try {
      fs.writeFileSync(path.join(dir, 'features/reset/spec/03_TEST_CASES.json'), '{ broken');
      const { out } = cli(dir, 'reconcile');
      assert.match(out, /FRs traced:\s+\[reset\] FR-900/);
      assert.match(out, /marker ids not in 03_TEST_CASES \(root or any feature\): TC-RST-001h/);
    } finally { cleanup(dir); }
  });

  it('an id two pipelines declare keeps both owners; with no features nothing changes', () => {
    const dir = tmpDir();
    try {
      write(dir, 'src/a.js', '// @aitri-trace FR-ID: FR-001\n');
      const base = { dir, config: {}, baseRef: '', method: 'mtime', files: ['src/a.js'],
        requirements: { functional_requirements: [{ id: 'FR-001' }] } };
      const shared = renderChangeImpact(computeChangeImpact({ ...base,
        featureSpecs: [{ name: 'x', requirements: { functional_requirements: [{ id: 'FR-001' }] } }] }));
      assert.match(shared, /FRs traced:\s+\[\(root\) \| x\] FR-001/);
      assert.match(renderChangeImpact(computeChangeImpact(base)), /FRs traced:\s+FR-001 /);
    } finally { cleanup(dir); }
  });
});

describe('(3b) a feature build approval does not send its own hold to the root', () => {
  it('says no command moves the feature baseline, and never prints --init for it', () => {
    const src = fs.readFileSync(path.join(ROOT, 'lib/commands/approve.js'), 'utf8');
    assert.match(src, /if \(featureRoot\) featureOwnHold\(baselineHold\);/);
    assert.match(src, /No command moves a feature's own baseline/);
    const fn = src.slice(src.indexOf('const featureOwnHold'), src.indexOf('const holdBlock'));
    assert.ok(!/--init/.test(fn));
  });
  it('the literal line names the feature pipelines even when the root has no spec', () => {
    const dir = tmpDir();
    try {
      const r = renderChangeImpact({ size: { files: 1, lines: { added: 1, removed: 1, matched: 1 }, testFilesTouched: 0 },
        literalHits: { hits: [], scanned: { removed: 1, added: 1, files: 1, matchedFiles: 1, totalFiles: 1 }, specs: [], featureCount: 2 } });
      assert.match(r, /appears in the text of the 2 feature pipeline\(s\)' spec/);
      assert.ok(!/text of ,/.test(r));
    } finally { cleanup(dir); }
  });
});

describe('(4) feature verify-complete routes an unchanged reset phase 5 to complete, not run-phase', () => {
  it('pins the branch on lastApprovedHashes and 05_TRACEABILITY.json', () => {
    const src = fs.readFileSync(path.join(ROOT, 'lib/commands/verify.js'), 'utf8');
    const i = src.indexOf('let deployIdentical');
    assert.ok(i > 0);
    const block = src.slice(i, src.indexOf('} else if (!phase5Approved)', i));
    assert.match(block, /lastApprovedHashes\?\.\['5'\]/);
    assert.match(block, /05_TRACEABILITY\.json/);
    assert.match(block, /complete\$\{sa\} deploy/);
  });
});

describe('(3) no printed route to a command that does not exist', () => {
  it('approve never composes `aitri feature reconcile`', () => {
    const src = fs.readFileSync(path.join(ROOT, 'lib/commands/approve.js'), 'utf8');
    assert.ok(!/\$\{sv\}reconcile/.test(src));
    const dir = tmpDir();
    try { assert.match(cli(dir, 'feature', 'reconcile', 'x').out, /Unknown feature sub-command|not.*project/i); } finally { cleanup(dir); }
  });
});
