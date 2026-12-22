/**
 * Module: Command — approve
 * Purpose: Mark phase as approved. Unlocks next phase.
 *          Gate: requires aitri complete <phase> to have passed first.
 */

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { PHASE_DEFS, OPTIONAL_PHASES, PHASE_ALIASES, upstreamProducers } from '../phases/index.js';
import { scopeFloors } from '../phases/phase1.js';
import { detectAgent, approvalTransportSummary, loadConfig, saveConfig, hashArtifact, artifactPath, appendEvent, clearDriftPhase, hasDrift, cascadeInvalidate, writeLastSession, stampReconcileBaseline, computeReconcileBaseline, clearCascadePending, writeFrSnapshot, computeFrContentHashes, writeFrContentSnapshot, readArtifact, readArtifactFile, atomicWrite, seedPath, seedArchiveDir, stampLastApprovedHash, clearReapprovalPending } from '../state.js';
import { hasUxRequiringFr, deployVerifyGate, frDeltaSince, idMentions, successCriteria } from '../requirements.js';
import { requirementsAuditState } from './audit.js';
import { scopeTokens } from '../scope.js';
import { topNextAction } from '../snapshot.js';
import { readStdinSync } from '../read-stdin.js';
import { extractHumanReview } from '../prompts/render.js';
import { buildTraceabilityMarkdown } from './export.js';
import { declaredBuildFiles, declaredFilesSince, computeBaselineHold, uncommittedDeclaredFiles } from '../baseline-hold.js';
import { verifyRefRootCtx } from '../git-frame.js';
import { isAitriStatePath } from '../reconcile-patterns.js';
import { approvalBrief, artifactDiff, attention, readText } from '../approve-brief.js';

/**
 * D2 (UPLAN-0703): render the FULL artifact for `approve --show`, so the human reviews
 * content, not a count summary. Markdown verbatim; 05_TRACEABILITY through the existing
 * export renderer (reuse — don't write a second renderer, invariant); other JSON pretty.
 * Returns a display string; never throws (a render failure falls back to the raw file, and
 * an unreadable file to a short note — approval must never be blocked by --show).
 */
export function showArtifact(dir, config, p, artPath) {
  const bar = '─'.repeat(60);
  let raw = '';
  try { raw = readArtifactFile(artPath); }
  catch { return `\n${bar}\n(could not read ${p.artifact} to display — approve without --show, or check the file)\n${bar}\n`; }
  let body = raw;
  if (p.artifact.endsWith('.json')) {
    body = '';   // JSON is rendered readable — never shown minified
    if (p.artifact === '05_TRACEABILITY.json') {
      // buildTraceabilityMarkdown returns a STRING on success but an {error} OBJECT when an
      // upstream artifact (01/03/04) is missing/malformed — it does NOT throw. Accept only a
      // real string; anything else falls through to pretty-JSON of the raw file (adversarial-
      // pass ship-blocker fix: a truthy object slipped past `if (!body)` and crashed at
      // `.trimEnd()`, hard-failing `approve deploy --show` BEFORE the approval was recorded).
      try { const t = buildTraceabilityMarkdown(dir, config); if (typeof t === 'string') body = t; }
      catch { /* fall through to pretty JSON */ }
    }
    if (typeof body !== 'string' || !body) {
      try { body = JSON.stringify(JSON.parse(raw), null, 2); } catch { body = raw; }
    }
  }
  return `\n${bar}\n${p.artifact} — full content for review\n${bar}\n\n${String(body).trimEnd()}\n\n${bar}\n`;
}

/**
 * D3 (UPLAN-0703): build the bounded git-diff display for an artifact that drifted after
 * approval, so the human re-approves seeing what changed rather than blind. Returns the
 * formatted block (stat + first N hunks + a full-diff pointer) or '' when there is nothing
 * to show / git is unavailable. Extracted as a pure-ish helper because the drift approve
 * path is TTY-interactive and not unit-testable — this IS the testable load-bearing logic.
 * git via execFileSync array-args (ADR-058); relArt is a repo-relative path.
 */
export function buildArtifactDriftDiff(dir, relArt, { cap = 200 } = {}) {
  try {
    const stat = execFileSync('git', ['diff', '--stat', 'HEAD', '--', relArt],
      { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' }).trimEnd();
    const full = execFileSync('git', ['diff', 'HEAD', '--', relArt],
      { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    if (!stat && !full.trim()) return '';
    const lines = full.split('\n');
    const body = lines.length > cap
      ? lines.slice(0, cap).join('\n') + `\n... (${lines.length - cap} more lines — full diff: git diff HEAD -- ${relArt})`
      : full.trimEnd();
    return `\n   Changes since the last commit of this artifact:\n` +
      (stat ? `\n${stat}\n` : '') +
      `\n\`\`\`diff\n${body}\n\`\`\`\n`;
  } catch { return ''; }
}

// Phase key → template path (without .md). Used to print the real Human Review
// checklist at approval time from its single source (the phase template).
const TEMPLATE_BY_PHASE = {
  1: 'phases/requirements', 2: 'phases/architecture', 3: 'phases/tests',
  4: 'phases/build', 5: 'phases/deploy',
  ux: 'phases/phaseUX', discovery: 'phases/phaseDiscovery', review: 'phases/phaseReview',
};
import {
  classifyIdeaReferences,
  applyManifestAutoFix,
  phaseForArtifact,
} from '../upgrade/idea-ref-classifier.js';

/**
 * On first approve of Phase 1: absorb the seed brief (IDEA.md for the root
 * unit, FEATURE_IDEA.md for a feature) into 01_REQUIREMENTS.json as
 * `original_brief`, then MOVE the file to the unit's `archive/` folder
 * (rc.80, ADR-050 — previously the file was deleted; the human-readable
 * record now survives, clearly signposted as historical). After this,
 * 01_REQUIREMENTS.json is the sole SSoT — re-runs use it as input, not
 * a stale brief; `archive/` is never listed in briefings.
 *
 * Idempotent: skips if the seed is already absent.
 * Returns true when absorption happened (caller logs a notice).
 */
function archiveIdeaIntoRequirements(dir, artPath, config, featureRoot) {
  const sPath = seedPath(dir, config, featureRoot);
  if (!fs.existsSync(sPath)) return false;

  let artifact;
  try {
    artifact = JSON.parse(fs.readFileSync(artPath, 'utf8'));
  } catch {
    return false; // artifact malformed — let normal gate flag it; don't lose the seed
  }

  const briefContent = fs.readFileSync(sPath, 'utf8');
  artifact.original_brief = briefContent;
  atomicWrite(artPath, JSON.stringify(artifact, null, 2));

  // Move (never delete) the seed into archive/. If a same-named archived seed
  // already exists (re-seeded project), keep both via a timestamp suffix.
  // A failed move (e.g. a stray FILE named `archive` at the unit root) must
  // not crash the approve mid-flow: the absorption above already succeeded
  // and is idempotent — warn, leave the seed in place, and continue.
  try {
    const archiveDir = seedArchiveDir(dir, config, featureRoot);
    fs.mkdirSync(archiveDir, { recursive: true });
    let dest = path.join(archiveDir, path.basename(sPath));
    if (fs.existsSync(dest)) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      dest = path.join(archiveDir, `${path.basename(sPath, '.md')}-${stamp}.md`);
    }
    fs.renameSync(sPath, dest);
  } catch (e) {
    process.stderr.write(
      `[aitri] Warning: could not move the seed to archive/ (${e.code || e.message}) — ` +
      `it was absorbed into original_brief but stays at ${sPath}. ` +
      `Clear the obstruction (e.g. a file named 'archive') and move it yourself, or re-run approve.\n`
    );
  }

  // Pre-rc.80 leftover: feature run-phase used to materialize a FEATURE_IDEA.md
  // copy named IDEA.md. Clean it up only when it is verbatim that copy.
  if (featureRoot) {
    const copy = path.join(dir, 'IDEA.md');
    if (fs.existsSync(copy) && fs.readFileSync(copy, 'utf8') === briefContent) {
      fs.unlinkSync(copy);
    }
  }
  return true;
}

// ── alpha.27 producer-side pre-flight (ADR-031 addendum 2) ───────────────────
//
// Approving Phase 1 archives IDEA.md and unlinks the file. Downstream artifacts
// (manifest entries, test_data arrays, narrative bodies) that referenced IDEA.md
// as a path break post-archive. alpha.25 closed the migration-time scan for
// already-broken projects; alpha.27 closes the at-approve-time scan to prevent
// new projects from entering that state.
//
// Three buckets per ADR-031 (reuses lib/upgrade/idea-ref-classifier.js):
//   auto_fixable — drop element from manifest arrays (files_created, files_modified,
//                  test_files); re-stamp artifactHashes for affected phase if approved.
//   narrative   — flag and BLOCK approve until operator edits.
//   frozen      — silently skip (immutable evidence by design).
//
// Auto-fixes are applied even when narrative blocks the approve — they are
// independently valid structural cleanup. Operator inspects via git diff and
// can revert if intentional.

function setPhaseHashIfApproved(config, phaseKey, newHash) {
  if (!config.artifactHashes) return;
  if (config.artifactHashes[phaseKey] === undefined) return;
  config.artifactHashes[phaseKey] = newHash;
}

function applyPreflightAutoFixes(dir, config, featureScope = false) {
  const classification = classifyIdeaReferences(dir, config, { featureScope });

  const byFile = {};
  for (const r of classification.autoFixable) {
    if (!byFile[r.file]) byFile[r.file] = [];
    byFile[r.file].push(r);
  }

  const appliedFiles = [];
  for (const [fileRel, refs] of Object.entries(byFile)) {
    const fullPath = path.join(dir, fileRel);
    const beforeRaw = fs.readFileSync(fullPath, 'utf8');
    const beforeHash = hashArtifact(beforeRaw);
    const afterContent = applyManifestAutoFix(fullPath, refs);
    const afterHash = hashArtifact(afterContent);
    fs.writeFileSync(fullPath, afterContent, 'utf8');

    const phaseKey = phaseForArtifact(fileRel);
    if (phaseKey) setPhaseHashIfApproved(config, phaseKey, afterHash);

    appendEvent(config, 'approve_preflight_autofix', null, {
      target:      fileRel,
      transform:   `drop ${refs.length} stale IDEA.md ref(s) from ${refs.map(r => r.fieldPath).sort().join(', ')}`,
      before_hash: beforeHash,
      after_hash:  afterHash,
    });
    appliedFiles.push({ file: fileRel, count: refs.length });
  }

  return {
    appliedFiles,
    narrative:    classification.narrative,
    frozenCount:  classification.frozenCount,
  };
}

function buildPreflightBlockMessage(narrative) {
  const byFile = {};
  for (const r of narrative) {
    if (!byFile[r.file]) byFile[r.file] = [];
    byFile[r.file].push(r.fieldPath);
  }
  const fileSection = Object.entries(byFile)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([file, paths]) => {
      const pathLines = [...new Set(paths)].sort().map(p => `      ${p}`).join('\n');
      return `    ${file}:\n${pathLines}`;
    })
    .join('\n');

  return (
    `Cannot approve Phase 1 — IDEA.md absorption would break downstream artifacts.\n\n` +
    `   ${narrative.length} reference(s) to IDEA.md found in ${Object.keys(byFile).length} artifact(s):\n\n${fileSection}\n\n` +
    `   Approving Phase 1 archives IDEA.md content into 01_REQUIREMENTS.json#original_brief\n` +
    `   and removes the file. The references above would break at runtime (ENOENT,\n` +
    `   missing path, failed grep) or leave stale narrative.\n\n` +
    `   What to do:\n` +
    `     1. Edit each reference. For live runtime usages (test_data.files, command\n` +
    `        grep, manifest paths), point to docs that exist or remove the entry.\n` +
    `        For narrative mentions, rewrite to reflect that the brief now lives in\n` +
    `        01_REQUIREMENTS.json#original_brief (or remove the mention entirely).\n` +
    `     2. Re-run: aitri approve 1\n\n` +
    `   Frozen historical records (04_TEST_RESULTS.json, 05_TRACEABILITY.json)\n` +
    `   are not surfaced — they record past state and are immutable by design.\n\n` +
    `   See ADR-031 § addendum 2 (post-destructive on-disk audit protocol).\n`
  );
}

// ── Approval summary builders ────────────────────────────────────────────────
// Per-phase digest of what's being approved. Surfaces enough numerical context
// that the human review prompt is no longer a blind y/N. Each builder returns
// an array of indented lines; `null` means "no summary available".

function fmtCounts(obj) {
  return Object.entries(obj).map(([k, v]) => `${v} ${k}`).join(' · ') || 'none';
}

export function summarizeRequirements(raw) {
  let d;
  try { d = JSON.parse(raw); } catch { return null; }
  const frs  = d.functional_requirements     || [];
  const nfrs = d.non_functional_requirements || [];
  const byPriority = frs.reduce((a, fr) => { const k = (fr.priority || 'unknown').toUpperCase(); a[k] = (a[k] || 0) + 1; return a; }, {});
  const byType     = frs.reduce((a, fr) => { const k = (fr.type     || 'unknown').toLowerCase(); a[k] = (a[k] || 0) + 1; return a; }, {});
  const acs = frs.reduce((n, fr) => n + (fr.acceptance_criteria || []).length, 0);
  const lines = [
    `  Functional requirements: ${frs.length} (${fmtCounts(byPriority)})`,
    `    Types: ${fmtCounts(byType)}`,
    `  Non-functional requirements: ${nfrs.length}`,
    `  Acceptance criteria: ${acs} total`,
  ];
  // Seed provenance at the human checkpoint (ADR-039). The provenance gate fires
  // at `complete 1` on a file the agent wrote alone; `approve` is the one place a
  // human plausibly looks. Surface "N confirmed · M assumed" so a silent
  // "5 confirmed, 0 questions asked" is VISIBLE instead of buried in JSON — and so
  // assumed inputs and open gaps travel to whoever approves.
  const prov = d.idea_provenance;
  if (prov && typeof prov === 'object' && !Array.isArray(prov)) {
    const fields    = Object.keys(prov);
    const assumed   = fields.filter(f => prov[f] === 'assumed');
    const confirmed = fields.filter(f => prov[f] === 'confirmed').length;
    lines.push(`  Seed provenance: ${confirmed} confirmed · ${assumed.length} assumed${assumed.length ? ` — ${assumed.join(', ')}` : ''}`);
    // Per-field source (ADR-043 #5) — a weak "inferred …" stands out next to "IDEA.md",
    // and a "confirmed" with no source is flagged. Shown only when sources are provided.
    const srcs = (d.idea_provenance_sources && typeof d.idea_provenance_sources === 'object' && !Array.isArray(d.idea_provenance_sources))
      ? d.idea_provenance_sources : null;
    if (srcs) {
      for (const f of fields) {
        const src = typeof srcs[f] === 'string' && srcs[f].trim() ? srcs[f].trim() : null;
        const flag = prov[f] === 'confirmed' && !src ? '  ⚠ confirmed with no source' : '';
        lines.push(`    ${f}: ${prov[f]}${src ? ` ← ${src}` : ''}${flag}`);
      }
    }
    // Nudge on the all-confirmed-no-gaps case — the exact shape an over-eager agent
    // produces by marking everything "confirmed" with zero questions asked (the gate
    // cannot tell honest confirmation from inference). Prompt the human to double-check.
    if (fields.length > 0 && assumed.length === 0)
      lines.push(`  ⚠ All ${confirmed} ground-truth inputs are "confirmed" with 0 gaps — verify YOU confirmed these (especially the success metric), not the agent inferring them from docs.`);
    const gaps = Array.isArray(d.idea_gaps)
      ? d.idea_gaps
      : (Array.isArray(d.project_summary?.idea_gaps) ? d.project_summary.idea_gaps : []);
    if (gaps.length)
      lines.push(`  Open seed gaps (confirm before relying on them): ${gaps.length}`);
  }
  return lines;
}

export function summarizeTestCases(raw) {
  let d;
  try { d = JSON.parse(raw); } catch { return null; }
  const tcs = d.test_cases || [];
  const byType     = tcs.reduce((a, tc) => { const k = tc.type     || 'unknown'; a[k] = (a[k] || 0) + 1; return a; }, {});
  const byScenario = tcs.reduce((a, tc) => { const k = tc.scenario || 'unknown'; a[k] = (a[k] || 0) + 1; return a; }, {});
  const linkedFRs = new Set(tcs.map(tc => tc.requirement_id).filter(Boolean)).size;
  return [
    `  Test cases: ${tcs.length}  (linked FRs: ${linkedFRs})`,
    `    Types: ${fmtCounts(byType)}`,
    `    Scenarios: ${fmtCounts(byScenario)}`,
  ];
}

export function summarizeManifest(raw) {
  let d;
  try { d = JSON.parse(raw); } catch { return null; }
  const created  = (d.files_created  || []).length;
  const modified = (d.files_modified || []).length;
  // Malformed entries (null, a string) are dropped before EITHER line reads them — the count
  // line used to throw on a null entry (adversarial pass, rc.33).
  const debt     = (Array.isArray(d.technical_debt) ? d.technical_debt : []).filter(e => e && typeof e === 'object' && !Array.isArray(e));
  const debtLine = debt.length === 0
    ? `  Technical debt: none`
    : `  Technical debt: ${debt.length} substitution${debt.length > 1 ? 's' : ''} (${debt.map(e => e.fr_id).filter(Boolean).join(', ') || 'no fr_id'})`;
  const lines = [
    `  Files created:  ${created}`,
    `  Files modified: ${modified}`,
    debtLine,
  ];
  // C2 (rc.33, ADR-100): the debt entries' own words, not only their count. Lab 1's success
  // criterion was narrowed HERE — `technical_debt[FR-014].reason: "sustained multi-cycle
  // oscillation was not a requirement"` — and the count line was all the human saw at the
  // gate that approved it. One line per entry, truncated; the full text is in --show.
  const clip = (t, n) => { const s = typeof t === 'string' ? t.replace(/\s+/g, ' ').trim() : ''; return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  for (const e of debt.slice(0, 12)) {
    const sub = clip(e.substitution, 90);
    const why = clip(e.reason, 90);
    // A reason-only entry (e.g. the reserved `SEC-GATE` record) prints its reason as the text.
    const text = sub ? `${sub}${why ? `  (${why})` : ''}` : (why || '(no substitution text)');
    lines.push(`    ${e.fr_id || '(no fr_id)'} — ${text}`);
  }
  if (debt.length > 12) lines.push(`    … ${debt.length - 12} more — review with --show`);
  return lines;
}

export function summarizeCompliance(raw) {
  let d;
  try { d = JSON.parse(raw); } catch { return null; }
  const rc      = d.requirement_compliance || [];
  const byLevel = rc.reduce((a, r) => { const k = r.level || 'unknown'; a[k] = (a[k] || 0) + 1; return a; }, {});
  return [
    `  Overall status: ${d.overall_status || '(unset)'}`,
    `  Requirement compliance: ${rc.length} entries (${fmtCounts(byLevel)})`,
    `  Phases completed: ${(d.phases_completed || []).length}`,
  ];
}

export function summarizeMarkdownSections(raw, label = 'Sections') {
  if (!raw) return null;
  const sections = raw.split('\n')
    .filter(l => /^##\s+/.test(l))
    .map(l => l.replace(/^##\s+/, '').trim());
  const out = [`  ${label} (${sections.length}):`];
  for (const s of sections.slice(0, 8)) out.push(`    • ${s}`);
  if (sections.length > 8) out.push(`    … and ${sections.length - 8} more`);
  return out;
}

export function buildApprovalSummary(phase, raw) {
  if (raw == null) return null;
  switch (phase) {
    case 1: return summarizeRequirements(raw);
    case 2: return summarizeMarkdownSections(raw);
    case 3: return summarizeTestCases(raw);
    case 4: return summarizeManifest(raw);
    case 5: return summarizeCompliance(raw);
    case 'ux':        return summarizeMarkdownSections(raw);
    case 'discovery': return summarizeMarkdownSections(raw);
    case 'review':    return summarizeMarkdownSections(raw, 'Review sections');
    default:          return null;
  }
}

// FB-APPROVE-UX-0715: what approving means at each gate, in the human's terms. The
// field showed "approve 4" read as final product sign-off — it is build-phase review
// preceding Aitri's independent verify. One meaning per gate, stated at the checkpoint.
const APPROVAL_MEANING = {
  1: ['The requirement set is sealed as the input for every later phase — architecture,',
      'tests, and build all trace back to these FRs.'],
  2: ['The system design becomes the build blueprint — the developer implements against',
      'it with no further architecture input.'],
  3: ['These test cases become the acceptance contract — the build is done only when',
      'they run green, and verify-run measures against them.'],
  4: ['You are approving the BUILD PHASE, not the final product. The test results in',
      'this report are agent-attested; Aitri does not take their word — verify-run',
      're-executes the suite independently next, and verify-complete is the gate that',
      'unlocks Deploy.'],
  5: ['Final gate: the traceability proof becomes the shipping record — every MUST FR',
      'traced to a passing test.'],
  ux: ['The UX spec becomes the visual contract — architecture and build implement this',
       'design as written. A difference from the client\'s own design is a transcription',
       'error to fix BEFORE approving.'],
  discovery: ['The discovery brief seeds the requirements — a gap here propagates into',
              'every FR derived from it.'],
  review: ['You accept the recorded code-review verdict as an input to the deploy decision.'],
};

// B1 (rc.12): print the approval summary on EVERY approve — TTY and agent mode.
// Previously this no-op'd on !isTTY, so an agent running approve surfaced nothing
// and the content-judgment surface collapsed. The summary now lands in the log /
// PR for a human to review regardless of who runs the command.
// FB-APPROVE-UX-0715: shared checkpoint grammar — a labeled WHAT-YOU-ARE-REVIEWING /
// WHAT-APPROVING-MEANS block, plain-terminal-safe, structured to survive being
// quoted by a relaying agent.
// C2 (rc.33, ADR-100): the success criteria, said where the next artifact is approved. At
// `approve discovery` the SEED's criteria (still on disk until approve 1) beside the
// discovery's — lab 1's discovery quantified the client's "visible oscillations" into "one
// local maximum within 1000 ticks" and the human approved the restatement without the
// original in view. At `approve 1` the criteria (discovery, else the seed's own section) and
// the coverage_map's size — the human checks each criterion has a disposition; nothing is
// matched by heuristic (measured: word overlap is ≈ 1-in-3 precise and 100 % false on a
// pipeline whose criteria are NFRs). Shown, never decided on. Never throws.
export function successCriteriaLines(phase, dir, config, featureRoot, artPath) {
  try {
    const readSeed = () => { try { return fs.readFileSync(seedPath(dir, config, featureRoot), 'utf8'); } catch { return ''; } };
    const list = (sc) => [
      ...sc.items.map((t, i) => `    ${i + 1}. ${t}`),
      ...(sc.total > sc.items.length ? [`    … ${sc.total - sc.items.length} more — review with --show`] : []),
    ];
    if (phase === 'discovery') {
      const seedSc = successCriteria(readSeed());
      const discSc = successCriteria(fs.readFileSync(artPath, 'utf8'));
      if (!seedSc.total && !discSc.total) return [];
      return [
        `  Success criteria — seed brief (${seedSc.total}) vs discovery (${discSc.total}); the client's words win over a restatement:`,
        ...(seedSc.total ? [`    seed:`, ...list(seedSc)] : [`    seed: (no list items under ## Success Criteria in the seed brief)`]),
        ...(discSc.total ? [`    discovery:`, ...list(discSc)] : [`    discovery: (no list items under ## Success Criteria)`]),
      ];
    }
    if (phase === 1) {
      // Sources in order: the discovery; the seed on disk (first approve 1); the seed as
      // absorbed into `original_brief` (every RE-approval — the seed is archived at the first
      // approve 1, and in the field the section survives there in 57/61 files).
      let req = null;
      try { req = JSON.parse(fs.readFileSync(artPath, 'utf8')); } catch { /* summary already reports parse state */ }
      const disc = readArtifact(dir, '00_DISCOVERY.md', config.artifactsDir || '') || '';
      let sc = successCriteria(disc); let source = 'discovery';
      if (!sc.total) { sc = successCriteria(readSeed()); source = 'seed brief'; }
      if (!sc.total && typeof req?.original_brief === 'string') { sc = successCriteria(req.original_brief); source = 'seed brief, as absorbed into original_brief'; }
      if (!sc.total) return [];
      const map = Array.isArray(req?.coverage_map) ? req.coverage_map : null;
      const oos = map ? map.filter(e => e?.disposition === 'out_of_scope').length : 0;
      return [
        `  Success criteria (${source}, ${sc.total}) — check each one has a disposition in coverage_map${map ? ` (${map.length} entries, ${oos} out_of_scope)` : ''}:`,
        ...list(sc),
      ];
    }
  } catch { /* advisory — never block the gate */ }
  return [];
}

function printApprovalSummary(phase, key, p, artPath, extraLines = []) {
  let raw = null;
  try { raw = fs.readFileSync(artPath, 'utf8'); } catch { /* unreadable */ }
  const lines = [...(buildApprovalSummary(phase, raw) || []), ...extraLines];
  const bar = '─'.repeat(60);
  process.stdout.write(`\n${bar}\n`);
  process.stdout.write(`⏸  HUMAN CHECKPOINT — approve ${key} (${p.name})\n`);
  process.stdout.write(`\nWHAT YOU ARE REVIEWING\n`);
  process.stdout.write(`  Artifact: ${p.artifact}\n`);
  if (lines && lines.length) {
    for (const l of lines) process.stdout.write(`${l}\n`);
  } else {
    process.stdout.write(`  (no summary available — review the artifact directly)\n`);
  }
  const meaning = APPROVAL_MEANING[phase];
  if (meaning) {
    process.stdout.write(`\nWHAT APPROVING MEANS\n`);
    for (const m of meaning) process.stdout.write(`  ${m}\n`);
  }
  process.stdout.write(`${bar}\n`);
}

// B1 (rc.12): print the real Human Review checklist from the phase template's
// single source, so the human sees the exact items without re-opening the briefing.
function printHumanReviewChecklist(phase, data = {}) {
  const tmpl = TEMPLATE_BY_PHASE[phase];
  if (!tmpl) return;
  // Pass the checklist's own placeholders (validator floors, scope tokens) so a line like
  // `no_go_zone has ≥{{MIN_NGZ}} items` prints the real number, not a blank. The old
  // blanket-strip rendered `≥ items` — the floor silently lost.
  const checklist = extractHumanReview(tmpl, data);
  if (checklist) process.stdout.write(`\n${checklist}\n`);
}

/** Held files under the feature's own folder that the ROOT frame classifies as Aitri's own. */
function featureOnlyFiles(files, dir, featureRoot) {
  let rootConfig = {};
  try { rootConfig = loadConfig(featureRoot, { tolerateConflict: true }) || {}; } catch { /* default frame */ }
  return files.filter(f => fs.existsSync(path.join(dir, f)) &&
    isAitriStatePath(path.relative(featureRoot, path.join(dir, f)), rootConfig));
}

// APPROVE-READ-1218: the last block before the y/N. Never throws — a missing fact never blocks.
function printBrief(brief) {
  if (brief.length) process.stdout.write(`\nIN SHORT\n${brief.map(l => `  ${l}`).join('\n')}\n`);
}

function composeBrief({ dir, config, phase, key, p, artPath, changed, drift, rederived, same, delta, wasAlreadyApproved }) {
  try {
    const raw  = readText(artPath);
    const stored = config.artifactHashes?.[String(phase)];
    const last = wasAlreadyApproved ? stored
      : config.reapprovalPending?.[String(phase)]?.prevHash || config.lastApprovedHashes?.[String(phase)];
    const past = (config.events || []).filter(e => e?.event === 'approved' && String(e.phase) === String(phase)).pop();
    const earlier = past || config.frSnapshots?.[String(phase)];   // the event may have been evicted
    // Edited between `complete` and a FIRST approve: `artifactHashes` is the completed hash.
    const ref = last || (drift ? stored : undefined);
    const kind = changed ? 'changed' : rederived ? 'rederived' : same ? 'same' : wasAlreadyApproved ? 'already'
      : last ? (hashArtifact(raw) === last ? 'same' : 'changed') : earlier ? 'unrecorded' : 'first';
    const diff = kind === 'changed' || kind === 'rederived' ? artifactDiff(dir, path.relative(dir, artPath)) : null;
    // A trial cascade on a copy: the same function that will run, so the warning cannot disagree.
    const trial  = structuredClone(config);
    const resets = wasAlreadyApproved
      ? cascadeInvalidate(trial, phase).map(x => String(PHASE_DEFS[x]?.alias || x)) : [];
    if (config.verifyPassed && !trial.verifyPassed) resets.push('the test verification');
    return approvalBrief({
      key, artifact: p.artifact, kind, diff, delta, resets,
      ...(drift && !last ? { since: 'it was completed' } : {}),
      headIsApproved: !!(diff && ref && hashArtifact(diff.headText) === ref),
      comparable: !!stored,
      digest: ((buildApprovalSummary(phase, raw) || [])[0] || '').trim().replace(/:$/, ''),
      look: attention(phase, raw),
      approvedAt: past?.at ? new Date(past.at).toLocaleString() : null,
      tty: !!process.stdin.isTTY,
    });
  } catch { return []; }
}

function askChecklist(phase, key, sv, sa, brief) {
  if (!process.stdin.isTTY) {
    printBrief(brief);
    // Agent mode with humanApprovalGate OFF (the gate is enforced earlier): approval
    // proceeds, but this is still a human-review checkpoint. Surface it so the agent
    // relays it to the user instead of silently chaining to the next phase.
    process.stdout.write(
      `\n⚠️  HUMAN REVIEW CHECKPOINT — Phase ${key}\n` +
      `   The checklist above is for a human. Present this approval and the artifact to\n` +
      `   the user; do not chain to the next phase without their confirmation.\n` +
      `   For a hard stop in agent mode (large projects), set "humanApprovalGate": true in .aitri.\n`
    );
    return;
  }
  process.stdout.write(
    `\n⚠️  Human Review required before approving Phase ${key}.\n` +
    `   Confirm every item in the checklist above before approving.\n`
  );
  printBrief(brief);
  process.stdout.write(`\n   Have you reviewed the summary and completed every checklist item? (y/N): `);
  const answer = readStdinSync(10).trim().toLowerCase();
  if (answer !== 'y' && answer !== 'yes') {
    process.stderr.write(
      `\n❌ NOT APPROVED — approval cancelled, nothing was saved. Complete the Human Review checklist first.\n` +
      `   Tip: run 'aitri ${sv}run-phase${sa} ${key}' to see the checklist.\n`
    );
    process.exit(1);
  }
}

export function cmdApprove({ dir, args, err, featureRoot, scopeName }) {
  const { verb: sv, arg: sa } = scopeTokens(featureRoot, scopeName);
  const raw   = args[0];
  const phase = OPTIONAL_PHASES.includes(raw) ? raw : PHASE_ALIASES[raw] !== undefined ? PHASE_ALIASES[raw] : parseInt(raw);
  const p     = PHASE_DEFS[phase];

  if (!p) err(`Usage: aitri approve <requirements|architecture|tests|build|deploy|ux|discovery|review>`);

  const config = loadConfig(dir);
  const wasAlreadyApproved = (config.approvedPhases || []).map(String).includes(String(phase));
  const artPath = artifactPath(dir, config, p.artifact);

  if (!fs.existsSync(artPath)) {
    // 2.3 (UX-PRO-0707 follow-up): "Complete phase N first" is a dead end when the pipeline
    // is earlier (complete N then says "save the artifact first") — point at the real step.
    const next = featureRoot ? null : topNextAction(dir);
    const hint = next
      ? `\nNext: ${next.command}${next.reason ? `  (${next.reason})` : ''}`
      : `\nRun: aitri ${sv}status${sa} to see the current phase and its next step.`;
    err(`Artifact missing (${p.artifact} not written yet).${hint}`);
  }

  const completed = new Set(config.completedPhases || []);
  const key = p.alias || phase; // human-readable key for output messages
  if (!completed.has(phase)) {
    err(`Phase ${key} has not been validated.\nRun: aitri ${sv}complete${sa} ${key}  (must pass before approving)`);
  }

  // rc.30 (WORKPLAN-1215 A2): sealing the deploy phase is sealing a release; before this
  // `approve 5` never read `verifyPassed` (only `run-phase 5` did), so the in-place amend
  // route sealed a release on an unverified tree. One predicate with run-phase 5 / complete 5.
  if (phase === 5) {
    const gate = deployVerifyGate(config, { verb: sv, arg: sa });
    if (gate) err(gate);
  }

  // Ordering gate (§3.1, rc.64 adopter): a phase cannot be approved while an upstream
  // phase it depends on is not approved — otherwise a feature can reach
  // "deploy approved" over a Phase 1/UX that was never validated.
  const approvedSet = new Set((config.approvedPhases || []).map(String));
  const unapproved = upstreamProducers(phase).filter(u => !approvedSet.has(String(u.phase)));
  if (unapproved.length) {
    err(
      `Cannot approve ${key} — upstream phase(s) not approved: ${unapproved.map(u => u.alias).join(', ')}.\n` +
      `  Approve the pipeline in order. Next: aitri ${sv}status${sa}`
    );
  }

  // A1 (rc.29, WORKPLAN-1215): the OTHER way a changed artifact reaches approve — edited in
  // place, then `complete` (which withdrew the approval and re-stamped the hash, so `hasDrift`
  // is false here). The marker `complete` left says so; show the human what changed, exactly
  // as the drift path does. No gate: approval proceeds as it did; it just stops being blind.
  const reapproval = config.reapprovalPending?.[String(phase)];
  let reapprovalShown = false;
  let briefState = {};            // what the last-line brief says (APPROVE-READ-1218)
  if (reapproval && !hasDrift(dir, config, phase, p.artifact)) {
    const relArt = path.relative(dir, artPath);
    let currentHash = null;
    try { currentHash = hashArtifact(fs.readFileSync(artPath, 'utf8')); } catch { /* read fails below with its own error */ }
    if (reapproval.cause === 'rederive') {
      briefState = { rederived: true };
      // rc.30: the sanctioned run-phase route — the phase was re-derived after an upstream change
      // and came back different from its last approved version, as a re-derivation is expected to.
      // Information, not a drift: no diff dump, no drift record. (Byte-identical regenerations
      // never reach here — `complete` clears the marker and `approve` prints RE-CONFIRMATION.)
      process.stdout.write(`\nℹ ${p.artifact} was re-derived after an upstream change and differs from the version last approved (expected for a re-derivation) — review it with --show.\n`);
    } else if (reapproval.prevHash && currentHash === reapproval.prevHash) {
      // Reverted to the approved content after the edit (adversarial pass): nothing changed
      // versus the last approval — say that, not "review what changed".
      briefState = { same: true };
      process.stdout.write(`\nℹ ${p.artifact} was edited and re-completed after its last approval, then reverted — it is byte-identical to the version last approved.\n`);
    } else {
      reapprovalShown = true;
      briefState = { changed: true };
      process.stdout.write(
        (reapproval.cause === 'cascade'
          ? `\n⚠️  RE-APPROVAL — ${p.artifact} was reset by an upstream change and DIFFERS from the version last approved`
          : `\n⚠️  RE-APPROVAL — ${p.artifact} was edited in place and re-completed after its last approval`) +
        `${reapproval.at ? ` (${new Date(reapproval.at).toLocaleString()})` : ''}.\n` +
        (process.stdin.isTTY
          ? `   Review what changed before approving again.\n`
          : `   This approval proceeds in agent mode — relay the change below to the human before continuing.\n`) +
        (reapproval.prevHash ? `   approved hash ${String(reapproval.prevHash).slice(0, 12)} → current ${String(currentHash || '').slice(0, 12)}\n` : '')
      );
      const diffBlock = buildArtifactDriftDiff(dir, relArt);
      if (diffBlock) process.stdout.write(diffBlock);
      else {
        // Three states collapse into "no working-tree diff": not a git repo, artifact untracked
        // (spec/ before its first commit), or the edit already committed. Say which.
        let state = 'no-git';
        try {
          execFileSync('git', ['rev-parse', '--git-dir'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] });
          try { execFileSync('git', ['ls-files', '--error-unmatch', '--', relArt], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] }); state = 'committed'; }
          catch { state = 'untracked'; }
        } catch { /* no git */ }
        process.stdout.write(
          state === 'committed' ? `\n   (the edit is already committed, so there is no working-tree diff — review with --show or: git log -p -- ${relArt})\n`
          : state === 'untracked' ? `\n   (the artifact is not tracked by git yet, so there is no diff to show — review it with --show)\n`
          : `\n   (no git repository — review the artifact with --show)\n`
        );
      }
    }
  }

  // rc.30 (WORKPLAN-1215 A2 — the "informed re-confirmation", what survived the panel of the
  // `--reconfirm` batch idea): the artifact is byte-identical to the version this human last
  // approved and is being approved again after an upstream change. Say what changed upstream
  // since that approval (FR delta — the same reader run-phase uses) and how often each modified
  // FR id appears in this unchanged artifact. Information, not a verdict (ADR-080): whether the
  // upstream change SHOULD have altered it is the human's call; the `y` just stops being blind.
  let reconfirm = false;
  if (!wasAlreadyApproved && !reapproval) {
    const last = config.lastApprovedHashes?.[String(phase)];
    let currentHash = null;
    try { currentHash = hashArtifact(fs.readFileSync(artPath, 'utf8')); } catch { /* read fails below */ }
    if (last && currentHash === last) {
      reconfirm = true;
      briefState = { same: true };
      let deltaLines = [];
      if (phase !== 1 && phase !== 'discovery') {
        try {
          const reqs  = JSON.parse(readArtifact(dir, '01_REQUIREMENTS.json', config.artifactsDir || '') || 'null');
          const delta = frDeltaSince(config, phase, reqs, computeFrContentHashes);
          briefState.delta = delta;
          if (delta && delta.any) {
            const text = fs.readFileSync(artPath, 'utf8');
            const mentions = idMentions(text, [...delta.modified, ...delta.removed]);
            if (delta.added.length)    deltaLines.push(`   + added since then:    ${delta.added.join(', ')}`);
            if (delta.removed.length)  deltaLines.push(`   - removed since then:  ${delta.removed.map(id => `${id} (mentioned here ×${mentions[id]})`).join(', ')}`);
            if (delta.modified.length) deltaLines.push(`   ~ modified since then: ${delta.modified.map(id => `${id} (mentioned here ×${mentions[id]})`).join(', ')}`);
          } else if (delta) {
            deltaLines.push(delta.contentKnown
              ? `   FRs unchanged since that approval (none added, removed or modified; NFRs are not compared).`
              : `   No FR added or removed since that approval (no content record to tell whether one was modified).`);
          }
        } catch { /* malformed requirements — the identity note still prints */ }
      }
      process.stdout.write(
        `\nℹ RE-CONFIRMATION — ${p.artifact} is byte-identical to the version last approved; it is being approved again after an upstream change.\n` +
        (deltaLines.length ? deltaLines.join('\n') + '\n' : '') +
        `   Re-confirm only if that change should not have altered this artifact; otherwise re-derive with \`aitri ${sv}run-phase${sa} ${key}\`.\n`
      );
    }
  }

  const driftDetected = hasDrift(dir, config, phase, p.artifact);
  if (driftDetected) briefState = { changed: true, drift: true };
  const brief = composeBrief({ dir, config, phase, key, p, artPath, wasAlreadyApproved, ...briefState });
  if (driftDetected) {
    if (!process.stdin.isTTY) {
      process.stderr.write(
        `\n❌ Phase ${key} artifact changed after approval — human review required.\n` +
        `   An agent cannot re-approve after an in-place edit (drift).\n` +
        `   • To accept the edited content: a human runs 'aitri ${sv}approve${sa} ${key}' after reviewing it.\n` +
        `   • To REDO the phase from scratch: 'aitri ${sv}run-phase${sa} ${key}' is the sanctioned path —\n` +
        `     it re-opens the phase and cascade-invalidates downstream, so you can re-derive cleanly.\n`
      );
      process.exit(1);
    }
    // A5 (alpha.3): if `git diff HEAD -- <artifact>` is clean, the drift is
    // bookkeeping-only (stored hash is stale, artifact content matches the
    // committed state). In that case re-approve's cascade is pure re-work —
    // hint the operator to use `aitri rehash` instead.
    const relArt = path.relative(dir, artPath);
    let gitClean = null;
    try {
      const out = execFileSync(
        'git', ['diff', 'HEAD', '--', relArt],
        { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' },
      ).trim();
      gitClean = out.length === 0;
    } catch { /* git unavailable — skip hint, keep default flow */ }

    process.stdout.write(
      `\n⚠️  DRIFT — ${p.artifact} was modified after approval.\n` +
      `   Review what changed in the artifact before re-approving.\n`
    );
    // D3 (UPLAN-0703): the after-drift path already ran `git diff HEAD` to decide the rehash
    // hint — but it never SHOWED the diff, so the human re-approved a changed artifact blind.
    // Print the bounded diff of the actual change before the y/N prompt.
    if (gitClean === false) {
      const diffBlock = buildArtifactDriftDiff(dir, relArt);
      if (diffBlock) process.stdout.write(diffBlock);
    }
    if (gitClean === true) {
      process.stdout.write(
        `\n   NOTE: git diff HEAD shows no uncommitted changes to this artifact.\n` +
        `         The drift is likely legacy bookkeeping (stale hash from a prior\n` +
        `         Aitri version) rather than new content. To fix bookkeeping only\n` +
        `         (without cascading invalidation to downstream phases), run:\n` +
        `             aitri ${sv}rehash${sa} ${key}\n` +
        `         Re-approving here is correct only if the artifact content\n` +
        `         actually needs a fresh review.\n`
      );
    }
    printBrief(brief);
    process.stdout.write(`\n   Proceed with re-approval? One more confirmation follows the checklist. (y/N): `);
    const driftAns = readStdinSync(10).trim().toLowerCase();
    if (driftAns !== 'y' && driftAns !== 'yes') {
      process.stderr.write(`\n❌ NOT APPROVED — re-approval cancelled, nothing was saved.\n`);
      process.exit(1);
    }
  }

  // D2 (UPLAN-0703): `--show` prints the FULL artifact before the checklist, so approval of
  // phases 2–5 is no longer y/N over a count summary / heading list. Opt-in (not auto-on:
  // a Phase-2 design can be long, and forced content in agent mode would pollute transcripts).
  // A TTY user who did NOT pass it gets a one-line hint. Markdown prints verbatim; the
  // traceability JSON routes through the existing export renderer (reuse, not a 2nd renderer);
  // other JSON prints pretty. Non-fatal — a render failure never blocks the approval.
  if (args.includes('--show')) {
    process.stdout.write(showArtifact(dir, config, p, artPath));
  } else if (process.stdin.isTTY) {
    process.stdout.write(`\nℹ  Review the full artifact before approving:  aitri ${sv}approve${sa} ${raw} --show\n`);
  }

  printApprovalSummary(phase, key, p, artPath, successCriteriaLines(phase, dir, config, featureRoot, artPath));   // B1 — always (TTY + agent)
  // Checklist placeholders: scope-correct validator floors (shared scopeFloors SSoT) + scope
  // tokens, so the printed items render real values instead of `≥ ` / bare `complete`.
  const floors = scopeFloors(!!featureRoot);
  printHumanReviewChecklist(phase, {
    MIN_FR:  String(floors.minFR),
    MIN_NFR: String(floors.minNFR),
    MIN_NGZ: String(floors.minNoGo),
    SCOPE_VERB: sv,
    SCOPE_ARG:  sa,
  });

  // D5 (UPLAN-0703): shift-left the intent-coverage audit. At approve 1 — the moment a
  // dropped need is cheapest to catch (a JSON edit, not a pipeline re-open) — surface
  // whether the requirements coverage audit has run for THIS version of the requirements.
  // Informational (root + feature): the human approves informed; the agent relays it
  // (consistent with D1). NOT a gate — the audit is agent-performed, so a "no approve
  // without audit" block would only verify presence of a file the same agent wrote.
  if (phase === 1) {
    const auditState = requirementsAuditState(dir, config);
    if (auditState.hasRequirements && !auditState.fresh) {
      process.stdout.write(
        `\nℹ  Intent-coverage audit not run for this version of the requirements — it catches\n` +
        `   silently dropped client needs. Best from a FRESH session (no self-grading bias):\n` +
        `     aitri ${sv}audit${sa} requirements\n`
      );
    }
  }

  // B2 (rc.12): opt-in hard human gate. Default is print-and-proceed (autonomy for
  // CI / agent runs / MVPs — equally valid). A project that wants a human at every
  // approval (typically larger projects) sets "humanApprovalGate": true in .aitri;
  // then agent-mode approval blocks and a human must run it after review.
  if (!process.stdin.isTTY && config.humanApprovalGate) {
    err(
      `humanApprovalGate is ON — Phase ${key} approval requires a human.\n` +
      `   Review the artifact and the Human Review checklist above, then run\n` +
      `   'aitri ${sv}approve${sa} ${key}' manually in your terminal.`
    );
  }

  askChecklist(phase, key, sv, sa, brief);

  // First approve of Phase 1 absorbs IDEA.md into the artifact and removes
  // the file. Done before hash recording so the stored hash matches the
  // post-archive content (no false drift on next status check).
  //
  // Pre-flight scan (alpha.27 + ADR-031 addendum 2): classify downstream refs
  // to IDEA.md before the destructive op. Apply auto-fixes mechanically; block
  // the approve if narrative refs remain. Prevents new projects from getting
  // into the post-absorbed-broken state Hub had to recover from.
  let archivedIdea = false;
  if (phase === 1 && !wasAlreadyApproved) {
    const ideaPath = seedPath(dir, config, featureRoot);
    if (fs.existsSync(ideaPath)) {
      const { appliedFiles, narrative } = applyPreflightAutoFixes(dir, config, !!featureRoot);

      if (appliedFiles.length > 0) {
        console.log('\nℹ️  Pre-flight auto-fixed (drop stale IDEA.md refs from documented arrays):');
        for (const a of appliedFiles) {
          console.log(`     ✓ ${a.file} — ${a.count} ref${a.count === 1 ? '' : 's'} dropped`);
        }
      }

      if (narrative.length > 0) {
        // Persist auto-fix mutations + events even on block — they are
        // independently valid structural cleanup. err() handles exit/throw
        // (testable surface).
        saveConfig(dir, config);
        err(buildPreflightBlockMessage(narrative));
      }

      archivedIdea = archiveIdeaIntoRequirements(dir, artPath, config, featureRoot);
    }
  }

  config.approvedPhases = [...new Set([...(config.approvedPhases || []), phase])];

  // Store artifact hash at approval time — enables drift detection in status/validate
  // NOTE: clearDriftPhase must only run after the hash is updated. If the read fails,
  // re-throw so saveConfig is never called with an inconsistent state (cleared driftPhases
  // but stale hash), which would cause validate to report phantom drift indefinitely.
  try {
    const artifactContent = fs.readFileSync(artPath, 'utf8');
    const approvedHash = hashArtifact(artifactContent);
    config.artifactHashes = { ...(config.artifactHashes || {}), [String(phase)]: approvedHash };
    stampLastApprovedHash(config, phase, approvedHash);   // A1 (rc.29): survives the cascade
    clearReapprovalPending(config, phase);                 // A1: the human has now seen it
  } catch (e) {
    process.stderr.write(`\n❌ Could not read artifact to record approval hash: ${e.message}\n`);
    process.exit(1);
  }

  clearDriftPhase(config, phase);
  // Approving resolves any prior rejection of this phase — clear the stale
  // advisory so status/resume stop showing a rejection that was addressed.
  if (config.rejections && config.rejections[String(phase)]) delete config.rejections[String(phase)];
  const cascaded = wasAlreadyApproved ? cascadeInvalidate(config, phase) : [];

  // Record reconcile baseline when build is approved. Since rc.24 the baseline SURVIVES
  // cascadeInvalidate (it is a fact about the code, not the artifact chain), so a
  // re-approval compares against it.
  //
  // D1 (WORKPLAN-1215 / FB-LAB-1209): the baseline advances ONLY over files a build report
  // written since that baseline declares (this one, or a sibling pipeline's). A committed
  // behavioral file since the previous baseline that no such report declares holds the
  // baseline where it was and is named below — otherwise `approve 4` was a side door past
  // every `reconcile --resolve` gate (labs 1/2). No prior git baseline (first approval,
  // fresh clone, mtime project) → stamp as before.
  let baselineHold = null;        // { undeclared: [...] } | { unreachable: true } | null
  let rootBaselineHold = null;
  let uncommittedDeclared = [];
  if (phase === 4) {
    let buildReport = {};
    try { buildReport = JSON.parse(fs.readFileSync(artPath, 'utf8')); } catch { /* validated upstream; tolerate */ }
    // Declarations are PROJECT-WIDE but TIME-BOUND: this report, plus any pipeline whose
    // report was written since the baseline being judged (rc.24 adversarial passes: the
    // approving report alone let interleaved features hold the root forever; every report
    // ever approved let a months-old build vouch for today's off-pipeline edit).
    const projectRoot = featureRoot || dir;
    let projectRootConfig = config;
    if (featureRoot) { try { projectRootConfig = loadConfig(featureRoot, { tolerateConflict: true }); } catch { projectRootConfig = null; } }
    const ownDeclared = declaredBuildFiles(buildReport);
    // Feature holds judge out-of-subtree paths in the ROOT's frame, so root/sibling
    // artifacts under a contained layout are never feature drift.
    const rootCtx = featureRoot ? verifyRefRootCtx(featureRoot, projectRootConfig || {}) : null;
    const ownDeclaredSince = declaredFilesSince(projectRoot, projectRootConfig, config.reconcileState?.baseRef, [buildReport]);
    baselineHold = computeBaselineHold(dir, config, ownDeclaredSince, rootCtx);
    // D4 (UPLAN-0703): the git-HEAD baseline probe has one owner now
    // (computeReconcileBaseline). approve holds config in memory and saves it once
    // below, so it assigns the computed state directly rather than routing through
    // stampReconcileBaseline (which would load+save a second time). The feature-scope
    // root advance below still uses stampReconcileBaseline — that target is a DIFFERENT
    // config that approve does not hold.
    if (!baselineHold) config.reconcileState = computeReconcileBaseline(dir);
    uncommittedDeclared = uncommittedDeclaredFiles(dir, config, ownDeclared, rootCtx);

    // Cross-scope advance: when approving in feature scope, root project's
    // reconcile baseline must also advance to the same SHA. Otherwise root
    // drift detection flags every feature-implementation file (which lives at
    // root in flat-codebase projects like Go monoliths) as off-pipeline change.
    // Conceptual model: root baseline = last point where ANY pipeline sealed
    // its code state. Approving any Phase 4 seals that pipeline's code.
    // See BACKLOG.md "Pre-promotion findings (Codex canary 2026-05-11)" P1.
    // D1 applies in the root frame too: root drift the feature's report does not
    // declare holds the ROOT baseline (same reader, same matcher).
    if (featureRoot) {
      const rootDeclaredSince = projectRootConfig
        ? declaredFilesSince(featureRoot, projectRootConfig, projectRootConfig.reconcileState?.baseRef, [buildReport])
        : ownDeclared;
      rootBaselineHold = projectRootConfig ? computeBaselineHold(featureRoot, projectRootConfig, rootDeclaredSince) : null;
      if (!rootBaselineHold) stampReconcileBaseline(featureRoot);
    }
  }

  clearCascadePending(config, phase);   // C5b: this phase is re-derived + approved

  // TPA-11: snapshot the FR-id set this DOWNSTREAM phase was approved against, so a
  // later re-derivation (after an upstream requirements change cascades it) can show
  // which FRs were added/removed and the agent does not re-omit them. Phase 1 IS the
  // requirements, and discovery precedes them — no FR delta to track for either.
  if (phase !== 1 && phase !== 'discovery') {
    const reqRaw = readArtifact(dir, '01_REQUIREMENTS.json', config.artifactsDir || '');
    if (reqRaw) {
      try {
        const reqs  = JSON.parse(reqRaw);
        const frIds = (reqs.functional_requirements || []).map(fr => fr.id).filter(Boolean);
        writeFrSnapshot(config, phase, frIds);
        // Cause C (rc.23): content hashes too, so a re-derivation can name a MODIFIED FR.
        writeFrContentSnapshot(config, phase, computeFrContentHashes(reqs));
      } catch { /* malformed requirements — skip the snapshot */ }
    }
  }

  // RELEASE-VERSION-0722 (rc.9): sealing phase 5 seals a RELEASE — carry its identity
  // into the event log so the history of "which version shipped from which verified
  // state" accumulates across cycles. Tolerant read; {} on absent/malformed.
  let sealedRelease = null;
  if (phase === 5) {
    try {
      const t = JSON.parse(readArtifactFile(artifactPath(dir, config, '05_TRACEABILITY.json')));
      if (typeof t.version === 'string' && t.version.trim()) {
        sealedRelease = {
          version: t.version.trim(),
          version_source: typeof t.version_source === 'string' ? t.version_source : null,
        };
      }
    } catch { /* absent/malformed — event carries no release payload */ }
  }
  // First-class release history (rc.9 skeptic finding): the event log is capped at 20
  // entries and one pipeline cycle emits ~12+, so an event-only record survives barely
  // one cycle — the same eviction lesson that made lastVerifyRun a first-class field
  // (SCHEMA.md, rc.25). releaseHistory persists the seals across cycles; capped at 50.
  if (sealedRelease) {
    config.releaseHistory = [
      ...(Array.isArray(config.releaseHistory) ? config.releaseHistory : []),
      { ...sealedRelease, at: new Date().toISOString() },
    ].slice(-50);
  }
  // D9 (rc.25): `status`/`resume` list re-approvals after drift. Deriving that list from
  // the 20-capped event log made it forget after one busy cycle (lab 3). First-class
  // record, capped at 50 (same precedent as `releaseHistory`); the event stays as well.
  // rc.29 (A1, adversarial pass): the complete-path re-approval of a CHANGED artifact is the same
  // fact as a drift re-approval and gets the same first-class record — otherwise `status`/Hub
  // showed it on one path and not the other. `via` says which path.
  if (driftDetected || reapprovalShown) {
    config.driftReapprovals = [
      ...(Array.isArray(config.driftReapprovals) ? config.driftReapprovals : []).filter(e => String(e?.phase) !== String(phase)),
      { phase, at: new Date().toISOString(), ...(reapprovalShown && !driftDetected ? { via: 'complete' } : {}) },
    ].slice(-50);   // one entry per phase (the latest); a re-derivation prunes it (cascadeInvalidate)
  }
  appendEvent(config, 'approved', phase, {
    ...(archivedIdea ? { ideaArchived: true } : driftDetected ? { afterDrift: true } : reapprovalShown ? { afterEdit: true } : reconfirm ? { via: 'reconfirm' } : {}),
    ...(baselineHold?.undeclared ? { baselineHeld: baselineHold.undeclared.length } : {}),
    ...(baselineHold?.unreachable ? { baselineUnreachable: true } : {}),
    ...(rootBaselineHold?.undeclared ? { rootBaselineHeld: rootBaselineHold.undeclared.length } : {}),
    ...(rootBaselineHold?.unreachable ? { rootBaselineUnreachable: true } : {}),
    ...(sealedRelease ? { version: sealedRelease.version, version_source: sealedRelease.version_source } : {}),
    // B1 (rc.32, ADR-099): HOW this approve was run — a transport fact (stdin was a TTY), not
    // evidence of human review: the sanctioned route "human confirms in chat → agent runs
    // approve" reads false; a PTY agent typing `y` reads true (ADR-040). Retained past the
    // event cap so the team's timeline keeps every gate.
    interactive: !!process.stdin.isTTY,
    agent: detectAgent(),
  });
  writeLastSession(config, dir, `approve ${key}`);
  saveConfig(dir, config);

  const bar = '─'.repeat(60);

  // D1: say what the baseline did. Held → the files are named and the route is reconcile;
  // uncommitted declared files → they will read as drift at the next reconcile unless
  // committed (the baseline is the committed HEAD).
  const listFiles = (files, cap = 12) => {
    const shown = files.slice(0, cap).map(f => `     • ${f}`).join('\n');
    return files.length > cap ? `${shown}\n     … and ${files.length - cap} more` : shown;
  };
  // FEATURE-BASELINE-1218: no command moves a feature's OWN held baseline, so it is not announced;
  // files in the root's frame are the ROOT notice's. The exception: code kept INSIDE the feature
  // folder of a contained layout (`aitri/…`), which the root treats as Aitri's own and never
  // reports. Those are named here, with the one thing that can be done about them.
  const holdBlock = (hold, label, recCmd) => {
    if (!hold) return;
    console.log(`\n${bar}`);
    if (hold.unreachable) {
      console.log(`⚠  ${label} reconcile baseline NOT advanced — the recorded baseline no longer resolves.`);
      console.log(`   Aitri will not re-baseline over history it cannot read. Review the changes made since the`);
      console.log(`   lost baseline by hand, then re-baseline deliberately (NOTE: --init has no verify/bug/TTY gate):`);
      console.log(`     ${recCmd} --init`);
      return;
    }
    const n = hold.undeclared.length;
    console.log(`⚠  ${label} reconcile baseline NOT advanced — ${n} committed file${n === 1 ? '' : 's'} since the baseline ${n === 1 ? 'is' : 'are'} not declared in 04_BUILD_REPORT.json:`);
    console.log(listFiles(hold.undeclared));
    console.log(`   Approving build seals the files a build report declares, not every commit since the last baseline.`);
    console.log(`   The next action below is unchanged (verify first). After the seal, classify them:  ${recCmd}`);
    console.log(`   Then either \`${recCmd} --resolve\` (refactor / registered bug-fix / declared in a build report) or route them through the pipeline.`);
  };
  if (featureRoot && baselineHold?.undeclared) {
    const inside = featureOnlyFiles(baselineHold.undeclared, dir, featureRoot);
    if (inside.length) {
      console.log(`\nℹ  ${inside.length} committed file(s) inside this feature's folder are not declared in 04_BUILD_REPORT.json, and the root's reconcile does not look there:`);
      console.log(listFiles(inside, 5));
      console.log(`   If this build made them, add them to files_created / files_modified.`);
    }
  }
  if (!featureRoot) holdBlock(baselineHold, 'Phase 4 approved, but the', 'aitri reconcile');
  holdBlock(rootBaselineHold, 'Feature Phase 4 approved, but the ROOT', 'aitri reconcile');
  if (uncommittedDeclared.length) {
    const n = uncommittedDeclared.length;
    console.log(`\n⚠  ${n} declared build file${n === 1 ? ' is' : 's are'} uncommitted:`);
    console.log(listFiles(uncommittedDeclared));
    console.log(`   The baseline is the committed HEAD — committed later, ${n === 1 ? 'it' : 'they'} will read as off-pipeline drift at the next reconcile.`);
    console.log(`   Commit the build before approving (or commit now and run \`aitri reconcile --resolve\` once).`);
  }

  // D1 (UPLAN-0703): at this point a non-TTY execution is the agent-mode-no-gate path —
  // the drift-non-TTY and humanApprovalGate-non-TTY paths both exited above. In that path
  // the approval is RECORDED but the human review is still pending, so the next-action block
  // must NOT print "PIPELINE INSTRUCTION — your only next action is" — AGENTS.md trains agents
  // to obey that literally, which is the concrete mechanism behind autonomous approve 1→5
  // chains. Name the next command (the agent needs it to relay accurately) but frame it as
  // post-confirmation. A TTY (human-confirmed) approval keeps the direct instruction.
  const agentCheckpoint = !process.stdin.isTTY;
  // 3.1 (UX-PRO-0707): in agent mode (no TTY, gate off) the approval is RECORDED but no human
  // validated it. Qualify the headline so "APPROVED" never reads as human-confirmed — the ⏸
  // CHECKPOINT below already says review is pending; the headline must not contradict it.
  // (The hard stop stays opt-in via humanApprovalGate — default-off keeps agent/CI/sandbox
  // approval working, which is a supported flow, not a defect.)
  const approvedSuffix = agentCheckpoint ? ' (recorded by agent — human confirmation pending)' : '';
  const emitNextAction = (command, contextLines = []) => {
    console.log(`\n${bar}`);
    if (agentCheckpoint) {
      console.log(`⏸  PIPELINE CHECKPOINT — Phase ${key} approval recorded, human review pending\n`);
      console.log(`Present the Phase ${key} summary and the artifact above to the user.`);
      console.log(`After they confirm, the next action is:\n`);
      console.log(`  ${command}\n`);
      for (const l of contextLines) console.log(l);
      console.log(`\nRelay the checkpoint first — do NOT run the next action before the user confirms this phase.`);
    } else {
      console.log(`PIPELINE INSTRUCTION — your only next action is:\n`);
      console.log(`  ${command}\n`);
      for (const l of contextLines) console.log(l);
    }
    console.log(bar);
  };

  const printNextAction = () => {
  if (archivedIdea) {
    const seedName = featureRoot ? 'FEATURE_IDEA.md' : 'IDEA.md';
    console.log(
      `📝 ${seedName} absorbed into 01_REQUIREMENTS.json#original_brief and moved to archive/ (historical record — not current intent).\n` +
      `   Re-runs of Phase 1 refine the current FRs — the seed is no longer read.\n` +
      `   To start over: delete 01_REQUIREMENTS.json (original_brief and archive/ both preserve the seed).\n`
    );
  }

  if (cascaded.length) {
    console.log(`\n⚠️  Cascade invalidation — downstream phases reset:`);
    for (const p of cascaded) {
      const pDef = PHASE_DEFS[p];
      const pKey = pDef ? (pDef.alias || p) : p;
      console.log(`    ✗ ${String(pKey).padEnd(16)} (needs re-run)`);
    }
  }

  if (OPTIONAL_PHASES.includes(phase)) {
    console.log(`✅ Phase ${key} (${p.name}) APPROVED${approvedSuffix}`);
    const approved = new Set(config.approvedPhases || []);
    if (phase === 'ux' && approved.has(1)) {
      emitNextAction(`aitri ${sv}run-phase${sa} architecture`, [
        `Do NOT choose a route, skip phases, or implement anything yet.`,
        `Architecture (System Architecture — Software Architect) must run next.`,
        `The UX spec is now available in the architect's context.`,
      ]);
    } else if (phase === 'review') {
      if (approved.has(5)) {
        // D10 (rc.26): a review approved AFTER deploy must not send the agent back into Phase 5.
        emitNextAction(`aitri ${sv}status${sa}`, [
          `Code review approved. Deploy (Phase 5) is already approved — the pipeline is complete; status shows what, if anything, remains.`,
        ]);
      } else if (config.verifyPassed) {
        emitNextAction(`aitri ${sv}run-phase${sa} deploy`, [
          `Code review complete. Verification passed and code review approved — proceed to Deploy (DevOps).`,
        ]);
      } else if (approved.has(4)) {
        emitNextAction(`aitri ${sv}verify-run${sa}`, [
          `Code review complete. Build approved — run the test suite next, then aitri ${sv}verify-complete${sa} to unlock Deploy.`,
        ]);
      } else {
        emitNextAction(`aitri ${sv}run-phase${sa} build`, [
          `Code review complete. Complete and approve Build (Implementation) before proceeding.`,
        ]);
      }
    } else {
      console.log(`\n→ Continue with optional phases or run: aitri ${sv}run-phase${sa} requirements`);
    }
  } else if (phase === 4) {
    console.log(`✅ Phase build (${p.name}) APPROVED${approvedSuffix}\n`);
    emitNextAction(`aitri ${sv}verify-run${sa}`, [
      `Do NOT write code, choose a route, or skip ahead.`,
      `Build approved ≠ verified: the report's test results are agent-attested.`,
      `aitri ${sv}verify-run${sa} re-executes the suite independently — then aitri ${sv}verify-complete${sa}`,
      `is the gate that unlocks Deploy.`,
    ]);
  } else if (phase < 5) {
    const next = PHASE_DEFS[phase + 1];
    const nextKey = next.alias || (phase + 1);
    console.log(`✅ Phase ${key} (${p.name}) APPROVED${approvedSuffix}\n`);

    // Phase 1: if UX/visual/audio FRs exist and UX phase not yet approved, require UX before Phase 2
    if (phase === 1) {
      let uxRequired = false;
      try {
        const reqs = JSON.parse(readArtifactFile(artifactPath(dir, config, '01_REQUIREMENTS.json')));
        const approved = new Set(config.approvedPhases || []);
        // D4 (UPLAN-0703): the FR-type detection is shared with snapshot.js's ladder
        // (hasUxRequiringFr) so the two can no longer disagree on what forces UX.
        uxRequired = hasUxRequiringFr(reqs) && !approved.has('ux');
      } catch {
        process.stderr.write(
          `[aitri] Warning: Could not read 01_REQUIREMENTS.json to check for UX/visual FRs.\n` +
          `  If your project has UX or visual requirements, run: aitri ${sv}run-phase${sa} ux\n`
        );
      }

      if (uxRequired) {
        emitNextAction(`aitri ${sv}run-phase${sa} ux`, [
          `Do NOT skip to Architecture.`,
          `UX/visual/audio FRs detected — UX phase (UX/UI Designer) must run before Architecture.`,
          `The architect needs the UX spec to design the system correctly.`,
          `After aitri ${sv}approve${sa} ux → the pipeline will continue to Architecture.`,
        ]);
        return;
      }
    }

    emitNextAction(`aitri ${sv}run-phase${sa} ${nextKey}`, [
      `Do NOT choose a route, skip phases, or implement anything yet.`,
      `${next.name} (${next.persona}) must run next.`,
      `The pipeline decides the route. You execute it.`,
    ]);
  } else {
    // Phase 5 (deploy) approved. The celebration must reflect ACTUAL state, not just
    // that this approve step ran (§3.1): only declare the pipeline complete when every
    // core phase is genuinely approved. The ordering gate above makes the out-of-order
    // case rare, but the message is derived from state regardless.
    const approvedNow = new Set((config.approvedPhases || []).map(String));
    const missingCore = [1, 2, 3, 4, 5].filter(n => !approvedNow.has(String(n)));
    // RELEASE-VERSION-0722: the version being sealed must be SEEN at the human
    // checkpoint — an "assumed" source means the team never confirmed it.
    if (sealedRelease) {
      // Version rendered AS-IS: the team's scheme may be dates/tags ("2026.07",
      // "build-451") — prefixing "v" would misrender them (rc.9 skeptic finding).
      const src = sealedRelease.version_source;
      if (src === 'assumed') {
        console.log(`⚠️  Sealing release ${sealedRelease.version} with version_source "assumed" — the team never confirmed this version. Confirm it and update 05_TRACEABILITY.json (version_source: "manifest" or "team") if that is wrong.`);
      } else {
        console.log(`🏷️  Release sealed: ${sealedRelease.version}${src ? ` (source: ${src})` : ''}`);
      }
    }
    // B1 (rc.32): the transport of every approval on record, said once at the final gate.
    // A fact, not a verdict — non-interactive is the sanctioned chat-confirmed agent route,
    // and a PTY agent reads interactive (ADR-040); nothing here is "pending".
    {
      const t = approvalTransportSummary(config.events);
      const agents = Object.entries(t.agents).map(([a, n]) => `${a} ×${n}`).join(', ');
      const parts = [`${t.interactive} interactive`, `${t.nonInteractive} non-interactive${agents ? ` (agent: ${agents})` : ''}`];
      if (t.unrecorded) parts.push(`${t.unrecorded} before transport was recorded`);
      console.log(`ℹ  Approvals on record: ${parts.join(' · ')} — how each approve was run (transport), not evidence of review.`);
    }
    if (missingCore.length === 0) {
      console.log(`🎉 All 5 phases complete and approved!${approvedSuffix}`);
      console.log(`Run: aitri validate`);
    } else {
      console.log(`✅ Phase deploy approved — but the pipeline is NOT complete.`);
      console.log(`   Phase(s) not yet approved: ${missingCore.join(', ')}. Run: aitri ${sv}status${sa}`);
    }
  }  };
  printNextAction();
  // APPROVE-READ-1218: the last line answers "did it go through?". In agent mode the headline
  // already carries the recorded / confirmation-pending state, so this is for the terminal only.
  if (!agentCheckpoint) {
    const done = [1, 2, 3, 4, 5].filter(n => config.approvedPhases.some(x => String(x) === String(n))).length;
    console.log(`\n✅ DONE — your approval of ${key}${scopeName ? ` (${scopeName})` : ''} is saved. ${done}/5 core phases approved.`);
  }
}
