/**
 * Reconcile-baseline hold at `approve 4` (WORKPLAN-1215 D1 / FB-LAB-1209, 2.2.0-rc.24).
 *
 * The defect: approving build stamped `reconcileState = resolved @ HEAD` unconditionally.
 * Every committed off-pipeline file since the previous baseline — whether `reconcile` had
 * already listed it as pending or nobody had run `reconcile` at all — was silently
 * baselined, bypassing all the gates `reconcile --resolve` exists for (TTY confirmation,
 * tests green at the verdict's ref, no blocking bugs, clean tree). Labs 1/2 reproduced it;
 * the field route "approve build advances the baseline automatically" rested on it.
 *
 * The rule: the baseline advances only over files a build report DECLARES
 * (`files_created` / `files_modified` / `test_files`) — and only a report WRITTEN SINCE
 * THE BASELINE counts: the approving pipeline's own, plus any pipeline whose report file
 * changed (committed or dirty) after the baseline commit. A committed behavioral file
 * since the baseline that no such report declares HOLDS the baseline where it was and is
 * named — `reconcile` classifies it, `--resolve` or the pipeline route advances it.
 *
 * Why "since the baseline" (2nd adversarial pass): with every report ever approved in the
 * union, a mature project has declared ~80 % of its tree (T-Ledger: 80 of 85 files touched
 * in the last 60 commits), so an off-pipeline bug fix to an already-built file was covered
 * by a report approved months ago. A declaration is bound to the build that made it; a
 * build that predates the baseline is already sealed and cannot vouch for new commits.
 * Why project-wide at all (1st pass): with the approving report alone, two features with
 * interleaved commits held the root baseline forever — each undeclared by the other.
 *
 * Honest ceiling (recorded, not hidden): the declaration is the agent's own claim. An agent
 * can launder an off-pipeline file by listing it in the build report — but then it is in
 * the artifact the human approves, on the checklist, instead of vanishing in a side effect.
 * Visible-and-attestable is the floor this closes; it is not a proof of provenance. Non-git
 * (mtime) projects have no committed-drift reader, so there the stamp stays unconditional.
 *
 * Frames: drift paths come from `changedBehavioralFiles` (pipeline-relative, `:/`-anchored
 * when outside the subtree, judged in the root's frame when a rootCtx is given); declared
 * paths are whatever the agent wrote (project-relative, sometimes `./`-prefixed or annotated
 * `"src/x.css (FR-801 …)"` — 7 of 15 T-Ledger features annotate every entry). Matching is
 * exact, or a `dir/` declaration covering its subtree, or a declaration WITH a directory
 * segment matching the drift path's tail (repo-relative declaration vs pipeline-relative
 * drift). A bare basename never covers the tree, and a longer declaration never covers a
 * shorter drift path — both were laundering directions the adversarial passes probed.
 */

import fs   from 'node:fs';
import path from 'node:path';
import { changedBehavioralFiles, gitDiffNames, gitPorcelainPaths, gitShowPrefix, isBehavioralInFrame, toPipelinePath } from './git-frame.js';
import { loadConfig, readArtifact, featuresDir, artifactPath } from './state.js';

/** Drift-side normalization: separators, `:/` anchor, `./`, leading slashes. No annotation strip. */
export function normPath(p) {
  return String(p || '').replace(/\\/g, '/').trim()
    .replace(/^:\//, '').replace(/^\.\//, '').replace(/^\/+/, '');
}

/** Declaration-side normalization: normPath + the trailing ` (…)` / ` — …` annotation dropped. */
export function normDeclaration(p) {
  return normPath(String(p || '').replace(/\s+(\(|—|–).*$/, ''));
}

/** Flat, normalized, de-duplicated list of every file one build report declares. */
export function declaredBuildFiles(report) {
  const out = new Set();
  for (const key of ['files_created', 'files_modified', 'test_files']) {
    const list = report && Array.isArray(report[key]) ? report[key] : [];
    for (const f of list) {
      if (typeof f !== 'string') continue;
      const n = normDeclaration(f);
      if (n) out.add(n);
    }
  }
  return [...out];
}

/** Does a drift path match any declared path? See the module header for the directions allowed. */
export function isDeclared(driftPath, declared) {
  const d = normPath(driftPath);
  if (!d) return false;
  for (const f of declared) {
    if (!f) continue;
    if (d === f) return true;
    if (f.endsWith('/') && d.startsWith(f)) return true;
    if (f.includes('/') && d.endsWith('/' + f)) return true;
  }
  return false;
}

/**
 * Repo-relative paths changed since `baseRef` (committed, ACMR) plus the dirty working
 * tree — the set a report file must appear in to count as "written since the baseline".
 * `null` when git cannot answer (callers then count only the approving report).
 */
function pathsTouchedSince(repoDir, baseRef) {
  try {
    const committed = gitDiffNames(repoDir, `${baseRef}..HEAD`, { diffFilter: 'ACMR' });
    let dirty = [];
    try { dirty = gitPorcelainPaths(repoDir); } catch { /* committed set is enough */ }
    return new Set([...committed, ...dirty].map(p => String(p).replace(/\\/g, '/')));
  } catch {
    return null;
  }
}

/**
 * Every file declared by a build report WRITTEN SINCE `baseRef` across the project: the
 * approving pipeline's own report(s) (`ownReports`, always counted) plus the root's and each
 * feature's `04_BUILD_REPORT.json` when that file itself changed after the baseline. A report
 * from a build the baseline already sealed vouches for nothing new. Tolerant: unreadable or
 * conflicted configs/reports contribute nothing and write nothing (tolerateConflict, no .bak).
 */
export function declaredFilesSince(rootDir, rootConfig, baseRef, ownReports = []) {
  const out = new Set();
  const add = (report) => { for (const f of declaredBuildFiles(report)) out.add(f); };
  const ownOnly = () => { for (const r of ownReports) add(r); return [...out]; };
  if (!rootDir) return ownOnly();

  const prefix  = gitShowPrefix(rootDir);            // null → not a git repo
  const touched = (prefix !== null && baseRef) ? pathsTouchedSince(rootDir, baseRef) : null;
  if (!touched) return ownOnly();                     // git cannot answer → own reports only
  // The approving report follows the SAME rule — re-approving a report the baseline already
  // sealed, byte-identical, after an off-pipeline edit to a file it declared, is the
  // laundering case, not a build.

  const consider = (pipelineDir, cfg) => {
    try {
      const abs = artifactPath(pipelineDir, cfg, '04_BUILD_REPORT.json');
      const repoRel = (prefix + path.relative(rootDir, abs)).replace(/\\/g, '/');
      if (!touched.has(repoRel)) return;
      const raw = readArtifact(pipelineDir, '04_BUILD_REPORT.json', cfg?.artifactsDir || '');
      if (raw) add(JSON.parse(raw));
    } catch { /* absent or malformed — contributes nothing */ }
  };

  consider(rootDir, rootConfig);
  try {
    const fdir = featuresDir(rootDir, rootConfig);
    if (fs.existsSync(fdir)) {
      for (const e of fs.readdirSync(fdir, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        const featureDir = path.join(fdir, e.name);
        let cfg;
        try { cfg = loadConfig(featureDir, { tolerateConflict: true }); } catch { continue; }
        if (!cfg || cfg.parseError) continue;
        consider(featureDir, cfg);
      }
    }
  } catch { /* no features dir */ }
  return [...out];
}

/**
 * Decide whether `approve 4` may advance the reconcile baseline for `dir`.
 * Returns `null` when it may (no prior git baseline, or every committed behavioral file
 * since it is declared). Otherwise `{ undeclared: string[] }` — the committed files no
 * since-baseline report declares — or `{ unreachable: true }` when the recorded baseline no
 * longer resolves (B4 doctrine: unknown is not clean; `reconcile --init` re-baselines).
 * `rootCtx` (feature holds): judge out-of-subtree paths in the root's frame, so root and
 * sibling ARTIFACTS under a contained layout never read as feature drift.
 */
export function computeBaselineHold(dir, config, declared, rootCtx = null) {
  const prev = config?.reconcileState;
  if (!prev?.baseRef || prev.method !== 'git') return null;
  let drift;
  try {
    drift = changedBehavioralFiles(dir, prev.baseRef, config, rootCtx);
  } catch {
    return { unreachable: true };
  }
  const undeclared = drift.filter(f => !isDeclared(f, declared));
  return undeclared.length ? { undeclared } : null;
}

/**
 * Declared build files with uncommitted changes (staged, unstaged, untracked) — git only.
 * The baseline is the committed HEAD, so a declared file committed AFTER `approve 4` lands
 * past the baseline and reads as off-pipeline drift at the next `reconcile` (lab 2: seven
 * extra commands). Fail-open: [] when git is unavailable.
 */
export function uncommittedDeclaredFiles(dir, config, declared, rootCtx = null) {
  try {
    const prefix = gitShowPrefix(dir) || '';
    return gitPorcelainPaths(dir)
      .filter(f => isBehavioralInFrame(f, prefix, config, rootCtx))
      .map(f => toPipelinePath(f, prefix))
      .filter(f => isDeclared(f, declared));
  } catch {
    return [];
  }
}
