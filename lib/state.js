/**
 * Module: Aitri State Manager
 * Purpose: Load/save .aitri config and read project artifacts.
 *          Shared by CLI and MCP server.
 */

import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { execSync } from 'child_process';

const CONFIG_FILE = '.aitri';
const LOCAL_FILE  = 'local.json';

// Per-machine fields (ADR-045). These live in the gitignored `.aitri.local` (a sibling
// of the shared, tracked `.aitri` config file); everything else is shared, in `.aitri`.
// Denylist by design: any NEW field defaults to shared/tracked — the safe default for the
// integration contract (a shared field going local is invisible to teammates and breaks
// the contract; the reverse is only git noise).
const LOCAL_FIELDS = ['lastSession', 'reconcileState', 'sessionContext'];

const DEFAULTS = { currentPhase: 0, approvedPhases: [], completedPhases: [] };

/** Deep structural equality (order-independent for objects, order-sensitive for arrays). */
function deepEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
}

/**
 * Canonical phase-key form. Core phases are stored as numbers (1-5);
 * optional phases are stored as strings ('ux', 'discovery', 'review').
 *
 * If a numeric string sneaks into a phase-key array (canary 2026-04-27 saw
 * `approve ux` route to `requirements` instead of `architecture`, hypothesis:
 * approvedPhases was persisted as `["1"]` instead of `[1]`), `Set.has(1)`
 * misses and the next-action emitter picks the wrong branch. We canonicalise
 * at both load and save boundaries so downstream `Set.has(<number>)` and
 * alias matches work regardless of which write-path produced the value.
 */
function canonicalPhaseKey(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return value;
}

// Genuine array fields in the config. A hand-edited valid-JSON `.aitri` that gives one
// of these the wrong type (e.g. `"approvedPhases": {}`) would otherwise crash the snapshot
// SSoT (resume/status/validate) with a raw `.map`/`.has` stack. Coerce present-but-not-array
// to [] and warn — never touch object fields (rejections, frSnapshots, artifactHashes).
const ARRAY_FIELDS = ['approvedPhases', 'completedPhases', 'driftPhases', 'cascadedPhases', 'events'];

function coerceArrayFields(config) {
  for (const k of ARRAY_FIELDS) {
    if (k in config && !Array.isArray(config[k])) {
      process.stderr.write(`[aitri] Warning: .aitri field "${k}" is malformed (expected an array) — coercing to []\n`);
      config[k] = [];
    }
  }
  return config;
}

function canonicalisePhaseArrays(config) {
  for (const k of ['approvedPhases', 'completedPhases', 'driftPhases']) {
    if (Array.isArray(config[k])) {
      config[k] = config[k].map(canonicalPhaseKey);
    }
  }
  return config;
}

/**
 * Whether `.aitri` is a directory — the rare collision layout (a pre-existing `.aitri`
 * folder), where the shared config lives at `.aitri/config.json`. The normal layout is
 * `.aitri` as a single file (shared) + `.aitri.local` sibling (per-machine), ADR-045.
 */
function isDirLayout(dir) {
  try { return fs.statSync(path.join(dir, CONFIG_FILE)).isDirectory(); }
  catch { return false; }
}

/**
 * Resolve the shared config path: `.aitri` (the normal single file) or
 * `.aitri/config.json` (the directory-collision layout).
 */
export function configFilePath(dir) {
  const p = path.join(dir, CONFIG_FILE);
  return isDirLayout(dir) ? path.join(p, 'config.json') : p;
}

/**
 * Resolve the per-machine local path (ADR-045): `.aitri.local`, a sibling of the
 * `.aitri` config file — or `.aitri/local.json` in the directory-collision layout.
 */
function localFilePath(dir) {
  return isDirLayout(dir) ? path.join(dir, CONFIG_FILE, LOCAL_FILE) : path.join(dir, CONFIG_FILE + '.local');
}

export function hashArtifact(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

/**
 * Canonical hash of the test-results file for the run-binding (Finding 1, rc.129).
 * verify-run / tc verify stamp this on their in-memory JSON.stringify output (LF, no
 * trailing newline, no BOM); verify-complete re-reads the file from disk and compares.
 * Between those two commands an EXTERNAL writer can rewrite byte-level whitespace WITHOUT
 * changing any result — an editor's "insert final newline", a JSON format/pre-commit hook,
 * or git's autocrlf on a cross-machine checkout (the team/CI handoff the committed .aitri
 * exists to serve). Hashing raw bytes then false-blocks a legitimate run with a misleading
 * "hand-edited" message. Normalize to a canonical form (strip BOM, CRLF→LF, trim trailing
 * whitespace) on BOTH the stamp and the check so a whitespace/EOL-only difference matches —
 * while any REAL edit (a flipped status, a changed count, an added field) still changes
 * non-whitespace bytes and is caught, since JSON carries no data in inter-token whitespace.
 * Kept separate from hashArtifact (which backs drift detection over phase artifacts, a
 * distinct contract that must stay byte-exact).
 */
export function hashResultsFile(content) {
  // Per-line trailing-whitespace strip added rc.148 (adversarial-pass follow-up): a
  // trim-trailing-whitespace format hook edits per-line, not only at EOF; without the /m
  // strip that legitimate rewrite reported "tampered" on every read surface. Hash-stable
  // for any file with no per-line trailing whitespace (JSON.stringify never emits it), so
  // existing stamps keep matching. Honest ceiling: a re-INDENT (2\u21924 spaces) still
  // mismatches \u2014 leading whitespace can't be stripped without JSON-aware canonicalization,
  // which would invalidate every existing stamp; the recovery is one verify-run re-run.
  const canonical = String(content)
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\s+$/, '');
  return hashArtifact(canonical);
}

/**
 * Run-binding state of `04_TEST_RESULTS.json` on disk vs the stamp in `.aitri`
 * (UPLAN-0703 B3). SSoT for every read surface \u2014 snapshot/validate/health/phase5
 * must all report the SAME binding truth instead of trusting the sticky
 * `verifyPassed` boolean (which stays true after the results file is rewritten).
 * Returns:
 *   'bound'        \u2014 file exists and its canonical hash matches `verifyResultsHash`
 *   'mismatch'     \u2014 file exists but no longer matches the stamp (edited after the run)
 *   'no-stamp'     \u2014 no run-binding recorded (no sanctioned run produced this file)
 *   'missing-file' \u2014 the results file is absent from disk
 * Pure: no mutation, no throw. `dir` is the pipeline dir; `config` is a loaded config.
 * Honest ceiling: 'bound' means "matches the recorded stamp", not "unforgeable" \u2014 an
 * agent that rewrote both the file and `verifyResultsHash` reports 'bound'. This closes
 * the read-side "pass once, then rewrite the results" window across all surfaces.
 */
/**
 * VERIFY-EXIT-GATE-0928 (rc.21, ADR-095) — the dispatches of a verify-run whose EXIT CODE says
 * red while the parsed TCs say nothing failed. One predicate for the three readers (verify-run's
 * Z1 reset, verify-complete's refusal, the snapshot's ladder + ADR-093 blanket) so they cannot
 * disagree. Reads the 04_TEST_RESULTS.json document (or the in-memory object verify-run is about
 * to write) — never `.aitri`.
 *   - Only numeric non-zero exits count. `exit_code: null` (all-manual run) and an ABSENT
 *     `e2e_exit_code` (killed e2e dispatch — recorded as `e2e_run`, already reset by Z1) are
 *     not applicable.
 *   - Only UNEXPLAINED reds: with `summary.failed > 0` the parsed failure owns the exit — the
 *     failing-TC refusal / stub prompt handle it (an unguarded check would dead-end the stub
 *     acknowledgement path).
 *   - The main runner's exit is exempt when a THRESHOLD coverage gate row reads `fail`: Aitri
 *     itself injected the coverage flag, and a runner-level coverage threshold (vitest/jest
 *     config, pytest --cov-fail-under) makes a green suite exit 1 — that verdict belongs to the
 *     coverage gate row, which honours `required`. `error` (not measured) does NOT exempt: an
 *     unmeasured coverage explains nothing about the exit.
 * @returns {Array<{dispatch: 'runner'|'e2e', exit_code: number}>} empty = nothing unexplained
 */
export function unexplainedRedExits(results) {
  if (!results || typeof results !== 'object') return [];
  if ((Number(results.summary?.failed) || 0) > 0) return [];
  const gates = Array.isArray(results.quality_gates) ? results.quality_gates : [];
  const coverageExplainsRunner = gates.some(g => g && g.threshold != null && g.status === 'fail');
  const out = [];
  if (typeof results.exit_code === 'number' && results.exit_code !== 0 && !coverageExplainsRunner)
    out.push({ dispatch: 'runner', exit_code: results.exit_code });
  if (typeof results.e2e_exit_code === 'number' && results.e2e_exit_code !== 0)
    out.push({ dispatch: 'e2e', exit_code: results.e2e_exit_code });
  return out;
}

export function verifyResultsBinding(dir, config) {
  const stamp = config && config.verifyResultsHash;
  if (!stamp) return 'no-stamp';
  const p = artifactPath(dir, config, '04_TEST_RESULTS.json');
  if (!fs.existsSync(p)) return 'missing-file';
  let content;
  try { content = readArtifactFile(p); } catch { return 'missing-file'; }
  return hashResultsFile(content) === stamp ? 'bound' : 'mismatch';
}

const warnedLocalFiles = new Set();   // B5: once-per-file ignored-shared-keys warning

export function loadConfig(dir, { tolerateConflict = false } = {}) {
  const p = configFilePath(dir);
  if (!fs.existsSync(p)) return { ...DEFAULTS };

  let raw;
  let text = '';
  try {
    // Strip BOM if present (added by some text editors)
    text = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
    raw = JSON.parse(text);
  } catch {
    // An unresolved git merge conflict leaves marker lines (<<<<<<< / >>>>>>>) in the
    // *committed* `.aitri` — which is invalid JSON. The old behavior reset to DEFAULTS,
    // silently wiping the shared pipeline state (currentPhase, approvedPhases, drift
    // baseline) the moment any command ran after a merge — exactly the team case the
    // committed `.aitri` exists to serve. Refuse instead of resetting: the operator must
    // resolve the conflict, not have Aitri quietly discard their pipeline (G-4, 2026-06-28).
    // Throw, not process.exit — state.js is a library (per its header), so a CLI caller's
    // dispatcher catches this and prints guidance; a non-CLI caller handles it as it sees fit.
    // Match only the unambiguous angle-bracket markers: a stray `=======` line can appear in
    // unrelated malformed content, but a real git conflict always carries `<<<<<<<`/`>>>>>>>`.
    if (/^(<{7}|>{7})/m.test(text)) {
      // The snapshot aggregator reads MANY configs and must stay resilient — it passes
      // tolerateConflict so a single conflicted feature config degrades to a flagged
      // parseError entry rather than aborting the whole read-only view.
      if (tolerateConflict) return { ...DEFAULTS };
      throw new Error(
        `.aitri has unresolved git merge conflict markers: ${p}\n` +
        `   Resolve the conflict in .aitri and retry. Aitri will NOT reset the file — that ` +
        `would discard your shared pipeline state (approvals, current phase, drift baseline).`
      );
    }
    // Any OTHER malformed `.aitri` gets the same refuse-don't-reset treatment as the
    // conflict case (UPLAN-0703 B6, extending G-4): the old path warned, backed up, and
    // returned DEFAULTS — and the next state-MUTATING command then saved that
    // DEFAULTS-derived object, silently wiping approvals/hashes/drift baseline. A backup
    // is still written (recovery aid), but the caller is refused. The read-only snapshot
    // aggregator keeps its tolerateConflict escape: it degrades a broken FEATURE config to
    // a flagged parseError entry instead of aborting the whole view — and it never writes.
    // (Corrupt `.aitri.local` stays lenient below — per-machine, re-establishable, low blast.)
    if (tolerateConflict) return { ...DEFAULTS };
    try { fs.copyFileSync(p, p + '.bak'); } catch {}
    throw new Error(
      `.aitri is not valid JSON: ${p}\n` +
      `   Restore it from git: git checkout -- .aitri\n` +
      `   (.aitri.bak is a copy of the BROKEN file, kept for inspection only — do NOT restore from it.)\n` +
      `   Aitri will NOT reset the pipeline — that would discard your shared state ` +
      `(approvals, current phase, drift baseline).`
    );
  }

  // Split layout (ADR-045): merge the per-machine local file over the shared config so
  // the rest of the codebase still sees ONE config object. A missing local file is the
  // normal case for a fresh clone / legacy project; a malformed one is non-fatal (it is
  // per-machine and re-establishable).
  let local = {};
  const lp = localFilePath(dir);
  if (fs.existsSync(lp)) {
    try { local = JSON.parse(fs.readFileSync(lp, 'utf8').replace(/^\uFEFF/, '')); }
    catch { local = {}; }
  }

  // Read-side partition (UPLAN-0703 B5): only LOCAL_FIELDS may come from `.aitri.local`.
  // The write side has always partitioned strictly (saveConfig), but the read side merged
  // `{...raw, ...local}` — so a SHARED key that ever landed in the local file (hand edit,
  // old CLI, restored backup) silently shadowed committed team state, and the next
  // saveConfig PROMOTED the local value into the committed file. Shared keys found in the
  // local file are ignored with a one-line warning naming them.
  const localFiltered = {};
  const ignoredSharedKeys = [];
  for (const [k, v] of Object.entries(local)) {
    if (LOCAL_FIELDS.includes(k)) localFiltered[k] = v;
    else ignoredSharedKeys.push(k);
  }
  if (ignoredSharedKeys.length) {
    // Warn once per file per process — loadConfig runs several times per command, and a
    // legacy .aitri.local carrying old shared keys would otherwise repeat this every call.
    const warnKey = lp + '|' + ignoredSharedKeys.join(',');
    if (!warnedLocalFiles.has(warnKey)) {
      warnedLocalFiles.add(warnKey);
      process.stderr.write(
        `[aitri] Warning: .aitri.local contains shared field(s) ignored on read: ` +
        `${ignoredSharedKeys.join(', ')} — the committed .aitri is authoritative for them; ` +
        `remove them from .aitri.local.\n`
      );
    }
  }

  // Merge defaults so missing fields never cause undefined errors (backward compat)
  return canonicalisePhaseArrays(coerceArrayFields({ ...DEFAULTS, ...raw, ...localFiltered }));
}

/**
 * True when `dir` already has an Aitri config file (either the flat `.aitri` or the
 * directory-collision `.aitri/config.json` layout). Lets callers detect an existing
 * pipeline without resolving the layout themselves — the path knowledge stays here.
 */
export function configExists(dir) {
  return fs.existsSync(configFilePath(dir));
}

const LOCK_FILE      = '.aitri.lock';
const LOCK_STALE_MS  = 5000;

function acquireLock(dir) {
  const lockPath = path.join(dir, LOCK_FILE);
  try {
    const fd = fs.openSync(lockPath, 'wx');  // O_EXCL — atomic on POSIX
    fs.closeSync(fd);
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    // Lock exists — check if stale
    try {
      const age = Date.now() - fs.statSync(lockPath).mtimeMs;
      if (age > LOCK_STALE_MS) {
        process.stderr.write(`[aitri] Warning: stale lock removed (${Math.round(age / 1000)}s old)\n`);
        fs.unlinkSync(lockPath);
        const fd = fs.openSync(lockPath, 'wx');
        fs.closeSync(fd);
      } else {
        throw new Error(
          `[aitri] State file locked — another process may be writing.\n` +
          `  Remove ${lockPath} if this persists.`
        );
      }
    } catch (e2) {
      if (e2.message.includes('locked')) throw e2;
      // A vanished lock (ENOENT — another process released it mid-check) is safe
      // to proceed past silently. Any OTHER failure (e.g. EACCES on stat/unlink)
      // means we could not establish lock state: still proceed best-effort, but
      // SURFACE it — a silent unlocked write is the real hazard, not the proceed.
      if (e2.code !== 'ENOENT')
        process.stderr.write(
          `[aitri] Warning: could not verify the state lock (${e2.code || e2.message}); ` +
          `proceeding best-effort. Avoid running concurrent aitri processes on this project.\n`
        );
    }
  }
}

function releaseLock(dir) {
  try { fs.unlinkSync(path.join(dir, LOCK_FILE)); } catch { /* already removed — fine */ }
}

/**
 * Atomic write: temp file in the SAME directory as dest (same filesystem → no EXDEV
 * on tmpfs), then rename. Creates the destination directory if needed (the `.aitri/`
 * split layout). Tmp name is unique per dest + pid so two writes in one save never
 * collide.
 */
export function atomicWrite(dest, content) {
  const destDir = path.dirname(dest);
  fs.mkdirSync(destDir, { recursive: true });
  const tmp = path.join(destDir, `.tmp-${process.pid}-${path.basename(dest)}`);
  try {
    fs.writeFileSync(tmp, content);
    fs.renameSync(tmp, dest);
  } finally {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
  }
}

/**
 * Split-layout write (ADR-045). `local.json` is written every time (gitignored — churn
 * is free). `config.json` is written ONLY when a shared field other than `updatedAt`
 * actually changed, so a local-only change (e.g. lastSession) does not bump `updatedAt`
 * and re-dirty the tracked file — that churn is exactly the noise the split removes.
 */
function saveSplit(dir, config) {
  const local = {}, shared = {};
  for (const [k, v] of Object.entries(config)) {
    (LOCAL_FIELDS.includes(k) ? local : shared)[k] = v;
  }

  atomicWrite(localFilePath(dir), JSON.stringify(local, null, 2));

  const cp = configFilePath(dir);
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(cp, 'utf8').replace(/^\uFEFF/, '')); } catch { prev = null; }

  // ADV-0622-23: normalize through a JSON round-trip before comparing — a shared field
  // set `= undefined` (rather than deleted) is dropped by JSON.stringify on write, so the
  // on-disk shape never carries it; comparing the raw in-memory object (which still has the
  // `undefined` key) against the parsed prev would mismatch and re-dirty `.aitri` every save.
  const strip = (o) => { if (!o) return null; const { updatedAt, ...rest } = JSON.parse(JSON.stringify(o)); return rest; };
  if (prev === null || !deepEqual(strip(shared), strip(prev))) {
    atomicWrite(cp, JSON.stringify({ ...shared, updatedAt: new Date().toISOString() }, null, 2));
  }
}

export function saveConfig(dir, config) {
  acquireLock(dir);
  try {
    canonicalisePhaseArrays(config);
    // Always split (ADR-045): shared fields → `.aitri`, per-machine → `.aitri.local`.
    // An old single-file `.aitri` (with per-machine fields inline) auto-migrates on its
    // first save — the shared file is rewritten without them and `.aitri.local` appears.
    saveSplit(dir, config);
  } finally {
    releaseLock(dir);
  }
}

/**
 * Resolve the path to an Aitri pipeline artifact.
 * Respects config.artifactsDir ('spec' for new projects, '' for old projects).
 */
export function artifactPath(dir, config, name) {
  const d = config?.artifactsDir || '';
  return d ? path.join(dir, d, name) : path.join(dir, name);
}

// ── Layout helpers (LAYOUT-1, ADR-049) ────────────────────────────────────────
//
// A consumer project has one of two layouts:
//   - flat (legacy):  IDEA.md, idea_context/, BACKLOG.md, features/ at the project
//     root; artifacts in `artifactsDir` ('spec' or '' for pre-v0.1.20 projects).
//   - contained:      everything Aitri-owned under `<layoutRoot>/` (the folder is
//     named 'aitri'); the root unit lives in `<layoutRoot>/product/` and features
//     in `<layoutRoot>/features/`. Artifacts: artifactsDir = 'aitri/product/spec'.
//
// `config.layoutRoot` is '' / absent for flat, 'aitri' for contained (additive
// field — old consumers that only read artifactsDir keep working). The structure
// UNDER layoutRoot is convention, not config — like 'spec' already is for features.
// `.aitri` itself ALWAYS stays at the project root: project identity (and
// findProjectRoot) is layout-independent. Feature directories keep their internal
// flat shape — a feature's own config never carries layoutRoot.
//
// Helpers come in two forms: *Subdir() returns the path RELATIVE to the project
// dir (composes with readArtifact / listAssets), the rest return absolute paths.
// They accept any config-like object exposing `layoutRoot`.

/** Relative subdir of the root unit: '' (flat) or '<layoutRoot>/product'. */
export function productSubdir(config) {
  const lr = config?.layoutRoot || '';
  return lr ? path.join(lr, 'product') : '';
}

/** Relative subdir of the root unit's context folder: 'idea_context' or '<layoutRoot>/product/idea_context'. */
export function ideaContextSubdir(config) {
  return path.join(productSubdir(config), 'idea_context');
}

/** Absolute path of the seed brief (IDEA.md). */
export function ideaPath(dir, config) {
  return path.join(dir, productSubdir(config), 'IDEA.md');
}

/** Absolute path of the root unit's context folder. */
export function ideaContextDir(dir, config) {
  return path.join(dir, ideaContextSubdir(config));
}

/** Absolute path of BACKLOG.md — project-level, lives at the container root (not inside the unit). */
export function backlogMdPath(dir, config) {
  return path.join(dir, config?.layoutRoot || '', 'BACKLOG.md');
}

/** Absolute path of the features/ collection. */
export function featuresDir(dir, config) {
  return path.join(dir, config?.layoutRoot || '', 'features');
}

/**
 * Seed-brief lifecycle (rc.80, ADR-050). One rule for both unit kinds:
 * the seed file is `IDEA.md` for the root unit (at the unit root) and
 * `FEATURE_IDEA.md` for a feature (no materialized copy — the rc.80 change).
 * On approve of Phase 1 the seed is absorbed into 01_REQUIREMENTS.json#
 * original_brief and the FILE is MOVED to `archive/` inside its unit —
 * never deleted (pre-rc.80 behavior), never left in place to rot as stale
 * intent. `archive/` is a historical record: agents are instructed to never
 * read it as current intent (AGENTS.md), and Aitri never lists it in briefings.
 */

/** Absolute path of a pipeline's seed brief. featureRoot ⇒ feature scope. */
export function seedPath(dir, config, featureRoot) {
  return featureRoot ? path.join(dir, 'FEATURE_IDEA.md') : ideaPath(dir, config);
}

/** Absolute path of the unit's archive folder (historical seeds live here). */
export function seedArchiveDir(dir, config, featureRoot) {
  return featureRoot
    ? path.join(dir, 'archive')
    : path.join(dir, productSubdir(config), 'archive');
}

/**
 * Layout-resolved DISPLAY paths for rendered emission surfaces (templates/AGENTS.md
 * via agent-files.js, phase briefings) — always POSIX, relative to the project root,
 * so an agent can use them literally in either layout. SPEC_DIR is '.' for legacy
 * root-artifact projects (artifactsDir === ''), so '{{SPEC_DIR}}/BUGS.json' stays a
 * valid relative path there too.
 */
export function layoutEmissionVars(config) {
  const lr   = config?.layoutRoot || '';
  const unit = lr ? `${lr}/product` : '';
  const inUnit = (name) => (unit ? `${unit}/${name}` : name);
  // Root-artifact aliases ('', undefined, '.') all render '.': artifactPath
  // resolves every one of them to the project root, and undefined IS the
  // pre-v0.1.20 root-artifact state (Phase-D canary Drafts/T) — rendering
  // 'spec' for it pointed agents at a folder that does not exist.
  const adir = config?.artifactsDir;
  const rootArtifacts = adir === '' || adir === undefined || adir === '.';
  return {
    IDEA_FILE:        inUnit('IDEA.md'),
    IDEA_CONTEXT_DIR: inUnit('idea_context'),
    SPEC_DIR:         rootArtifacts ? '.' : String(adir).replace(/\\/g, '/'),
    FEATURES_DIR:     lr ? `${lr}/features` : 'features',
    BACKLOG_FILE:     lr ? `${lr}/BACKLOG.md` : 'BACKLOG.md',
  };
}

const EVENT_CAP = 20;

/**
 * Append a pipeline event to config.events (capped at EVENT_CAP).
 * Mutates config in place — caller must saveConfig afterwards.
 *
 * @param {object} config - Mutable config object from loadConfig().
 * @param {'completed'|'approved'|'rejected'} event - Event type.
 * @param {number|string} phase - Phase identifier.
 * @param {object} [extra] - Optional extra fields (e.g. { feedback }).
 */
export function appendEvent(config, event, phase, extra = {}) {
  if (!Array.isArray(config.events)) config.events = [];
  config.events.push({ at: new Date().toISOString(), event, phase, ...extra });
  config.events = trimEvents(config.events);
}

// WORKPLAN-1215 B1 (rc.32, ADR-099): approval-class events are the pipeline's only durable
// record of HOW each gate was passed (afterDrift / afterEdit / via / interactive / agent /
// version). Under a flat 20-cap they were the first thing to evaporate — 0 `approved` events
// left in 3 of 4 mature consumer roots — while verify/reconcile churn filled the log. The cap
// now applies to the OTHER events; approval-class events keep their own, larger ceiling.
// Order is preserved (time-ordered array), so a tail reader (`slice(-20)`) sees what it saw.
const APPROVAL_EVENTS = new Set(['approved', 'rejected']);
export const APPROVAL_EVENT_CAP = 60;
export function isApprovalEvent(e) { return !!e && APPROVAL_EVENTS.has(e.event); }

/** Trim an events array: non-approval events to EVENT_CAP, approval events to APPROVAL_EVENT_CAP, oldest first. */
export function trimEvents(events) {
  const list = Array.isArray(events) ? events : [];
  let others = list.filter(e => !isApprovalEvent(e)).length;
  let approvals = list.length - others;
  const out = [];
  for (const e of list) {               // oldest first: drop while over the ceiling for its class
    if (isApprovalEvent(e)) {
      if (approvals > APPROVAL_EVENT_CAP) { approvals--; continue; }
    } else if (others > EVENT_CAP) { others--; continue; }
    out.push(e);
  }
  return out;
}

/**
 * How the approvals on record were run — a TRANSPORT fact, never evidence of human review
 * (ADR-040: a PTY agent reads interactive; the sanctioned chat-confirmed agent call reads
 * non-interactive). Counts only `approved` events that carry the rc.32 `interactive` field;
 * older ones are reported as `unrecorded`.
 */
export function approvalTransportSummary(events) {
  const out = { interactive: 0, nonInteractive: 0, unrecorded: 0, agents: {} };
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || e.event !== 'approved') continue;
    if (e.interactive === true) out.interactive++;
    else if (e.interactive === false) {
      out.nonInteractive++;
      const a = typeof e.agent === 'string' && e.agent ? e.agent : 'unknown';
      out.agents[a] = (out.agents[a] || 0) + 1;
    } else out.unrecorded++;
  }
  return out;
}

// ── Last Session (auto-checkpoint) ────────────────────────────────────────────

/**
 * Detect the current agent from well-known environment variables.
 * Returns a short identifier or 'unknown'.
 */
export function detectAgent() {
  const env = process.env;
  // Exact harness-variable names only — never a prefix or an `*_API_KEY` (a Claude Code
  // session may carry GEMINI_API_KEY; that is a credential, not the driver). Verified live
  // for Claude Code (rc.32): it exports CLAUDECODE=1 and CLAUDE_CODE_ENTRYPOINT; the two
  // names below them were never set by any release and read `unknown` in 41/41 field
  // pipelines. Kept for compatibility. The other drivers' names are unverified.
  if (env.CLAUDECODE)              return 'claude';
  if (env.CLAUDE_CODE_ENTRYPOINT)  return 'claude';
  if (env.CLAUDE_CODE)          return 'claude';
  if (env.CLAUDE_CODE_ENTRY)    return 'claude';
  if (env.CODEX_CLI)            return 'codex';
  if (env.GEMINI_CLI)           return 'gemini';
  if (env.OPENCODE)             return 'opencode';
  if (env.CURSOR_TRACE_ID)     return 'cursor';
  return 'unknown';
}

/**
 * Gather list of files changed since last checkpoint via git diff.
 * Returns array of relative paths, or empty array if git is unavailable.
 */
function getFilesTouched(dir) {
  // stderr is silenced via stdio (cross-platform), NOT a POSIX stderr-to-null-device
  // redirect: execSync runs through cmd.exe on Windows, which cannot parse the POSIX
  // null path and prints "The system cannot find the path specified." to the inherited
  // stderr on every state-mutating command (writeLastSession runs on complete/approve/
  // checkpoint). The HEAD→plain fallback (was a shell `||`) covers repos with no commits
  // yet, where `git diff --name-only HEAD` exits non-zero. See CHANGELOG: TPA-10.
  const opts = { cwd: dir, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] };
  try {
    return execSync('git diff --name-only HEAD', opts).trim().split('\n').filter(Boolean);
  } catch {
    try {
      return execSync('git diff --name-only', opts).trim().split('\n').filter(Boolean);
    } catch {
      return [];
    }
  }
}

/**
 * Write lastSession to config. Called automatically by state-mutating commands.
 * Mutates config in place — caller must saveConfig afterwards.
 *
 * @param {object} config - Mutable config object.
 * @param {string} dir - Project root.
 * @param {string} event - What triggered the checkpoint (e.g. 'complete requirements').
 * @param {string} [context] - Optional agent/user-provided context.
 */
export function writeLastSession(config, dir, event, context) {
  const files = getFilesTouched(dir);
  config.lastSession = {
    at: new Date().toISOString(),
    agent: detectAgent(),
    event,
    ...(files.length > 0 && { files_touched: files }),
    ...(context && { context }),
  };
}

/**
 * Persist the narrative session context (the "what/why/next" thread) in a field
 * that SURVIVES later state transitions — unlike lastSession, which every
 * state-mutating command overwrites (so context written via `checkpoint --context`
 * used to be wiped by the next `approve`/`complete`). Per-machine (.aitri.local):
 * the narrative is a personal thread; cross-dev action traceability lives in the
 * shared events[]. Carries its own timestamp so `resume` can flag staleness.
 * (TPA-5, third-party adopter A9. No LLM call — this is the free, mechanical half;
 * the agent still writes the text, Aitri only stops losing it.)
 * Mutates config in place — caller must saveConfig afterwards.
 *
 * @param {object} config - Mutable config object.
 * @param {string} text - The narrative context to persist.
 */
export function writeSessionContext(config, text, stateAtSave) {
  // stateAtSave (optional, 2.2.0-rc.14): the mechanical counts the narrative was written
  // against — { activeBugs, fixedBugs, openBacklog }. `resume` diffs them against the live
  // snapshot so the narrative is flagged stale BY CONTENT (bug/backlog state moved), not
  // only by time. Written by `checkpoint --context`; absent on pre-rc.14 narratives.
  config.sessionContext = {
    text,
    at: new Date().toISOString(),
    ...(stateAtSave && typeof stateAtSave === 'object' ? { stateAtSave } : {}),
  };
}

/**
 * Record the FR-id set a downstream phase was approved against (TPA-5's sibling,
 * TPA-11). When a later upstream requirements change cascades this phase, run-phase
 * diffs the CURRENT FR ids against this snapshot and shows the agent exactly which
 * FRs were added/removed since — so the re-derivation is directed, not blind, and
 * the newly-added FR is not silently re-omitted. Shared state (a teammate re-deriving
 * sees the same delta). Mutates config in place — caller must saveConfig afterwards.
 *
 * @param {object} config - Mutable config object.
 * @param {(number|string)} phaseKey
 * @param {string[]} frIds - FR ids from 01_REQUIREMENTS.json at approval time.
 */
export function writeFrSnapshot(config, phaseKey, frIds) {
  if (!config.frSnapshots || typeof config.frSnapshots !== 'object' || Array.isArray(config.frSnapshots))
    config.frSnapshots = {};
  config.frSnapshots[String(phaseKey)] = frIds;
}

/** Key-order-independent serialization (arrays keep order) — so a re-saved file hashes the same. */
function canonicalJson(v) {
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
  if (v && typeof v === 'object')
    return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
  return JSON.stringify(v) ?? 'null';
}

/**
 * FB-SCOPE-CHANGE-0914 Cause C (rc.23): per-FR content hash of 01_REQUIREMENTS.json — the FR
 * object itself plus every user story whose `requirement_id` points at it (their acceptance
 * criteria live there, phase1.js). The id-set snapshot above cannot see the "changed my mind"
 * case: an FR whose text, priority or criteria changed but kept its id (field: T-Ledger
 * `transferencias`, one string inside a kept FR — no hint, blind re-derivation). Canonical key
 * order so a re-serialized file does not read as "every FR modified".
 * @returns {Object<string, string>} FR id → sha256 (short, 16 hex)
 */
export function computeFrContentHashes(requirements) {
  const out = {};
  if (!requirements || typeof requirements !== 'object') return out;
  const frs     = Array.isArray(requirements.functional_requirements) ? requirements.functional_requirements : [];
  const stories = Array.isArray(requirements.user_stories) ? requirements.user_stories : [];
  const byId = (a, b) => String(a?.id ?? canonicalJson(a)).localeCompare(String(b?.id ?? canonicalJson(b)));
  for (const fr of frs) {
    if (!fr || typeof fr.id !== 'string' || !fr.id) continue;
    // Order-independent (adversarial pass): the agent re-emits the whole file and story/AC order
    // within an FR is unconstrained — a reorder-only re-emit must not read as "modified".
    const own = stories.filter(us => us && us.requirement_id === fr.id)
      .map(us => (us && Array.isArray(us.acceptance_criteria))
        ? { ...us, acceptance_criteria: [...us.acceptance_criteria].sort(byId) } : us)
      .sort(byId);
    out[fr.id] = crypto.createHash('sha256').update(canonicalJson({ fr, stories: own })).digest('hex').slice(0, 16);
  }
  return out;
}

/** Companion of writeFrSnapshot: `frContentSnapshots[phase] = { FR-id: hash }` (additive field). */
export function writeFrContentSnapshot(config, phaseKey, hashes) {
  if (!config.frContentSnapshots || typeof config.frContentSnapshots !== 'object' || Array.isArray(config.frContentSnapshots))
    config.frContentSnapshots = {};
  config.frContentSnapshots[String(phaseKey)] = hashes;
}

/**
 * Read a UTF-8 file at an already-resolved absolute path, stripping a leading BOM
 * (added by some text editors). Single source for artifact reads so a BOM-prefixed
 * JSON artifact never throws a misleading "markdown fences / trailing commas" error,
 * and — more importantly — never makes a cross-artifact gate that wraps its read in
 * `try { JSON.parse } catch { skip }` silently skip (R3-16). Throws if the file is
 * missing, matching `fs.readFileSync`; callers that tolerate absence guard with try/catch.
 */
export function readArtifactFile(p) {
  return fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
}

export function readArtifact(dir, filename, artifactsDir = '') {
  const p = artifactsDir ? path.join(dir, artifactsDir, filename) : path.join(dir, filename);
  return fs.existsSync(p) ? readArtifactFile(p) : null;
}

/**
 * Mark a phase as drifted in the stored driftPhases[] array.
 * Mutates config in place — caller must saveConfig afterwards.
 */
export function setDriftPhase(config, phaseKey) {
  const k = String(phaseKey);
  const arr = (config.driftPhases || []).map(String);
  if (!arr.includes(k)) config.driftPhases = [...arr, k];
}

/**
 * Remove a phase from the stored driftPhases[] array.
 * Mutates config in place — caller must saveConfig afterwards.
 */
export function clearDriftPhase(config, phaseKey) {
  const k = String(phaseKey);
  config.driftPhases = (config.driftPhases || []).map(String).filter(x => x !== k);
}

/**
 * Cascade invalidation map — phases that must be reset when a given phase is re-approved.
 * Keys are string representations of phase keys (numbers or aliases).
 * Downstream phases are removed from approvedPhases, completedPhases, and artifactHashes.
 *
 *   requirements (1) → ux, 2, 3, 4, 5, review
 *   ux               → 2, 3, 4, 5, review
 *   architecture (2) → 3, 4, 5, review
 *   tests        (3) → 4, 5
 *   build        (4) → 5
 *   deploy       (5) → (nothing)
 *   discovery        → (nothing — optional pre-phase, advisory only)
 *   review           → (nothing — audit artifact, post-build)
 */
const CASCADE_DOWNSTREAM = {
  '1':         ['ux', 2, 3, 4, 5, 'review'],
  'ux':        [2, 3, 4, 5, 'review'],
  '2':         [3, 4, 5, 'review'],
  '3':         [4, 5],
  '4':         [5],
  '5':         [],
  'discovery': [],
  'review':    [],
};

/**
 * Downstream phases a re-open of `phaseKey` would invalidate (GOVERNANCE-0717 G4).
 * Exposed so run-phase's completed-pipeline guard can cover every phase with a
 * destructive cascade (the guard previously listed core phases only, leaving a
 * non-TTY re-run of a drifted approved `ux` free to cascade 2–5 unconfirmed).
 */
export function cascadeDownstreamOf(phaseKey) {
  return (CASCADE_DOWNSTREAM[String(phaseKey)] ?? []).slice();  // copy — callers must not mutate the map
}

/**
 * Invalidate all downstream phases after a re-approval.
 * Mutates config in place — caller must saveConfig afterwards.
 * Returns the list of phase keys that were actually removed (for display).
 */
export function cascadeInvalidate(config, phaseKey) {
  const downstream = CASCADE_DOWNSTREAM[String(phaseKey)] ?? [];
  if (!downstream.length) return [];

  const downstreamSet = new Set(downstream.map(String));
  const invalidated   = [];

  for (const p of downstream) {
    const k = String(p);
    const wasTracked =
      (config.approvedPhases  || []).some(x => String(x) === k) ||
      (config.completedPhases || []).some(x => String(x) === k);
    if (wasTracked) invalidated.push(p);
  }

  if (config.artifactHashes) {
    // rc.34: for a phase still APPROVED here, `artifactHashes` IS the hash its approval accepted
    // (an edit + `complete` withdraws the approval; an edit without it leaves the old hash). Carry
    // it into `lastApprovedHashes` before deleting it: a phase approved before rc.29 has no such
    // record, so on every already-sealed project the first cascade left nothing to compare with
    // and an edited artifact was approved with no diff (found rehearsing the amend route).
    for (const p of downstream) {
      const k = String(p);
      const approvedHash = config.artifactHashes[k];
      if (approvedHash && (config.approvedPhases || []).some(x => String(x) === k))
        config.lastApprovedHashes = { ...(config.lastApprovedHashes || {}), [k]: approvedHash };
      delete config.artifactHashes[k];
    }
  }

  config.approvedPhases  = (config.approvedPhases  || []).filter(p => !downstreamSet.has(String(p)));
  config.completedPhases = (config.completedPhases || []).filter(p => !downstreamSet.has(String(p)));

  for (const p of downstream) clearDriftPhase(config, p);
  // rc.29 (A1): a cascaded phase will be re-derived — a pending re-approval marker on it is moot.
  // `lastApprovedHashes` is deliberately KEPT: it is what lets `complete` tell a re-derived
  // artifact that came back byte-identical from one that changed.
  for (const p of downstream) clearReapprovalPending(config, p);
  // rc.25 (D9): a cascaded phase is re-derived — its "re-approved after drift" warning no
  // longer describes the artifact that will be approved next.
  if (Array.isArray(config.driftReapprovals))
    config.driftReapprovals = config.driftReapprovals.filter(e => !downstreamSet.has(String(e?.phase)));

  // Reset the verify state if build or deploy is in the cascade. The reconcile
  // BASELINE is deliberately KEPT (rc.24, WORKPLAN-1215 D1): it is a fact about the
  // CODE — the last commit any approval sealed — not about the artifact chain, and a
  // re-derivation does not change which code was last sealed. Deleting it here handed
  // the next `approve 4` a blank slate: with no prior baseline to compare against it
  // stamped HEAD unconditionally, so every re-derivation (the sanctioned route for an
  // fr-change / new-feature found by `reconcile`) laundered the pending off-pipeline
  // files past every `--resolve` gate. Adversarial pass on the rc.24 slice reproduced it
  // end to end (pending → `complete 4` → `approve 4` → resolved@HEAD, drift inside).
  if (downstream.some(p => String(p) === '4' || String(p) === '5')) {
    config.verifyPassed  = false;
    delete config.verifySummary;
    // ADV-0622-28: also drop the last-run snapshot. The cascade removes phase 4 from
    // approvedPhases, so the verify state must not keep describing a pre-cascade run —
    // leaving lastVerifyRun/verifyRanAt makes status/resume report a stale "ran" + run
    // counts (and feeds the no-op-loop guard a pre-cascade result). Clear them so the
    // run-state matches reality: nothing has been verified against the new upstream.
    delete config.lastVerifyRun;
    delete config.verifyRanAt;
    delete config.verifyResultsHash; // symmetry: the run-binding belongs to the invalidated verify state
  }

  // C5b: mark the reset phases as cascade-pending so the next-action builder can
  // tell "reset by a real upstream change → re-derive (run-phase)" from "being
  // authored for the first time → complete". Cleared when the phase is completed
  // or re-approved (clearCascadePending). Only phases that were actually tracked
  // (in `invalidated`) get marked — an untracked downstream phase was never
  // approved, so its in_progress is genuine authoring, not a reset.
  if (invalidated.length) {
    config.cascadedPhases = [
      ...new Set([...(config.cascadedPhases || []).map(String), ...invalidated.map(String)]),
    ];
  }

  return invalidated;
}

/**
 * C5b: clear a phase's cascade-pending mark — called when the phase is completed
 * or re-approved (it has now been re-derived against the new upstream, so the
 * next action reverts to the normal complete/approve ladder).
 */
export function clearCascadePending(config, phaseKey) {
  const k = String(phaseKey);
  config.cascadedPhases = (config.cascadedPhases || []).map(String).filter(x => x !== k);
}

// ── A1 (rc.29, WORKPLAN-1215 Track A, additive slice) ────────────────────────────
//
// Two facts the pipeline knew and threw away:
//  • `reapprovalPending[phase]` — an approved artifact was edited in place and re-completed
//    (`complete` withdrew the approval and RE-STAMPED the hash, so `approve` saw no drift and
//    the human re-approved a changed artifact blind — FB-SCOPE-CHANGE-0914 gap, lab 3).
//    `approve` reads it to show the diff; cleared by approve, by a run-phase re-derivation,
//    and for every phase a cascade resets.
//  • `lastApprovedHashes[phase]` — the content hash at the LAST approval, which survives the
//    cascade (`artifactHashes` is deleted there). `complete` on a cascaded artifact can then
//    say "unchanged since its last approval" (lab 3: a byte-identical UX spec was re-approved
//    with no way to know it had not changed). Overwritten at the next approval, never deleted.

/** Record that an approved phase's artifact changed in place and was re-completed. */
export function markReapprovalPending(config, phaseKey, { prevHash = null, newHash = null, cause = null } = {}) {
  config.reapprovalPending = {
    ...(config.reapprovalPending && typeof config.reapprovalPending === 'object' ? config.reapprovalPending : {}),
    // `cause` (rc.30, additive): 'edit' — an approved artifact changed in place; 'cascade' — a
    // cascade-reset artifact came back DIFFERENT from its last approval (the cascade deleted
    // `artifactHashes`, so without this the edited artifact reached approve with no diff).
    [String(phaseKey)]: { at: new Date().toISOString(), prevHash, newHash, ...(cause ? { cause } : {}) },
  };
}

/** Clear the marker (approve consumed it, or run-phase re-derived the phase). */
export function clearReapprovalPending(config, phaseKey) {
  if (!config.reapprovalPending || typeof config.reapprovalPending !== 'object') return;
  delete config.reapprovalPending[String(phaseKey)];
  if (!Object.keys(config.reapprovalPending).length) delete config.reapprovalPending;
}

/** Stamp the hash a phase was approved against; survives the cascade. */
export function stampLastApprovedHash(config, phaseKey, hash) {
  config.lastApprovedHashes = {
    ...(config.lastApprovedHashes && typeof config.lastApprovedHashes === 'object' ? config.lastApprovedHashes : {}),
    [String(phaseKey)]: hash,
  };
}

/**
 * Check if a phase artifact has drifted since approval.
 * Fast-path: trusts driftPhases[] (set by run-phase when re-running an approved phase).
 * Dynamic-path: compares current artifact hash against stored hash at approval time.
 */
export function hasDrift(dir, config, phaseKey, artifactFile) {
  if (Array.isArray(config.driftPhases) &&
      config.driftPhases.map(String).includes(String(phaseKey))) {
    return true;
  }
  const stored = (config.artifactHashes || {})[String(phaseKey)];
  if (!stored) return false;
  try {
    const content = fs.readFileSync(artifactPath(dir, config, artifactFile), 'utf8');
    return hashArtifact(content) !== stored;
  } catch { return false; }
}

/**
 * C2: a stray `~/.aitri` captures every cwd beneath it — the dispatcher's
 * upward `.aitri` search resolves any unrelated directory under $HOME to the
 * $HOME project and commands then project that ancestor's state with no signal.
 *
 * Returns a one-line note when the resolution walked up to $HOME exactly (cwd
 * is not its own project), else null (unambiguous resolution — say nothing).
 * Pure: no fs, no stdout — the caller decides whether/where to print.
 */
export function homedirCaptureNote(cwd, resolvedDir, homedir = os.homedir()) {
  const c = path.resolve(cwd);
  const r = path.resolve(resolvedDir);
  if (r === c) return null;                       // cwd is its own project — no walk
  if (r !== path.resolve(homedir)) return null;   // resolved elsewhere — legitimate ancestor
  return `No .aitri here — resolved to the project at $HOME (${r}).\n` +
         `   If you meant to start a new project here, run: aitri init`;
}

// ── Reconcile baseline ────────────────────────────────────────────────────────

/**
 * Compute a fresh `reconcileState` object at the current git HEAD (or timestamp
 * fallback) — the "git HEAD else timestamp" probe with a single owner (UPLAN-0703
 * D4). Used by `stampReconcileBaseline` (which loads+saves) AND by callers that
 * already hold config in memory and save it themselves (approve.js phase-4 path):
 * routing the in-memory caller through `stampReconcileBaseline` would double-write
 * and the caller's own later `saveConfig` (reconcileState is a per-machine LOCAL
 * field) would then clobber the stamp. Returns the full reconcileState shape.
 */
export function computeReconcileBaseline(targetDir) {
  let baseRef, method;
  try {
    baseRef = execSync('git rev-parse HEAD', { cwd: targetDir, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    method  = 'git';
  } catch {
    baseRef = new Date().toISOString();
    method  = 'mtime';
  }
  return { baseRef, method, status: 'resolved', lastRun: new Date().toISOString() };
}

/**
 * Stamp `reconcileState` at the current git HEAD (or timestamp fallback).
 * Used by `approve build` to record the post-build baseline — since rc.24 only when
 * every committed behavioral file since the previous baseline is declared by a build
 * report (`lib/baseline-hold.js`); otherwise approve holds the baseline and names the
 * files. Called for the scope being approved AND — when approving in feature scope —
 * for the root project, so root drift detection does not flag legitimately-approved
 * feature implementation files as off-pipeline changes.
 *
 * Pure write: no validation, no event log. The caller decides when to advance.
 * The contract is documented in `docs/integrations/SCHEMA.md` (`reconcileState`).
 */
export function stampReconcileBaseline(targetDir) {
  const config = loadConfig(targetDir);
  if (!config.aitriVersion) return null;  // not an Aitri project — no-op
  const state = computeReconcileBaseline(targetDir);
  config.reconcileState = state;
  saveConfig(targetDir, config);
  return { baseRef: state.baseRef, method: state.method };
}
