/**
 * Module: Command — run-phase
 * Purpose: Print phase briefing to stdout. Agent reads and acts on it.
 */

import fs from 'fs';
import path from 'path';
import { PHASE_DEFS, OPTIONAL_PHASES, PHASE_ALIASES } from '../phases/index.js';
import { loadConfig, saveConfig, readArtifact, appendEvent, setDriftPhase, clearDriftPhase, hasDrift, cascadeInvalidate, cascadeDownstreamOf, productSubdir, ideaContextDir, ideaContextSubdir, computeFrContentHashes, clearReapprovalPending, markReapprovalPending } from '../state.js';
import { deployVerifyGate, frDeltaSince } from '../requirements.js';
import { readStdinSync } from '../read-stdin.js';
import { runDiscoveryInterview, buildDiscoveryInterviewBriefing } from './wizard.js';
import { scopeTokens } from '../scope.js';
import { listAssets } from '../context-assets.js';
import { extractSections } from '../phases/context.js';

// Intake content-injection policy (ADR-066). The intake used to hand every context asset to the
// agent as a bare PATH and bet it would open each on request. The Ledger pilot falsified that bet:
// the agent read the .md spec but SILENTLY skipped the mockups and the .html prototype, so their
// decisions never reached the FRs. Aitri cannot force a read (no vision, zero-dep), but it CAN
// remove the ability to skip what it can read — so at the grounding/design phases it injects the
// FULL content of readable text under a size cap (a skip is then impossible, the material is in the
// prompt), and everything it cannot inline (images, oversized text) is surfaced as a LOUD "OPEN
// each" pointer instead of a silent path. .svg is deliberately absent — it is a visual, kept a
// pointer. The cap keeps one briefing bounded: the Ledger spec (~25KB) injects; its 275KB prototype
// falls back to a pointer.
const INJECTABLE_TEXT_RE = /\.(md|markdown|txt|text|json|jsonc|csv|tsv|ya?ml|html?|xml|css|scss|less|js|jsx|ts|tsx|mjs|cjs|py|go|rs|java|rb|php|sh|bash|sql|toml|ini|cfg|conf)$/i;
// Secret-ish basenames are never inlined even with a whitelisted extension — inlining would put
// their content into the briefing (and thus transcripts / a hosted model). They fall to a path
// pointer (their pre-ADR-066 treatment), listed but not inlined.
const SECRET_BASENAME_RE = /(secret|credential|service[-_]?account|api[-_]?key|passwd|id_rsa|\.(pem|key|p12|pfx)$)/i;
const MAX_INJECT_BYTES = 32000;         // per-file cap: larger text falls back to a loud pointer
const MAX_TOTAL_INJECT_BYTES = 96000;   // per-briefing cap: bounds a many-file folder (~24k tokens)

/**
 * Read best-practices file: scope-local override first, then the OWNING project's
 * override, then the global template default.
 *
 * The featureRoot rung (BP-SYSTEM-0722, adversarial find): feature dispatch passes the
 * FEATURE dir as `dir`, so without it a feature-phase briefing silently skipped the
 * project's own `best-practices/` and fell to the global default — the README promise
 * ("place a best-practices/ folder at your project root … it replaces the global
 * default") was false for every feature phase, exactly where ADR-080 made standards
 * inheritance the point. Exported for the precedence tests.
 */
export function readBestPractices(dir, featureRoot, rootDir, filename) {
  const candidates = [
    path.join(dir, 'best-practices', filename),
    ...(featureRoot ? [path.join(featureRoot, 'best-practices', filename)] : []),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
  }
  const globalPath = path.join(rootDir, 'templates', 'best-practices', filename);
  if (fs.existsSync(globalPath)) return fs.readFileSync(globalPath, 'utf8');
  return '';
}

const BEST_PRACTICES_FILE = {
  2: 'architecture.md',
  3: 'testing.md',
  4: 'development.md',
  ux: 'ux.md',
};

export function cmdRunPhase({ dir, args, flagValue, err, rootDir, featureRoot, scopeName, _readLine }) {
  const { verb: sv, arg: sa } = scopeTokens(featureRoot, scopeName);
  const raw      = args[0];
  const phase    = OPTIONAL_PHASES.includes(raw) ? raw : PHASE_ALIASES[raw] !== undefined ? PHASE_ALIASES[raw] : parseInt(raw);
  const feedback = flagValue('--feedback');
  const guided   = args.includes('--guided');
  const p        = PHASE_DEFS[phase];

  // Bare `run-phase` must read as usage, not leak the JS literal (`Unknown phase "undefined"`).
  if (!p) err(
    `${raw === undefined ? `Usage: aitri ${sv}run-phase${sa} <phase>` : `Unknown phase "${raw}"`}. Name or number both work:\n` +
    `  requirements(1)  architecture(2)  tests(3)  build(4)  deploy(5)  ·  ux · discovery · review\n` +
    `  e.g. aitri run-phase 2   or   aitri run-phase architecture [--feedback "text"]`
  );

  // Guard: run-phase in a directory that is not an Aitri project must refuse BEFORE any
  // saveConfig — otherwise the write below (line ~211) lands a phantom `.aitri`/`.aitri.local`
  // in a dir the operator never initialized, and the next bare `aitri` then misdiagnoses the
  // corruption it just created. In feature scope `dir` is the feature root, which has its own
  // `.aitri`; the only way it is missing there is a feature dir left half-created by a crash
  // between `feature init`'s FEATURE_IDEA.md write and its `.aitri` write — so give feature-scoped
  // guidance rather than the project-level "Not an Aitri project" (which would send the operator
  // to `aitri init` instead of `aitri feature init`).
  if (!fs.existsSync(path.join(dir, '.aitri'))) {
    if (featureRoot) {
      err(`Feature "${scopeName}" is not fully initialized here (no .aitri). Re-run: aitri feature init ${scopeName}`);
    }
    throw new Error('Not an Aitri project');
  }

  const config = loadConfig(dir);
  const artifactsDir  = config.artifactsDir || '';
  const artifactsBase = artifactsDir ? path.join(dir, artifactsDir) : dir;

  if (phase === 'review') {
    if (!(config.approvedPhases || []).includes(4)) {
      err(`Code review requires Phase 4 to be approved first.\nRun: aitri approve 4`);
    }
  }

  if (phase === 5) {
    // One predicate with complete 5 / approve 5 (rc.30, WORKPLAN-1215 A2): the deploy phase
    // attests compliance from test results, so no path may reach it unverified.
    const gate = deployVerifyGate(config, { verb: sv, arg: sa });
    if (gate) err(gate);
  }

  if (phase === 1) {
    // Word-count warning only applies on first run — re-runs use 01_REQUIREMENTS.json
    // as input, IDEA.md is irrelevant by design once that exists.
    const hasCurrentReqs = !!readArtifact(dir, '01_REQUIREMENTS.json', artifactsDir);
    if (!hasCurrentReqs) {
      // Seed per scope (rc.80): features read FEATURE_IDEA.md directly — no copy.
      const idea = featureRoot
        ? readArtifact(dir, 'FEATURE_IDEA.md')
        : readArtifact(dir, 'IDEA.md', productSubdir(config));
      // Only warn about a SHORT seed when the file actually exists. When it is absent,
      // buildBriefing throws the actionable "Missing required file" below — a contradictory
      // "IDEA.md is short (0 words)" warning ahead of it just misdirects.
      const wordCount = (idea || '').trim().split(/\s+/).filter(Boolean).length;
      const hasDiscovery = !!readArtifact(dir, '00_DISCOVERY.md', artifactsDir);
      if (idea != null && wordCount < 100 && !hasDiscovery) {
        process.stderr.write(
          `[aitri] Warning: ${featureRoot ? 'FEATURE_IDEA.md' : 'IDEA.md'} is short (${wordCount} words).\n` +
          `  A richer idea produces better requirements.\n` +
          `  Optional: run aitri run-phase discovery first to define the problem clearly.\n\n`
        );
      }
    }
  }

  // PHASE_DEFS name the seed input 'IDEA.md'; resolve it per scope (rc.80):
  // root unit → IDEA.md at the unit root, feature → FEATURE_IDEA.md (no copy).
  // The inputs MAP keeps the 'IDEA.md' key so phase templates stay scope-blind.
  const readSeedAware = (filename) => {
    if (filename !== 'IDEA.md') return readArtifact(dir, filename, artifactsDir);
    return featureRoot
      ? readArtifact(dir, 'FEATURE_IDEA.md')
      : readArtifact(dir, 'IDEA.md', productSubdir(config));
  };
  const inputs = {};
  for (const filename of p.inputs) {
    const raw = readSeedAware(filename);
    const producer = Object.entries(PHASE_DEFS).find(([, x]) => x.artifact === filename);
    if (!raw) {
      const hint = producer ? `\nRun: aitri run-phase ${producer[0]}` : '';
      const shown = filename === 'IDEA.md' && featureRoot ? 'FEATURE_IDEA.md' : filename;
      err(`Missing required file: ${shown}${hint}`);
    }
    inputs[filename] = producer?.[1]?.extractContext ? producer[1].extractContext(raw) : raw;
  }
  for (const filename of (p.optionalInputs || [])) {
    const raw = readSeedAware(filename);
    if (raw) inputs[filename] = raw;
  }

  // Feature context injection: phase 1 in a feature sub-pipeline gets parent
  // project's existing FRs so the agent adds only new requirements, not duplicates.
  if (featureRoot && phase === 1) {
    const parentConfig  = loadConfig(featureRoot);
    const parentArtDir  = parentConfig.artifactsDir || '';
    const parentReqs    = readArtifact(featureRoot, '01_REQUIREMENTS.json', parentArtDir);
    if (parentReqs) inputs['PARENT_REQUIREMENTS.json'] = parentReqs;
  }

  // GOVERNANCE-0717 G1: feature SPEC phases inherit the parent product's standards, so
  // an increment builds within the product's design system and architecture instead of
  // re-inventing them (field case: a standardized component rebuilt differently by every
  // feature). Injection, not a pointer — the bare-path bet is the one ADR-066 documents
  // as field-falsified. Honest ceiling stays ADR-066's: injection ≠ compliance.
  if (featureRoot && (phase === 'ux' || phase === 2)) {
    const parentConfig = loadConfig(featureRoot);
    const parentArtDir = parentConfig.artifactsDir || '';
    // Per-block cap, same philosophy as the context-asset caps above: over the cap the
    // block demotes to a loud OPEN-this pointer — never a silent mid-table truncation.
    const MAX_STANDARDS_BLOCK_BYTES = 24000;
    const cappedOrPointer = (text, absPath, what) =>
      Buffer.byteLength(text, 'utf8') <= MAX_STANDARDS_BLOCK_BYTES
        ? text
        : `(Too large to inline. OPEN ${absPath} and read the ${what} — it is authoritative; do NOT skip it.)`;
    const staleNote = (phaseKey, label) =>
      (parentConfig.driftPhases || []).map(String).includes(String(phaseKey))
        ? `> ⚠ The root ${label} has DRIFTED since its approval — these standards may be ahead of or behind the approved state. Confirm against the root artifact before relying on a contested value.\n\n`
        : '';
    // Adopted-case fallback source (G2): the adoption audit's Conventions Observed
    // section. Serves BOTH spec phases — it captures UI standards AND code standards
    // (module structure, naming, patterns), and the field case is structural
    // re-invention. The scan template specs the section at #### level, but the
    // generating agent may emit another depth — accept 4/2/3 (first match wins).
    const auditConventions = () => {
      const auditPath = path.join(ideaContextDir(featureRoot, parentConfig), 'ADOPTION_AUDIT.md');
      let audit = '';
      try { audit = fs.readFileSync(auditPath, 'utf8').replace(/^\uFEFF/, ''); } catch { /* no audit */ }
      const conventions = audit
        ? (extractSections(audit, ['Conventions Observed'], 4) ||
           extractSections(audit, ['Conventions Observed'], 2) ||
           extractSections(audit, ['Conventions Observed'], 3))
        : '';
      return conventions ? cappedOrPointer(conventions, auditPath, 'Conventions Observed section') : '';
    };
    let injectedStandards = false;
    if (phase === 'ux') {
      const parentUx = readArtifact(featureRoot, '01_UX_SPEC.md', parentArtDir);
      // A root spec that exists but lacks the pinned headers (hand-authored/legacy — it
      // never passed `complete ux`) extracts to '' and must FALL THROUGH to the audit
      // fallback, not silently kill both paths (adversarial finding).
      const sections = parentUx ? extractSections(parentUx, ['Design Tokens', 'Component Inventory']) : '';
      if (sections) {
        const uxPath = path.join(featureRoot, parentArtDir, '01_UX_SPEC.md');
        // Stale prefix included BEFORE the cap so the final block never exceeds it.
        inputs['PARENT_UX_STANDARDS.md'] = cappedOrPointer(staleNote('ux', 'UX spec') + sections, uxPath, 'Design Tokens and Component Inventory sections');
        injectedStandards = true;
      } else {
        const conventions = auditConventions();
        if (conventions) { inputs['PARENT_CONVENTIONS.md'] = conventions; injectedStandards = true; }
      }
    }
    if (phase === 2) {
      const parentDesign = readArtifact(featureRoot, '02_SYSTEM_DESIGN.md', parentArtDir);
      // Section-anchored, NOT head(): the first N lines are the root's Executive Summary —
      // a summary of its decisions, not its standards (kill-review finding).
      const sections = parentDesign ? extractSections(parentDesign, ['System Architecture', 'Implementation Approach']) : '';
      if (sections) {
        const designPath = path.join(featureRoot, parentArtDir, '02_SYSTEM_DESIGN.md');
        inputs['PARENT_ARCHITECTURE.md'] = cappedOrPointer(staleNote(2, 'system design') + sections, designPath, 'System Architecture and Implementation Approach sections');
        injectedStandards = true;
      } else {
        // Adopted case: no root system design — the audit's conventions carry the code
        // standards (structure, naming, patterns) this phase must conform to.
        const conventions = auditConventions();
        if (conventions) { inputs['PARENT_CONVENTIONS.md'] = conventions; injectedStandards = true; }
      }
    }
    if (!injectedStandards) {
      process.stderr.write(
        `[aitri] Note: no parent standards found to inject (no root 01_UX_SPEC.md/02_SYSTEM_DESIGN.md ` +
        `sections, no adoption-audit Conventions Observed). This feature's ${phase === 'ux' ? 'design' : 'architecture'} ` +
        `will not see a product standard — if the product has established conventions, capture them at root scope.\n`
      );
    }
  }

  let failingTests;
  if (phase === 4) {
    const resultsRaw = readArtifact(dir, '04_TEST_RESULTS.json', artifactsDir);
    if (resultsRaw) {
      try {
        const results = JSON.parse(resultsRaw);
        const failing = results.results?.filter(r => r.status === 'fail') || [];
        if (failing.length) failingTests = failing;
      } catch { /* malformed results — ignore, briefing proceeds without debug mode */ }
    }
  }

  const wasApproved  = (config.approvedPhases  || []).includes(phase);
  const wasCompleted = (config.completedPhases || []).includes(phase);
  // Idempotent re-read (finance-dashboard canary 2026-06-05): if the phase is
  // already completed/approved AND its artifact is unchanged on disk, re-printing
  // the briefing is a READ — it must NOT clear completion/approval state, set a
  // drift flag, or log a `started` event. Re-reading instructions silently undoing
  // progress was the defect; only a genuine re-do (artifact changed → hasDrift) may
  // reset state. hasDrift compares the on-disk artifact to the hash stamped at
  // complete/approve, so an unedited artifact reads as unchanged.
  const idempotentReread = (wasApproved || wasCompleted) &&
    !!p.artifact && !hasDrift(dir, config, phase, p.artifact);

  // Gate: if all core phases are approved and agent tries to re-run a core phase,
  // block in non-interactive mode and require confirmation in terminal. Skipped on
  // an idempotent re-read — nothing is cleared, so there is nothing to guard.
  // GOVERNANCE-0717 G4: the guard covers any phase whose re-open would CASCADE into
  // the approved pipeline — not just the core list. Previously `ux` slipped through
  // (CASCADE_DOWNSTREAM['ux'] = [2,3,4,5,'review']): a non-TTY re-run of a drifted
  // approved ux reset core approvals + verify state with none of the confirmation
  // core phases get. discovery/review have empty cascades and stay unguarded.
  // Scope (adversarial finding): a FIRST-EVER run of an optional phase destroys
  // nothing at run-phase time (the reset block only fires on wasApproved/wasCompleted)
  // — guarding it would refuse a legitimate retrofit ux with a false "would clear its
  // approval" message. Only a RE-run of a tracked optional phase is guarded.
  const CORE_PHASE_NUMS = [1, 2, 3, 4, 5];
  const allCoreApproved = CORE_PHASE_NUMS.every(n => (config.approvedPhases || []).includes(n));
  const cascadesIntoPipeline = CORE_PHASE_NUMS.includes(phase) ||
    (cascadeDownstreamOf(phase).length > 0 && (wasApproved || wasCompleted));
  if (!idempotentReread && allCoreApproved && cascadesIntoPipeline && !featureRoot) {
    if (!process.stdin.isTTY) {
      process.stderr.write(
        `\n❌ Pipeline is complete — all phases are approved.\n` +
        `   Re-running Phase ${phase} would clear its approval. Agents cannot do this automatically.\n\n` +
        `   To add new functionality:\n` +
        `     aitri feature init <name>\n\n` +
        `   To re-run Phase ${phase}, do it manually in your terminal.\n`
      );
      process.exit(1);
    }
    process.stdout.write(
      `\n⚠️  Pipeline is complete — all phases are approved.\n` +
      `   Re-running Phase ${phase} will clear its approval.\n\n` +
      `   If you want to add new functionality, use: aitri feature init <name>\n` +
      `   Re-run Phase ${phase} anyway? (y/N): `
    );
    const ans = readStdinSync(10).trim().toLowerCase();
    if (ans !== 'y' && ans !== 'yes') {
      process.stderr.write(`\n❌ Re-run cancelled.\n`);
      process.exit(0);
    }
  }

  if (idempotentReread) {
    process.stderr.write(
      `[aitri] Phase ${phase} is already ${wasApproved ? 'approved' : 'completed'} and its artifact is unchanged — ` +
      `re-printed the briefing without resetting its state.\n`
    );
  } else {
    config.currentPhase    = phase;
    config.approvedPhases  = (config.approvedPhases  || []).filter(n => n !== phase);
    config.completedPhases = (config.completedPhases || []).filter(n => n !== phase);
    // Re-running an approved phase = drift; fresh first run = no drift
    let cascaded = [];
    // A1 (rc.29): re-deriving supersedes an in-place edit's marker. rc.30 (adversarial pass): a
    // genuine re-derivation of a phase that was approved before is recorded as such — `cause:
    // 'rederive'` with the last approved hash — so `complete` does not read the regenerated
    // artifact as an unexplained change (the cascade deleted `artifactHashes`, and without this
    // the sanctioned run-phase route printed RE-APPROVAL + the whole diff and logged a drift
    // re-approval). `approve` treats it as information. No last-approved hash → nothing to compare.
    clearReapprovalPending(config, phase);
    const lastApprovedForRederive = config.lastApprovedHashes?.[String(phase)];
    if (lastApprovedForRederive) markReapprovalPending(config, phase, { prevHash: lastApprovedForRederive, newHash: null, cause: 'rederive' });
    if (wasApproved) {
      setDriftPhase(config, phase);
      // TPA-1: re-opening an APPROVED phase makes every downstream phase stale —
      // they were built/approved against the version we are now re-deriving.
      // Invalidate them HERE, at re-open. If we don't, the later re-approval sees
      // the phase already out of approvedPhases (we just removed it above), so
      // approve's `wasAlreadyApproved` cascade trigger is false AND complete's
      // `wasApproved` trigger is false too — the cascade falls through the crack
      // and downstream silently stays "approved" over a changed upstream, so the
      // pipeline reports "deployable" over a spec the build/tests no longer cover.
      // (complete.js already documents that run-phase performs this cascade; this
      // is where that assumption is made real.) The idempotent re-read path above
      // never reaches here, so an unchanged re-read still resets nothing.
      cascaded = cascadeInvalidate(config, phase);
    } else {
      clearDriftPhase(config, phase);
    }
    saveConfig(dir, config);
    // Genuine re-do of a previously completed/approved phase (artifact changed, or
    // drift already flagged): warn loudly so the operator knows progress was reset.
    if (wasApproved || wasCompleted)
      process.stderr.write(
        `[aitri] ⚠ Phase ${phase} was ${wasApproved ? 'approved' : 'completed'} and its artifact changed — ` +
        `re-running cleared that state; re-${wasApproved ? 'approve' : 'complete'} after editing.\n`
      );
    if (cascaded.length)
      process.stderr.write(
        `[aitri] ⚠ Downstream phases were built on the old ${p.alias || `phase ${phase}`} — reset: ` +
        `${cascaded.map(c => { const d = PHASE_DEFS[c]; return d ? (d.alias || c) : c; }).join(', ')}.\n` +
        `   Re-derive each after re-approving this phase: ` +
        `aitri ${sv}run-phase${sa} <phase> → complete → approve.\n`
      );
  }

  // --guided: run the discovery interview before the briefing.
  //  - interactive TTY (or a test-injected reader): collect answers live and inject
  //    them as the briefing's primary-source Interview Context.
  //  - agent mode (no TTY): Aitri cannot prompt the user, so print a briefing telling
  //    the agent to conduct the interview itself, then fall through to the discovery
  //    briefing. (Phase 5b: --guided is no longer dead in agent mode — it used to
  //    hard-error here, killing the strongest elicitation primitive in the only real
  //    operating mode.)
  let interviewContext;
  if (guided && phase === 'discovery') {
    if (!process.stdin.isTTY && !_readLine) {
      // Memoryful re-run (DISCOVERY-DIALOGUE-0724): a guided re-run must not re-open
      // what a prior round already settled — the briefing below injects that round.
      if (readArtifact(dir, '00_DISCOVERY.md', artifactsDir)) {
        console.log('NOTE: a prior 00_DISCOVERY.md exists — this round CLOSES its gaps. Do not re-ask what its ## Resolutions already settled; the discovery briefing below includes the prior round.\n');
      }
      console.log(buildDiscoveryInterviewBriefing());
    } else {
      interviewContext = runDiscoveryInterview(_readLine || null);
    }
  }

  // TPA-11: if this phase was reset by a real upstream change (it is cascade-pending),
  // show WHAT changed in the requirements since it was last approved — the FR ids
  // added/removed vs the snapshot taken at its last approval. rc.58 forces the
  // re-derivation; this DIRECTS it, so the agent does not re-derive blind and re-omit
  // the FR that was just added. Mechanical id-set diff, advisory (the fr_coverage gate
  // at verify-complete remains the hard enforcement for MUST FRs).
  if ((config.cascadedPhases || []).map(String).includes(String(phase))) {
    const snap = (config.frSnapshots || {})[String(phase)];
    if (Array.isArray(snap)) {
      const curReqs = readArtifact(dir, '01_REQUIREMENTS.json', artifactsDir);
      if (curReqs) {
        try {
          const reqs = JSON.parse(curReqs);
          // FB-SCOPE-CHANGE-0914 Cause C (rc.23): an FR that kept its id but changed content
          // (text, priority, its stories' acceptance criteria) — invisible to the id-set diff,
          // and exactly the "changed my mind" case. Only when the content snapshot exists
          // (approvals since rc.23); older snapshots keep the id-only hint. Shared reader
          // (rc.30): `approve` names the same delta at an informed re-confirmation.
          const { added, removed, modified } = frDeltaSince(config, phase, reqs, computeFrContentHashes) || { added: [], removed: [], modified: [] };
          if (added.length || removed.length || modified.length) {
            let msg = `\n[aitri] ⚠ Requirements changed since this phase was last approved — re-derive against the delta, do not re-omit it:\n`;
            if (added.length)    msg += `   + added:    ${added.join(', ')}  (must be covered here)\n`;
            if (removed.length)  msg += `   - removed:  ${removed.join(', ')}  (drop any coverage of these)\n`;
            if (modified.length) msg += `   ~ modified: ${modified.join(', ')}  (text, priority or acceptance criteria changed — re-derive its coverage, do not carry it over)\n`;
            process.stderr.write(msg + '\n');
          }
        } catch { /* malformed requirements — skip the delta hint */ }
      }
    }
  }

  const bpFile = BEST_PRACTICES_FILE[phase];
  const bestPractices = bpFile ? readBestPractices(dir, featureRoot, rootDir, bpFile) : '';

  // The context folder is injected ONLY in the spec-DEFINITION phases (discovery →
  // tests), where reference assets are direct input to deciding WHAT to build. The
  // EXECUTION phases (build 4, deploy 5, review) work from the approved artifacts —
  // the source of truth — so raw context is not injected there. It stays on disk and
  // the agent can read it on request (e.g. to check build fidelity against a mockup).
  // This also bounds staleness: assets only surface during spec definition, when they
  // are fresh and relevant — they never leak into late-phase briefings.
  const CONTEXT_PHASES = new Set(['discovery', 1, 'ux', 2, 3]);
  let assetsNote = '';
  if (CONTEXT_PHASES.has(phase)) {
    // Scope-aware folder (mirrors the seed file at each level): root projects use
    // idea_context/ (pairs with IDEA.md; under aitri/product/ in a contained
    // layout), feature sub-pipelines use feature_context/ (features stay flat
    // internally). Display paths are relative to the pipeline dir so the agent
    // can use them literally in BOTH layouts.
    const ctxDir = featureRoot ? path.join(dir, 'feature_context') : ideaContextDir(dir, config);
    const ctxRel = path.relative(dir, ctxDir).replace(/\\/g, '/');
    if (fs.existsSync(ctxDir)) {
      const assets = fs.readdirSync(ctxDir).filter(f => f !== 'README.md' && !f.startsWith('.'));
      if (assets.length) {
        // ADV-0622-08: "approved artifacts are the source of truth" is wrong at Phase 1 /
        // discovery — nothing upstream is approved yet, so this material IS the primary
        // input. Make the framing phase-aware, and call out ADOPTION_AUDIT.md by name (an
        // adoption's existing-code reality the agent must ground its output in, not just IDEA.md).
        const groundingFirst = phase === 'discovery' || phase === 1;
        // injectContent (below) also drives the framing: a phase that INLINES this material must
        // not simultaneously call it "reference only" (the ux case — MINOR-3 fix).
        const injectContent = phase === 'discovery' || phase === 1 || phase === 'ux';
        // C2 secondary fix: "(no upstream artifact is approved yet)" was printed even on a
        // re-run after approvals exist — condition the parenthetical on the actual state.
        const nothingApprovedYet = (config.approvedPhases || []).length === 0;
        const truthLine = groundingFirst
          ? `This is PRIMARY input for this phase — ground your output in it${nothingApprovedYet ? ' (no upstream artifact is approved yet)' : ''}.`
          : injectContent
            ? `The approved upstream requirements remain the SSoT for scope; the provided material below is authoritative for what it specifies (e.g. a client-provided design) — reflect it faithfully, do not re-invent it.`
            : `The approved upstream artifacts are the source of truth — read these only as reference, and ignore anything superseded as the project evolved.`;
        const auditLine = assets.includes('ADOPTION_AUDIT.md')
          ? `\n${ctxRel}/ADOPTION_AUDIT.md is the adoption audit — its findings are the EXISTING code's reality; ground this phase in them, don't contradict them silently.`
          : '';

        // ADR-066: at the grounding/design phases INJECT the content of readable text (so a skip is
        // impossible — see the INJECTABLE_TEXT_RE note above) and surface the rest as a LOUD "OPEN
        // each" pointer. Downstream phases (2, 3) build on approved artifacts, so they keep the
        // lighter path listing they already had. (injectContent computed above with truthLine.)
        const injected = [];
        const pointers = [];
        const demoted = [];                            // readable text starved by the total budget
        let injectedBudget = MAX_TOTAL_INJECT_BYTES;
        // Inject smallest-first so a large file never starves a small one, and the total cap demotes
        // the fewest files (MAJOR-1 fix); any demotion is surfaced below so it is never silent.
        const ordered = assets
          .map(f => { let size = Infinity; try { if (injectContent) size = fs.statSync(path.join(ctxDir, f)).size; } catch { /* unreadable */ } return { f, size }; })
          .sort((a, b) => a.size - b.size);
        for (const { f, size } of ordered) {
          const eligible = injectContent && INJECTABLE_TEXT_RE.test(f) && !SECRET_BASENAME_RE.test(f) && size <= MAX_INJECT_BYTES;
          if (eligible && size > injectedBudget) { demoted.push(f); pointers.push(f); continue; }
          if (eligible) {
            let body = '';
            try { body = fs.readFileSync(path.join(ctxDir, f), 'utf8'); } catch { body = ''; }
            // Extension is not proof of text: a whitelisted-extension file that is actually binary
            // (a NUL byte in its head) would inline as mojibake — sniff and fall to pointer (MAJOR-2).
            if (body.trim() && !/\x00/.test(body.slice(0, 8000))) { injected.push({ f, body }); injectedBudget -= size; continue; }
          }
          pointers.push(f);
        }
        if (demoted.length)
          process.stderr.write(
            `[aitri] Note: ${demoted.length} readable context file(s) exceeded the per-briefing injection ` +
            `budget (${MAX_TOTAL_INJECT_BYTES} bytes) and are surfaced as OPEN-each pointers, not inlined: ${demoted.join(', ')}.\n` +
            `  Open them manually, or trim/split ${ctxRel}/ so the authoritative material fits.\n`
          );

        let block = `\n── Additional context (${ctxRel}/ folder) ──────────────\n` +
          `Supporting reference material is available in ${ctxRel}/. ${truthLine}${auditLine}\n`;
        if (injected.length) {
          block += `\nThe readable material below is included IN FULL — it is authoritative input the ` +
            `client provided. Read it and reflect it faithfully; do NOT re-invent, drop, or water down ` +
            `what it already decides:\n`;
          for (const { f, body } of injected)
            block += `\n──── ${ctxRel}/${f} ────\n${body}\n`;
        }
        if (pointers.length) {
          block += `\n${injected.length ? 'The following are also authoritative but' : 'The following are authoritative but'} ` +
            `Aitri cannot inline them (images, or text too large to include). Do NOT treat them as ` +
            `optional: OPEN each one before writing — structural review does NOT verify you reflected them:\n\n` +
            pointers.map(f => `  ${ctxRel}/${f}`).join('\n') + '\n';
        }
        assetsNote = block;
      }
    }
    // TPA-4: a feature sub-pipeline only scans its own feature_context/. The parent
    // project's idea_context/ holds the original source material (schema, blueprints,
    // mockups) that the DISTILLED parent FRs may not fully capture — so if the parent
    // capture was lossy, the feature has no path back to the source. Surface it as a
    // read-only POINTER (not a copy): no duplication, no staleness, feature_context/
    // stays the curated authoritative set, but the source is one hop away.
    if (featureRoot) {
      const parentConfig  = loadConfig(featureRoot);
      const parentCtxSub  = ideaContextSubdir(parentConfig);
      const parentAssets  = listAssets(featureRoot, parentCtxSub);
      if (parentAssets.length) {
        const parentCtxRel = path.relative(dir, path.join(featureRoot, parentCtxSub)).replace(/\\/g, '/');
        assetsNote += `\n── Parent project source material (idea_context/ — reference only) ──\n` +
          `The parent project's idea_context/ has ${parentAssets.length} asset(s). The approved parent\n` +
          `requirements are the source of truth, but the distilled FRs may not capture every detail.\n` +
          `If this feature touches an area these cover, read them so you don't re-omit that detail:\n\n` +
          parentAssets.map(f => `  ${parentCtxRel}/${f}`).join('\n') + '\n';
      }
    }
    // Loud migration hint (rename): pre-rename projects keep assets in idea/, which is
    // no longer scanned. Tell the operator rather than silently dropping context.
    const legacyIdeaDir = path.join(dir, 'idea');
    if (fs.existsSync(legacyIdeaDir)) {
      const legacy = fs.readdirSync(legacyIdeaDir).filter(f => f !== 'README.md');
      if (legacy.length)
        process.stderr.write(
          `[aitri] Note: ${legacy.length} asset(s) found in idea/ — that folder is no longer scanned ` +
          `(renamed to ${ctxRel}/).\n  Move them so the assets appear in briefings:  mv idea/* ${ctxRel}/\n\n`
        );
    }
  }

  // ADOPT-BUILD-0628: adoption builds are the one EXECUTION-phase exception to the "no raw context"
  // rule above. When building ON an existing codebase the build must be grounded in that code's
  // reality or it modifies the system blind (Phase 4 is otherwise context-excluded — mockups/assets
  // are spec-definition input, not build input). Narrow by design: ONLY the adoption-audit pointer
  // (not the asset folder), ONLY the build phase, ONLY when an ADOPTION_AUDIT.md exists — greenfield
  // has none, so it is unaffected. The audit sits in the unit's idea_context/ (root) or the parent's
  // (a feature sub-pipeline built inside an adopted project).
  if (phase === 4) {
    const auditBase = featureRoot
      ? path.join(featureRoot, ideaContextSubdir(loadConfig(featureRoot)))
      : ideaContextDir(dir, config);
    const auditPath = path.join(auditBase, 'ADOPTION_AUDIT.md');
    if (fs.existsSync(auditPath)) {
      const auditRel = path.relative(dir, auditPath).replace(/\\/g, '/');
      assetsNote = `\n── Existing-code reality (adoption build) ──────────────\n` +
        `You are building ON an existing codebase. Before you write or modify anything:\n` +
        `  1. Read ${auditRel} — the audit of the current code (its real structure, stack, constraints).\n` +
        `  2. Read the actual current source of every file you will touch — do NOT modify or replace code you have not read.\n` +
        `The approved design says WHAT to build; the existing code is what is already there. Ground the build in both.\n`;
    }
  }

  // AUDIT-0630-B: the design-fidelity exception to "no raw context at build". The deliberate exclusion
  // above bet the agent would "read the mockup on request" (see the CONTEXT_PHASES comment) — the Ledger
  // pilot falsified it: a UI built from tokens, ignoring the designated mockups, passed every gate. So when
  // building a UI surface (a UX spec exists), surface the context assets WITH their paths so the build
  // briefing's "open the referenced mockups" instruction (rc.137) is actionable.
  //
  // FORM-AGNOSTIC (F1, 2026-07-02): list EVERY context asset as a POINTER, not just extension-matched
  // visuals. A design/spec reference can arrive in ANY form — .md/.txt/.pdf/.png/.fig/.html/… — and the
  // extension is not how relevance is decided. The prior filter (visualAssets + .html) dropped a readable
  // .md design doc so it reached the builder in NO form (not injected, not pointed at, no notice) — the
  // intake-gap class one hop past where rc.137/AUDIT-0630-B closed it. A pointer stays staleness-safe (no
  // content is injected — that is the anti-staleness reason build excludes RAW context), so listing all
  // forms carries zero staleness cost. Still gated on a UX spec: backend-only builds keep the deliberate
  // "no context at build" default. ADOPTION_AUDIT.md is excluded — it has its own framed block above.
  // Mirrors the narrow ADOPT-BUILD exception above; appended (+=) so an adoption UI build gets both.
  if (phase === 4 && readArtifact(dir, '01_UX_SPEC.md', artifactsDir)) {
    const refSub = featureRoot ? 'feature_context' : ideaContextSubdir(config);
    const refs   = listAssets(dir, refSub).filter(f => f !== 'ADOPTION_AUDIT.md');
    if (refs.length) {
      assetsNote += `\n── Design reference (open these — structural tests do NOT verify fidelity) ──\n` +
        `The approved UX/design spec was built against this reference material. Open each one — a mockup,\n` +
        `prototype, design doc, or spec, in whatever form — and match its fidelity (color, layout, rules,\n` +
        `affordances). Tokens or prose alone are not the design; ignore anything the approved spec superseded:\n\n` +
        refs.map(f => `  ${refSub}/${f}`).join('\n') + '\n';
    }
  }

  // UPLAN-0703 C2: the context-assets block renders INSIDE the briefing via the template's
  // {{CONTEXT_ASSETS}} placeholder — BEFORE the Output/Instructions sections. Printing it
  // after the briefing (the old behavior) put the ADR-066 "authoritative, injected-in-full
  // client material" after the Delivery Summary, the "Run: aitri complete N" line, and the
  // Human Review checklist — an agent that stops at the instruction block never saw the
  // client's spec. The trailing print survives only as a DEFENSIVE fallback for a template
  // that lacks the placeholder (exact-substring check: templates interpolate verbatim).
  const briefing = p.buildBriefing({ dir, inputs, feedback, failingTests, artifactsBase, bestPractices, interviewContext, config, featureRoot, scopeVerb: sv, scopeArg: sa, contextAssets: assetsNote });
  console.log(briefing);
  if (assetsNote && !briefing.includes(assetsNote)) console.log(assetsNote);
  // rc.27 (WORKPLAN-1215 DV): say what the briefing weighs and which inputs weigh it — the
  // five-lab report attributed the token cost to on-disk rule copies; the briefing is the
  // lever, and the operator can only act on what is named. Sizes are AS INJECTED (after the
  // producer projections), one line, stderr.
  {
    const kb = (n) => `${Math.max(1, Math.round(n / 1024))} KB`;
    const parts = Object.entries(inputs || {})
      .filter(([, v]) => typeof v === 'string' && v.length)
      .sort((a, b) => b[1].length - a[1].length)
      .map(([k, v]) => `${k} ${kb(v.length)}`);
    process.stderr.write(`[aitri] briefing: ${kb(Buffer.byteLength(briefing, 'utf8'))}${parts.length ? ` — inputs as injected: ${parts.join(', ')}` : ''}\n`);
  }

  // Event logged after briefing confirmed — not before (avoids phantom starts on buildBriefing errors).
  // Skipped on an idempotent re-read: a `started` event would imply the phase was re-opened.
  if (!idempotentReread) {
    appendEvent(config, 'started', phase);
    saveConfig(dir, config);
  }

  const bar = '─'.repeat(60);
  process.stderr.write(
    `\n${bar}\n` +
    ` aitri ${sv}run-phase${sa} printed the briefing above.\n` +
    ` This command does NOT create files — your agent does.\n\n` +
    ` What happens next:\n` +
    `   1. Your AI agent reads the briefing above\n` +
    `   2. The agent creates and saves: ${p.artifact}\n` +
    `   3. Once the file is saved, run: aitri ${sv}complete${sa} ${phase}\n` +
    `${bar}\n`
  );
}
