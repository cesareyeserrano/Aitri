/**
 * Module: lib/change-impact
 * Purpose: The MEASURED impact facts of a code change outside the pipeline, computed from
 *          the same frame reconcile uses (`baseRef..HEAD`, pipeline-relative behavioral
 *          files) and shown — never acted on — to the human on the `--resolve` screen and
 *          to the agent in the reconcile briefing (WORKPLAN-1215 Track A2, rc.31; ADR-098:
 *          impact is shown, size is never decided on).
 *
 * Contract (read-only, pinned by test/a2-change-impact.test.js):
 *   - imports no writer: never `state.js`, never a command module; `fs` is read-only here
 *     and git runs only `diff`/`rev-parse` queries via execFileSync argv arrays (ADR-058).
 *   - every fact is mechanical: hashes, grep, git numstat. Nothing here declares weight.
 *   - every fact is HONEST: one that could not be computed, or that matched nothing it was
 *     asked to look at, says so — it never prints a zero or "none" as if measured. A failed
 *     fact never throws out of `computeChangeImpact` (a briefing must not die on it).
 *
 * Paths: `files` are PIPELINE-relative as `git-frame.js#changedBehavioralFiles` emits them
 * (an out-of-subtree file comes as `:/repo-rel` git magic). Git pathspecs resolve against
 * `cwd`, which is the pipeline dir — so they are passed AS-IS, never re-prefixed (an
 * adversarial pass caught the re-prefix: `app/app/src/x` matched nothing and every fact read
 * as a measured zero for a subdir pipeline). Disk reads resolve `:/` through the repo root.
 *
 * Facts:
 *   size           files · +/− lines (git only) · new files · test files touched
 *   frsFromTraces  FR ids named by `@aitri-trace` lines in touched NON-test files, with the
 *                  coverage ratio (touched source files carrying ≥ 1 trace / readable touched
 *                  source files) and the unreadable count, so the human knows how blind it is
 *   tcsFromMarkers TC ids named by `@aitri-tc` markers in touched TEST files → their FRs
 *                  via 03_TEST_CASES (requirement_id / frs[])
 *   literalHits    string literals REMOVED or ADDED by the diff (git only) that appear
 *                  verbatim in the spec's PROSE — the string VALUES of 01_REQUIREMENTS /
 *                  03_TEST_CASES (never their JSON keys or type names) and the UX markdown.
 *                  A removed hit: a text the spec still carries left the code
 *   (At the ROOT, trace ids, TC ids and literals are looked up in every feature's spec too —
 *   `featureSpecs`, rc.34 — and reported with the pipeline that declares them.)
 *   frDelta        FR ids added / removed / modified since the phase-4 approval's
 *                  requirements snapshot (`frSnapshots['4']` + `frContentSnapshots['4']`)
 *   verify         the caller's `verifyRefFreshness` verdict, carried so one screen holds
 *                  every fact
 */

import fs   from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { extractTCId } from './tc-id.js';
import { frDeltaSince } from './requirements.js';

const GIT_MAX_BUFFER = 64 * 1024 * 1024;
export const LITERAL_MIN_LENGTH = 6;          // shorter literals are noise ("id", "ok", "name")
export const LITERAL_SCAN_FILE_CAP = 200;     // diffs read for the literal scan — the render says when it bites
const LITERAL_PER_SIDE_CAP  = 400;            // distinct literals considered per side

const TEST_PATH_RE = /(^|\/)(tests?|__tests__|spec|specs|e2e)\/|\.(test|spec)\.[^./]+$|_test\.(go|py|rs|rb|java|kt|cs|ts|js)$|(^|\/)test_[^/]*\.py$|Tests?\.(cs|java|kt|swift)$/;

/** Is this pipeline-relative path a test file — declared in the build report, or shaped like one. */
export function isTestPath(relPath, declaredTestFiles = []) {
  const p = String(relPath || '').replace(/\\/g, '/').replace(/^:\//, '');
  if (declaredTestFiles.some(t => String(t).replace(/\\/g, '/').replace(/^\.\//, '') === p.replace(/^\.\//, ''))) return true;
  return TEST_PATH_RE.test(p);
}

function gitArgv(dir, args) {
  return execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: GIT_MAX_BUFFER }).toString();
}

/** `git diff --numstat -z baseRef..HEAD -- <files>` → { added, removed, matched }. Binary files count 0/0. */
function numstat(dir, baseRef, files) {
  const out = gitArgv(dir, ['diff', '--numstat', '-z', `${baseRef}..HEAD`, '--', ...files]);
  // -z numstat: "<add>\t<del>\t<path>\0" or, for renames, "<add>\t<del>\t\0<old>\0<new>\0".
  let added = 0, removed = 0, matched = 0;
  const toks = out.split('\0');
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (!t) continue;
    const m = t.match(/^(\d+|-)\t(\d+|-)\t(.*)$/s);
    if (!m) continue;
    if (m[3] === '') i += 2;                           // rename: skip old + new name tokens
    added   += m[1] === '-' ? 0 : Number(m[1]);
    removed += m[2] === '-' ? 0 : Number(m[2]);
    matched++;
  }
  return { added, removed, matched };
}

/** Where a pipeline-relative (or `:/repo-rel`) file lives on disk. `null` when it cannot be resolved. */
function diskPath(dir, f, repoRoot) {
  if (String(f).startsWith(':/')) return repoRoot ? path.join(repoRoot, f.slice(2)) : null;
  return path.join(dir, f);
}

/** Unescape a code literal the way JSON would, so `"say \"hi\""` compares as `say "hi"`. Raw when not JSON-valid. */
function unescapeLiteral(raw) {
  try { return JSON.parse('"' + raw.replace(/(?<!\\)"/g, '\\"') + '"'); } catch { return raw; }
}

/** Extract the string literals of a line: "…", '…', `…` — contents only, unescaped, trimmed. */
export function extractLiterals(line) {
  const out = [];
  const re = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\\n]|\\.)*)`/g;
  for (const m of String(line || '').matchAll(re)) {
    const lit = unescapeLiteral(m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (lit) out.push(lit);
  }
  return out;
}

/**
 * Removed-side and added-side literals of a unified diff. Only `-`/`+` body lines are read:
 * the `---`/`+++` file headers sit between a `diff --git` line and the first `@@` hunk, and
 * only there are they skipped — so a removed `-- "sql comment"` or an added `++i` line
 * inside a hunk is still a body line.
 */
export function diffLiterals(diffText) {
  const removed = new Set(), added = new Set();
  let inHeader = false;
  for (const raw of String(diffText || '').split('\n')) {
    if (raw.startsWith('diff --git')) { inHeader = true; continue; }
    if (raw.startsWith('@@')) { inHeader = false; continue; }
    if (inHeader) continue;
    const side = raw[0] === '-' ? removed : raw[0] === '+' ? added : null;
    if (!side) continue;
    for (const lit of extractLiterals(raw.slice(1))) {
      if (lit.length >= LITERAL_MIN_LENGTH) side.add(lit);
    }
  }
  // A literal both removed and added is a move/re-indent, not a change of promise.
  const onlyRemoved = [...removed].filter(l => !added.has(l)).slice(0, LITERAL_PER_SIDE_CAP);
  const onlyAdded   = [...added].filter(l => !removed.has(l)).slice(0, LITERAL_PER_SIDE_CAP);
  return { removed: onlyRemoved, added: onlyAdded };
}

/**
 * The PROSE of a spec artifact: for JSON, every string VALUE joined (keys, type names and
 * structure never count — `"priority"` or `"string"` leaving the code is not a promise
 * changing); for markdown, the text itself.
 */
export function specProse(raw) {
  if (typeof raw !== 'string') return '';
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return raw; }
  const out = [];
  (function walk(v) {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  })(parsed);
  return out.join('\n');
}

/** Which spec texts contain each literal verbatim (case-sensitive substring of their prose). */
export function literalHitsIn(literals, specTexts) {
  const prose = Object.fromEntries(Object.entries(specTexts).map(([k, v]) => [k, specProse(v)]));
  const hits = [];
  for (const [side, list] of Object.entries(literals)) {
    for (const lit of list) {
      const where = Object.entries(prose).filter(([, text]) => text.includes(lit)).map(([name]) => name);
      if (where.length) hits.push({ literal: lit, side, where });
    }
  }
  return hits;
}

/** FR ids named on `@aitri-trace` lines (an id carries a digit — `FR-ID:` is the label); unknown ids (not in `knownIds`) kept apart. */
export function traceFrIds(content, knownIds) {
  const known = new Set(knownIds || []);
  const ids = new Set(), unknown = new Set();
  let traceLines = 0;
  for (const line of String(content || '').split('\n')) {
    if (!/@aitri-trace\b/.test(line)) continue;
    traceLines++;
    for (const m of line.matchAll(/(?<![\w-])(FR-(?=[A-Za-z0-9-]*\d)[A-Za-z0-9][A-Za-z0-9-]*)(?![\w-])/g)) {
      const id = m[1].replace(/-+$/, '');
      (known.has(id) ? ids : unknown).add(id);
    }
  }
  return { ids: [...ids], unknown: [...unknown], traceLines };
}

/** TC ids named by `@aitri-tc` markers in a test file's content. */
export function markerTcIds(content) {
  const ids = new Set();
  for (const line of String(content || '').split('\n')) {
    const m = line.match(/@aitri-tc\s+(\S+)/);
    if (!m) continue;
    const id = extractTCId(m[1]);
    if (id) ids.add(id);
  }
  return [...ids];
}

function tcToFrs(testCases) {
  const map = {};
  const list = Array.isArray(testCases?.test_cases) ? testCases.test_cases : [];
  for (const tc of list) {
    if (!tc?.id) continue;
    const frs = Array.isArray(tc.frs) && tc.frs.length ? tc.frs : (tc.requirement_id ? [tc.requirement_id] : []);
    map[tc.id] = frs.filter(Boolean);
  }
  return map;
}

function readSafe(p) {
  if (!p) return null;
  try { return fs.readFileSync(p, 'utf8'); } catch { return null; }
}

/**
 * Compute every impact fact for the files reconcile detected. Never throws: each fact
 * degrades to `null` (rendered "(unavailable)") when its input is missing, and a failure
 * of the whole computation returns `{ error }`, which the renderer prints as such.
 *
 * @param {object} p
 * @param {string}   p.dir            pipeline dir — git cwd; `files` are relative to it
 * @param {object}   p.config         the pipeline's `.aitri` (read only)
 * @param {string}   p.baseRef        reconcile baseline (git SHA or ISO timestamp)
 * @param {'git'|'mtime'} p.method    reconcile detection method
 * @param {string[]} p.files          pipeline-relative behavioral files changed (`:/` magic allowed)
 * @param {object|null} p.requirements parsed 01_REQUIREMENTS.json
 * @param {object|null} p.testCases    parsed 03_TEST_CASES.json
 * @param {object|null} p.manifest     parsed 04_BUILD_REPORT.json (for declared test_files)
 * @param {object}   p.specTexts      { '01_REQUIREMENTS.json': raw, '01_UX_SPEC.md': raw, '03_TEST_CASES.json': raw } (missing ones omitted)
 * @param {function} p.computeFrContentHashes  the state.js hasher, PASSED IN so this module imports no writer
 * @param {string|null} p.verify      `verifyRefFreshness` verdict, or null when not computed
 */
export function computeChangeImpact(p) {
  try { return computeUnsafe(p); }
  catch (e) { return { error: String(e?.message || e), method: p?.method ?? null, verify: p?.verify ?? null }; }
}

function computeUnsafe({ dir, config, baseRef, method, files, requirements = null, testCases = null, manifest = null,
  specTexts = {}, featureSpecs = [], computeFrContentHashes = null, verify = null }) {
  const list = Array.isArray(files) ? files.filter(f => typeof f === 'string' && f) : [];
  const declaredTests = Array.isArray(manifest?.test_files) ? manifest.test_files.filter(s => typeof s === 'string') : [];
  const testFiles = list.filter(f => isTestPath(f, declaredTests));
  const srcFiles  = list.filter(f => !isTestPath(f, declaredTests));
  const frList = Array.isArray(requirements?.functional_requirements) ? requirements.functional_requirements : [];
  const frIds  = frList.map(fr => fr?.id).filter(id => typeof id === 'string');

  // rc.34: root drift is judged against EVERY pipeline's spec. Feature code lives in the root's
  // tree, so a root-only lookup answered "in no spec" for a text a feature's spec promises.
  const features = (Array.isArray(featureSpecs) ? featureSpecs : []).filter(f => f?.name);
  const frOwners = ownerMap(frIds, features.map(f => [f.name,
    (Array.isArray(f.requirements?.functional_requirements) ? f.requirements.functional_requirements : [])
      .map(fr => fr?.id).filter(id => typeof id === 'string')]));
  const allSpecTexts = { ...specTexts };
  for (const f of features)
    for (const [name, text] of Object.entries(f.specTexts || {})) allSpecTexts[`${f.name}/${name}`] = text;

  let repoRoot = null;
  if (method === 'git') { try { repoRoot = gitArgv(dir, ['rev-parse', '--show-toplevel']).trim() || null; } catch { repoRoot = null; } }

  // ── size ──
  let lines = null, newFiles = null;
  if (method === 'git' && list.length) {
    try {
      const ns = numstat(dir, baseRef, list);
      lines = { added: ns.added, removed: ns.removed, matched: ns.matched };
      newFiles = gitArgv(dir, ['diff', '--name-only', '-z', '--diff-filter=A', `${baseRef}..HEAD`, '--', ...list])
        .split('\0').filter(Boolean).length;
    } catch { lines = null; newFiles = null; }
  }

  // ── traces in touched source files ──
  let traced = 0, unreadable = 0;
  const traceIds = new Set(), traceUnknown = new Set();
  for (const f of srcFiles) {
    const content = readSafe(diskPath(dir, f, repoRoot));
    if (content === null) { unreadable++; continue; }
    const t = traceFrIds(content, Object.keys(frOwners));
    if (t.traceLines) traced++;
    t.ids.forEach(id => traceIds.add(id));
    t.unknown.forEach(id => traceUnknown.add(id));
  }
  const frsFromTraces = { ids: [...traceIds], unknown: [...traceUnknown], owners: pickOwners(frOwners, traceIds),
    coverage: { traced, total: srcFiles.length - unreadable, unreadable } };

  // ── TC markers in touched test files ──
  const tcMap = tcToFrs(testCases);
  const tcIds = new Set();
  let tcUnreadable = 0;
  for (const f of testFiles) {
    const content = readSafe(diskPath(dir, f, repoRoot));
    if (content === null) { tcUnreadable++; continue; }
    markerTcIds(content).forEach(id => tcIds.add(id));
  }
  const tcMaps = [['', tcMap], ...features.map(f => [f.name, tcToFrs(f.testCases)])];
  const tcOwners = ownerMap(Object.keys(tcMap), tcMaps.slice(1).map(([n, m]) => [n, Object.keys(m)]));
  const tcFrs = new Set(), tcFrOwners = {};
  const tcUnknown = [];
  for (const id of tcIds) {
    if (!tcOwners[id]) { tcUnknown.push(id); continue; }
    for (const [owner, map] of tcMaps) {
      if (!Object.hasOwn(map, id)) continue;
      for (const fr of map[id]) {
        tcFrs.add(fr);
        const o = (Object.hasOwn(tcFrOwners, fr) ? tcFrOwners[fr] : (tcFrOwners[fr] = []));
        if (!o.includes(owner)) o.push(owner);
      }
    }
  }
  const tcsFromMarkers = { ids: [...tcIds], frs: [...tcFrs], unknown: tcUnknown, unreadable: tcUnreadable,
    owners: pickOwners(tcOwners, tcIds), frOwners: tcFrOwners };

  // ── literal hits (git only) ──
  let literalHits = null;
  if (method === 'git' && list.length && Object.keys(allSpecTexts).length) {
    try {
      const removed = new Set(), added = new Set();
      const removedFrom = {};                       // literal → files it was removed from (C2 rc.33: which TEST files a promise left)
      let matchedFiles = 0;
      const scanned = list.slice(0, LITERAL_SCAN_FILE_CAP);
      for (const f of scanned) {
        const diff = gitArgv(dir, ['diff', '-U0', `${baseRef}..HEAD`, '--', f]);
        if (diff.trim()) matchedFiles++;
        const lits = diffLiterals(diff);
        lits.removed.forEach(l => { removed.add(l); (removedFrom[l] ||= []).push(f); });
        lits.added.forEach(l => added.add(l));
      }
      // Cancellation is WHOLE-DIFF: a literal removed in one file and added in another is a
      // move (measured on 40 T-Ledger commits: 10 of 12 per-file "removed" literals were
      // cross-file moves) — so the attribution below never calls a move a divergence.
      const onlyRemoved = [...removed].filter(l => !added.has(l));
      const onlyAdded   = [...added].filter(l => !removed.has(l));
      const hits = literalHitsIn({ removed: onlyRemoved, added: onlyAdded }, allSpecTexts)
        .map(h => h.side === 'removed'
          ? { ...h, leftTests: (removedFrom[h.literal] || []).filter(f => isTestPath(f, declaredTests)) }
          : h);
      literalHits = {
        hits,
        scanned: { removed: onlyRemoved.length, added: onlyAdded.length, files: scanned.length, matchedFiles, totalFiles: list.length },
        specs: Object.keys(specTexts),
        featureCount: features.length,
      };
    } catch { literalHits = null; }
  }

  // ── FR delta since the phase-4 approval's snapshot ──
  let frDelta = null;
  try {
    frDelta = frList.length && typeof computeFrContentHashes === 'function'
      ? frDeltaSince(config, 4, requirements, computeFrContentHashes)
      : null;
  } catch { frDelta = null; }

  return {
    size: { files: list.length, lines, newFiles, testFilesTouched: testFiles.length },
    frsFromTraces,
    tcsFromMarkers,
    literalHits,
    frDelta,
    verify,
    method,
    featureCount: features.length,
  };
}

/** id → pipelines that declare it ('' = this pipeline). A shared id keeps every owner — never guessed. */
function ownerMap(ownIds, perFeature) {
  const map = Object.create(null);
  const add = (id, owner) => { const o = (map[id] ||= []); if (!o.includes(owner)) o.push(owner); };
  ownIds.forEach(id => add(id, ''));
  for (const [name, list] of perFeature) list.forEach(id => add(id, name));
  return map;
}
const pickOwners = (map, wanted) => Object.fromEntries([...wanted].filter(id => map[id]).map(id => [id, map[id]]));

/** `FR-001, FR-002` for this pipeline's ids; ids a feature declares are grouped as `[feature] FR-1307`. */
function ids(arr, owners = null) {
  if (!arr || !arr.length) return 'none';
  const groups = new Map();
  for (const id of arr) {
    const o = owners && Object.hasOwn(owners, id) ? owners[id] : [''];
    const key = o.length === 1 && o[0] === '' ? '' : `[${o.map(n => n || '(root)').join(' | ')}] `;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(id);
  }
  return [...groups].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : 0)).map(([k, l]) => k + l.join(', ')).join(' · ');
}

/**
 * One block of plain lines for the `--resolve` screen and the briefing. Every fact is
 * stated; a fact that could not be computed, or whose scan matched nothing it was asked to
 * look at, says so. No verdict is drawn — the last line reminds the reader that these facts
 * inform the routing, they do not make it.
 */
export function renderChangeImpact(impact, { indent = '' } = {}) {
  if (!impact) return '';
  const L = [];
  if (impact.error) {
    L.push(`(impact facts unavailable — ${impact.error})`);
    L.push(`These facts are measured, not judged — they inform the routing; they do not make it.`);
    return L.map(l => indent + l).join('\n');
  }
  const s = impact.size || {};
  let sizeLine;
  if (!s.lines) {
    sizeLine = `${s.files} file(s), ${s.testFilesTouched} test file(s) (line counts need a git baseline)`;
  } else if (s.files > 0 && s.lines.matched === 0) {
    sizeLine = `${s.files} file(s), ${s.testFilesTouched} test file(s) — git matched none of them against the baseline (frame mismatch? line counts not measured)`;
  } else {
    sizeLine = `${s.files} file(s), +${s.lines.added}/−${s.lines.removed} lines, ${s.newFiles ?? 0} new, ${s.testFilesTouched} test file(s)`;
    if (s.lines.matched < s.files) sizeLine += ` — ${s.files - s.lines.matched} file(s) not matched by git`;
  }
  L.push(`Size:        ${sizeLine}`);

  const anyFeature = impact.featureCount ? ' (root or any feature)' : '';
  const t = impact.frsFromTraces;
  if (t) {
    const c = t.coverage;
    const unread = c.unreadable ? `, ${c.unreadable} unreadable (not scanned)` : '';
    const cov = c.total ? `${c.traced}/${c.total} touched source file(s) carry a trace${unread}`
      : c.unreadable ? `no touched source file could be read${unread}` : 'no source files touched';
    L.push(`FRs traced:  ${ids(t.ids, t.owners)}  (${cov})`);
    if (t.unknown?.length) L.push(`             trace ids not in 01_REQUIREMENTS${anyFeature}: ${t.unknown.join(', ')}`);
  }

  const m = impact.tcsFromMarkers;
  if (m) {
    const unread = m.unreadable ? `  (${m.unreadable} test file(s) unreadable, not scanned)` : '';
    L.push(`TCs touched: ${ids(m.ids, m.owners)}${m.frs.length ? `  → FRs ${ids(m.frs, m.frOwners)}` : ''}${unread}`);
    if (m.unknown?.length) L.push(`             marker ids not in 03_TEST_CASES${anyFeature}: ${m.unknown.join(', ')}`);
  }

  const lh = impact.literalHits;
  if (lh === null || lh === undefined) {
    L.push(`Literals:    (unavailable — needs a git baseline and the spec artifacts)`);
  } else if (lh.scanned.matchedFiles === 0) {
    L.push(`Literals:    not measured — git matched none of the ${lh.scanned.files} file(s) against the baseline`);
  } else {
    const cap = lh.scanned.totalFiles > lh.scanned.files ? ` (first ${lh.scanned.files} of ${lh.scanned.totalFiles} files scanned)` : '';
    if (!lh.hits.length) {
      L.push(`Literals:    none of the ${lh.scanned.removed} removed / ${lh.scanned.added} added string literal(s) appears in the text of ${[lh.specs.length ? lh.specs.join(', ') : '', lh.featureCount ? `the ${lh.featureCount} feature pipeline(s)' spec` : ''].filter(Boolean).join(', nor of ') || 'no spec'}${cap}`);
    } else {
      L.push(`Literals:    ${lh.hits.length} changed literal(s) also appear in the spec text — check whether the spec promises them${cap}:`);
      for (const h of lh.hits.slice(0, 20)) {
        const lit = h.literal.length > 60 ? h.literal.slice(0, 57) + '…' : h.literal;
        const lt = h.side === 'removed' && Array.isArray(h.leftTests) ? h.leftTests : [];
        const left = lt.length ? `  — left test file(s): ${lt.slice(0, 3).join(', ')}${lt.length > 3 ? ` … ${lt.length - 3} more` : ''}` : '';
        L.push(`             ${h.side === 'removed' ? '−' : '+'} "${lit}"  in ${h.where.slice(0, 4).join(', ')}${h.where.length > 4 ? ` … ${h.where.length - 4} more` : ''}${left}`);
      }
      if (lh.hits.length > 20) L.push(`             … ${lh.hits.length - 20} more`);
    }
  }

  const d = impact.frDelta;
  if (d === null || d === undefined) {
    L.push(`FR delta:    (no phase-4 requirements snapshot — build approved before rc.23, or requirements unreadable)`);
  } else if (!d.any) {
    L.push(`FR delta:    none since the phase-4 approval (requirements snapshot)`);
  } else {
    const parts = [];
    if (d.added.length)    parts.push(`+ ${d.added.join(', ')}`);
    if (d.removed.length)  parts.push(`− ${d.removed.join(', ')}`);
    if (d.modified.length) parts.push(`~ ${d.modified.join(', ')}`);
    L.push(`FR delta:    ${parts.join('  ')}  (since the phase-4 approval — requirements snapshot)`);
  }

  if (impact.verify !== null && impact.verify !== undefined) {
    const v = impact.verify;
    const text = v === 'fresh' ? 'green at this HEAD' : v === 'stale' ? 'STALE — behavioral commits since the verdict'
      : v === 'dirty' ? 'verdict taken on a dirty tree' : v === 'unbound' ? 'no verdict bound to a commit' : 'verdict commit unreachable';
    L.push(`Verify:      ${text}`);
  }

  L.push(`These facts are measured, not judged — they inform the routing; they do not make it.`);
  return L.map(l => indent + l).join('\n');
}
