/**
 * Module: Command — complete
 * Purpose: Validate artifact + record phase as complete. Gate before approve.
 */

import fs from 'fs';
import { PHASE_DEFS, OPTIONAL_PHASES, PHASE_ALIASES, upstreamProducers } from '../phases/index.js';
import { loadConfig, saveConfig, artifactPath, appendEvent, clearDriftPhase, hashArtifact, writeLastSession, cascadeInvalidate, cascadeDownstreamOf, clearCascadePending, markReapprovalPending, clearReapprovalPending } from '../state.js';
import { readStdinSync } from '../read-stdin.js';
import { runReview, printReview } from './review.js';
import { requirementsAuditState } from './audit.js';
import { scopeTokens } from '../scope.js';
import { seedPath } from '../state.js';
import { deployVerifyGate } from '../requirements.js';

export function cmdComplete({ dir, args, err, featureRoot, scopeName }) {
  const { verb: sv, arg: sa } = scopeTokens(featureRoot, scopeName);
  const raw       = args[0];
  const checkOnly = args.includes('--check');
  const phase     = OPTIONAL_PHASES.includes(raw) ? raw : PHASE_ALIASES[raw] !== undefined ? PHASE_ALIASES[raw] : parseInt(raw);
  const p         = PHASE_DEFS[phase];
  const key       = p?.alias || phase; // human-readable key for output messages

  if (!p) err(`Usage: aitri complete <requirements|architecture|tests|build|deploy|ux|discovery> [--check]`);

  const config   = loadConfig(dir);
  const artPath  = artifactPath(dir, config, p.artifact);

  if (!fs.existsSync(artPath)) {
    const hint = config.artifactsDir ? ` (looking in ${config.artifactsDir}/${p.artifact})` : '';
    err(`Artifact not found: ${p.artifact}${hint}\nSave the file first, then run: aitri ${sv}complete${sa} ${key}`);
  }

  // Ordering gate (§3.1, rc.64 adopter): a phase cannot be completed on top of an
  // upstream phase that was never validated. Without this, a silently-failed
  // `complete requirements` still lets architecture→…→deploy be completed/approved
  // over a Phase 1 with no stored state, and the pipeline reports "5/5 complete".
  // Each required input must come from a phase that is itself completed.
  const completedSet = new Set((config.completedPhases || []).map(String));
  const unmet = upstreamProducers(phase).filter(u => !completedSet.has(String(u.phase)));
  if (unmet.length) {
    err(
      `Cannot complete ${key} — upstream phase(s) not yet completed: ${unmet.map(u => `${u.alias} (${u.artifact})`).join(', ')}.\n` +
      `  A phase must not be built on an unvalidated upstream. Complete them first:\n` +
      `    ${unmet.map(u => `aitri ${sv}complete${sa} ${u.alias}`).join('\n    ')}`
    );
  }

  // rc.30 (WORKPLAN-1215 A2): the deploy artifact attests compliance FROM test results, so it
  // cannot be completed over a tree verify has not certified. Before this the only check sat in
  // `run-phase 5`; after a cascade the results binding reads `no-stamp` and the validator below
  // accepted the stale 04_TEST_RESULTS.json — the in-place amend route sealed phase 5 unverified
  // (Track A2 panel, three seats). Same predicate as run-phase 5 / approve 5. `--check` is a dry
  // validation of the artifact's shape and stays exempt.
  if (phase === 5 && !checkOnly) {
    const gate = deployVerifyGate(config, { verb: sv, arg: sa });
    if (gate) err(gate);
  }

  // Strip a leading BOM (added by some text editors) — otherwise JSON.parse in the
  // phase validators reports a misleading "markdown fences / trailing commas" cause.
  const content = fs.readFileSync(artPath, 'utf8').replace(/^\uFEFF/, '');

  if (p.validate) {
    try {
      p.validate(content, { dir, config, featureRoot });
    } catch (e) {
      if (checkOnly) {
        // Diagnostic on a non-zero exit → stderr (matches the err() path below and the
        // cancel message at :81); stdout stays the machine-readable channel.
        console.error(`❌ Validation failed for ${p.artifact}:\n  ${e.message}`);
        process.exit(1);
      }
      err(`Artifact validation failed for ${p.artifact}:\n  ${e.message}\n\nFix the artifact and run: aitri ${sv}complete${sa} ${key}`);
    }
  }

  // Cross-artifact review gate — phase 1: source-capture audit (advisory, no errors);
  // phase 3: req→TC checks; phase 5: TC→Results checks. Runs in --check too so a
  // dry run reports the same cross-artifact errors the real run would block on.
  if (phase === 1 || phase === 2 || phase === 3 || phase === 5) {
    const scope = phase === 1 ? 'phase1' : phase === 2 ? 'phase2' : phase === 3 ? 'phase3' : 'phase5';
    const review = runReview(dir, config, scope);
    if (review.errors.length) {
      printReview(review);
      err(`Cross-artifact errors found — fix and run: aitri ${sv}complete${sa} ${key}`);
    }
    if (review.warnings.length) {
      printReview({ errors: [], warnings: review.warnings });
      // In --check the dry run records nothing, so there is no acknowledgement to gate;
      // just surface the warnings. The real run keeps the TTY acknowledge prompt.
      if (!checkOnly && process.stdin.isTTY) {
        process.stdout.write(`\nWarnings found — acknowledge to continue? (y/N): `);
        const answer = readStdinSync(10).trim().toLowerCase();
        if (answer !== 'y' && answer !== 'yes') {
          process.stderr.write(`\n❌ Complete cancelled — resolve warnings or re-run to acknowledge.\n`);
          process.exit(1);
        }
      }
    }
  }

  // D2 (rc.26, WORKPLAN-1215): the seed-reference check used to fire only at `approve 1`,
  // three steps after the artifact that cites `IDEA.md` was written (lab 5: two rejects, five
  // commands). Say it here, where the fix costs one edit. Advisory — the gate stays at approve.
  // Only THIS artifact is read (the project-wide classifier also walks every feature's spec and
  // attributed a sibling's citation to this file — adversarial pass), and only while the seed
  // file exists (approve 1 runs the preflight only then).
  if ((phase === 'discovery' || phase === 'ux') && !(config.approvedPhases || []).some(x => String(x) === '1')) {
    try {
      const seedExists = fs.existsSync(seedPath(dir, config, featureRoot));
      const seedPattern = featureRoot ? /\b(?:FEATURE_IDEA|IDEA)\.md\b/g : /\bIDEA\.md\b/g;
      const hits = seedExists ? (content.match(seedPattern) || []).length : 0;
      if (hits) {
        process.stderr.write(
          `\n[aitri] ${p.artifact} cites the seed file by name (${hits} reference${hits === 1 ? '' : 's'}). ` +
          `\`aitri ${sv}approve${sa} 1\` archives the seed into 01_REQUIREMENTS.json#original_brief and will REFUSE while this artifact still names it.\n` +
          `   Reword now (e.g. "the seed brief §X") — one edit here instead of a reject at approve 1.\n`
        );
      }
    } catch { /* advisory only */ }
  }

  if (checkOnly) {
    console.log(`✅ ${p.artifact} — validation + cross-artifact review passed (dry run, state not recorded)`);
    return;
  }

  const newHash        = hashArtifact(content);
  const storedHash     = (config.artifactHashes || {})[String(phase)];
  const wasApproved    = (config.approvedPhases || []).some(x => String(x) === String(phase));
  const contentChanged = !!storedHash && newHash !== storedHash;

  // rc.30 (WORKPLAN-1215 A2 / F7): on a SEALED root (every core phase approved) `run-phase`
  // refuses a non-TTY re-run and asks on a TTY (run-phase.js), because re-opening cascades
  // the whole pipeline. `complete` on an edited approved artifact performs the SAME cascade
  // and had no guard — the one path was gated, the other was a bypass. Same rule, same scope
  // (features stay open on both paths): the human opens the amendment with one confirmation,
  // then the amend route flows (complete → approve-with-diff per phase).
  const CORE_PHASE_NUMS = [1, 2, 3, 4, 5];
  const sealedRoot = !featureRoot && CORE_PHASE_NUMS.every(n => (config.approvedPhases || []).includes(n));
  // Same predicate as run-phase's guard: core phases, plus any phase whose re-open cascades
  // (discovery/review have empty cascades and stay unguarded on both paths — adversarial pass).
  const cascadesIntoPipeline = CORE_PHASE_NUMS.includes(phase) || cascadeDownstreamOf(phase).length > 0;
  if (sealedRoot && cascadesIntoPipeline && wasApproved && contentChanged) {
    const downstream = cascadeDownstreamOf(phase).map(k => PHASE_DEFS[k]?.alias || k).join(', ');
    if (!process.stdin.isTTY) {
      process.stderr.write(
        `\n❌ Pipeline is complete — all phases are approved.\n` +
        `   ${p.artifact} changed since its approval; completing it would withdraw that approval` +
        (downstream ? ` and cascade-invalidate ${downstream}` : '') + `.\n` +
        `   Agents cannot do this automatically.\n\n` +
        `   To add new functionality:\n     aitri feature init <name>\n\n` +
        `   To amend the approved spec in place, a human runs 'aitri complete ${key}' in the terminal\n` +
        `   (then approve shows the diff; downstream phases that come back byte-identical are named).\n`
      );
      process.exit(1);
    }
    process.stdout.write(
      `\n⚠️  Pipeline is complete — all phases are approved.\n` +
      `   ${p.artifact} changed since its approval. Completing it withdraws that approval` +
      (downstream ? ` and cascade-invalidates ${downstream}` : '') + `.\n\n` +
      `   If you want to add new functionality, use: aitri feature init <name>\n` +
      `   Amend in place anyway? (y/N): `
    );
    const ans = readStdinSync(10).trim().toLowerCase();
    if (ans !== 'y' && ans !== 'yes') {
      process.stderr.write(`\n❌ Complete cancelled.\n`);
      process.exit(0);
    }
  }

  config.currentPhase    = phase;
  config.completedPhases = [...new Set([...(config.completedPhases || []), phase])];

  // Re-opening an APPROVED phase whose content changed. The normal flow
  // (run-phase → complete → approve) is safe because run-phase removes the phase
  // from approvedPhases first. But `complete <phase>` run directly on a phase
  // that is still approved AND whose artifact was edited on disk would otherwise
  // re-stamp the hash (laundering the drift) while leaving downstream phases
  // approved against the old content — bypassing the cascade that `approve`-
  // after-drift and `run-phase` perform. Detect it (stored hash present and
  // differs) and re-open: withdraw approval + cascade-invalidate downstream.
  let cascaded = [];
  // A1 (rc.29): a phase a cascade reset — `lastApprovedHashes` (survives the cascade) is the
  // only memory of what the human approved. Byte-identical → said below; DIFFERENT → the
  // cascade deleted `artifactHashes[p]`, so `contentChanged` is false and, before rc.30, the
  // edited artifact reached `approve` with no diff (Track A2 panel) — leave the marker.
  const wasCascaded  = (config.cascadedPhases || []).map(String).includes(String(phase));
  const lastApproved = config.lastApprovedHashes?.[String(phase)];
  const unchangedSinceApproval = wasCascaded && !!lastApproved && lastApproved === newHash;
  if (wasApproved && contentChanged) {
    config.approvedPhases = (config.approvedPhases || []).filter(x => String(x) !== String(phase));
    cascaded = cascadeInvalidate(config, phase);
    // A1 (rc.29): the hash is re-stamped below, so `approve` will see no drift — leave it the
    // fact it needs to show the human what changed.
    markReapprovalPending(config, phase, { prevHash: storedHash, newHash, cause: 'edit' });
  } else if (!wasApproved && !storedHash && wasCascaded && lastApproved && lastApproved !== newHash && !config.reapprovalPending?.[String(phase)]) {
    // No marker yet: nobody re-derived this phase since the cascade (run-phase leaves
    // `cause: 'rederive'`), so the content on disk changed by hand — say so at approve.
    markReapprovalPending(config, phase, { prevHash: lastApproved, newHash, cause: 'cascade' });
  } else if (!wasApproved && config.reapprovalPending?.[String(phase)]) {
    // A later `complete` of the still-unapproved phase: the marker must describe the CURRENT
    // content (adversarial pass — a revert to the approved version left a stale "edited" marker).
    const m = config.reapprovalPending[String(phase)];
    if (m.prevHash && m.prevHash === newHash) clearReapprovalPending(config, phase);
    else markReapprovalPending(config, phase, { prevHash: m.prevHash ?? null, newHash, cause: m.cause ?? null });
  }

  // (byte-identical note: computed above, said below — whether the upstream change SHOULD have
  // changed it stays the human's judgment, ADR-080; the fact was simply invisible before, lab 3.)
  clearDriftPhase(config, phase);
  clearCascadePending(config, phase);   // C5b: this phase has been re-derived
  // Update artifact hash so hasDrift() returns false after complete — artifact is now in accepted state
  config.artifactHashes = { ...(config.artifactHashes || {}), [String(phase)]: newHash };
  appendEvent(config, 'completed', phase);
  writeLastSession(config, dir, `complete ${key}`);
  saveConfig(dir, config);

  console.log(`✅ Phase ${key} (${p.name}) complete — ${p.artifact}`);
  if (unchangedSinceApproval) {
    console.log(
      `\nℹ ${p.artifact} is byte-identical to the version last approved — the upstream change that reset this phase did not alter it.\n` +
      `  If that is right, \`aitri ${sv}approve${sa} ${key}\` re-confirms it; if the upstream change SHOULD have changed it, re-derive with \`aitri ${sv}run-phase${sa} ${key}\`.`
    );
  }
  if (!wasApproved && config.reapprovalPending?.[String(phase)]?.cause === 'cascade') {
    console.log(`\nℹ ${p.artifact} was reset by an upstream change and DIFFERS from the version last approved — \`aitri ${sv}approve${sa} ${key}\` will show the diff.`);
  }
  if (wasApproved && contentChanged) {
    console.log(`\n⚠ Phase ${key} was approved and its content changed — approval withdrawn; it needs re-approval.`);
    if (cascaded.length)
      console.log(`  Downstream invalidated (re-validate after re-approval): ${cascaded.join(', ')}`);
  }
  console.log(`\nReview the output, then:`);
  console.log(`  Approved → aitri ${sv}approve${sa} ${key}`);
  console.log(`  Changes  → aitri ${sv}reject${sa} ${key} --feedback "what to change"`);

  // 3.3 #9 (UX-PRO-0707): `complete 4` validates the build REPORT's structure, not the tests —
  // it can pass while the declared runner is failing right now. Say so, so a green "complete"
  // is not misread as "tests pass"; verify-run is the real test gate.
  if (phase === 4) {
    let runner = 'the declared test suite';
    try { const tr = JSON.parse(content)?.test_runner; if (typeof tr === 'string' && tr.trim()) runner = `\`${tr.trim()}\``; } catch { /* structure already gated above */ }
    console.log(`\n  Note: ${runner} is NOT run here — this validates the build report, not the tests.`);
    console.log(`        aitri ${sv}verify-run${sa} executes it and gates the deploy on the result.`);
  }

  // FB-UXPREVIEW-SKIPPED-0715 (ADR-073 addendum): UX_PREVIEW.html is advisory, and the
  // field showed agents skip it silently. Warn — never block — when it is absent and the
  // spec records no skip reason (`Preview: not generated — <reason>`, per the UX briefing).
  // A hard gate stays rejected (ADR-073 trade-off: false-fires on no-GUI products).
  if (phase === 'ux') {
    const previewPath = artifactPath(dir, config, 'UX_PREVIEW.html');
    const skipRecorded = /preview:\s*not generated/i.test(content);
    if (!fs.existsSync(previewPath) && !skipRecorded) {
      console.log(`\n⚠ UX_PREVIEW.html was not generated and 01_UX_SPEC.md records no skip reason.`);
      console.log(`  The preview is how the human approves look & feel at the UX gate (a hex token is not a look).`);
      console.log(`  Generate it from the spec's Design Tokens — or, if the product has no graphical surface,`);
      console.log(`  record \`Preview: not generated — <reason>\` in 01_UX_SPEC.md. Not blocking.`);
    }
  }

  // D5 (UPLAN-0703): shift-left the intent-coverage audit. Recommend it as a relay step
  // (NOT "run it now" — the audit's documented value is re-derivation in a FRESH session,
  // independent of whoever wrote the requirements; routing it to the same agent seconds
  // after it authored the coverage_map is self-grading). This is a recommendation, not a
  // single-step PIPELINE INSTRUCTION — complete already prints an approve/reject branch.
  if (phase === 1 && !requirementsAuditState(dir, config).fresh) {
    console.log(`\n  Recommended before approving: have a FRESH session/agent run`);
    console.log(`    aitri ${sv}audit${sa} requirements`);
    console.log(`  It re-derives the client's needs independently and lists any the FRs dropped. Advisory — never blocks.`);
  }
  // REQ-RICHNESS-0624 (feedback-channel reminder): an operator who tweaks the artifact via
  // free chat gets no persona re-injection — the agent drifts from (or loses) the phase
  // role, especially after a context compaction. Aitri can't enforce persona fidelity
  // (passive prompt generator), but it can point at the channel that re-anchors it.
  console.log(`\n  Tip: route changes through aitri ${sv}run-phase${sa} ${key} --feedback "..." (re-runs with the phase persona),`);
  console.log(`       not free chat — ad-hoc chat edits drift from the role the phase is supposed to hold.`);
}
