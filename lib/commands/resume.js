/**
 * Module: Command — resume
 * Purpose: Print a structured session-handoff briefing to stdout.
 *          Read-only projection of `buildProjectSnapshot()` — no traversal
 *          logic lives here. Adds feature awareness, health summary, and a
 *          priority-ordered next-action list on top of the legacy layout.
 *
 * Modes:
 *   brief (default) — "what do I do next?" focus. Omits reference sections
 *                     that already live in artifacts (architecture dump,
 *                     per-FR lists, per-FR test coverage, technical debt).
 *   --full          — adds the reference sections. Useful on re-entry after
 *                     a long absence when context must be rebuilt.
 *
 * Sections (in order; brief = default, * = full-only):
 *   - Version Update Required (conditional)
 *   - Pipeline State
 *   - Features (conditional — only when feature sub-pipelines exist)
 *   - Last Session
 *   * Architecture & Stack Decisions
 *   * Open Requirements
 *   * Test Coverage (brief shows summary line only, via Pipeline State)
 *   * Technical Debt
 *   - Open Bugs (conditional)
 *   - Rejection History (conditional)
 *   - Re-approved After Drift (conditional)
 *   - Health (conditional — shown when project is not deployable)
 *   - Code Outside Pipeline (conditional)
 *   - Next Action
 */

import { buildProjectSnapshot } from '../snapshot.js';
import { writeFeaturesIndex } from '../features-index.js';
import { loadConfig } from '../state.js';
import { buildSecurityNfrSummary, requirementsAuditState, securityAuditState }  from './audit.js';
import { formatVerifyCounts }   from '../verify-display.js';
import { head }                 from '../phases/context.js';

const CORE_PHASES = [1, 2, 3, 4, 5];

export function cmdResume({ dir, VERSION, args = [] }) {
  const full = Array.isArray(args) && args.includes('--full');
  const snapshot = buildProjectSnapshot(dir, { cliVersion: VERSION });
  // FEATURE-INDEX-0909: session start is the canonical moment the file-tree index refreshes.
  try { writeFeaturesIndex(dir, snapshot, { quiet: true }); } catch { /* derived view — never fail resume over it */ }
  const {
    project, pipelines, requirements, tests, debt, bugs, design,
    health, nextActions, reconcile, backlog,
  } = snapshot;
  const root     = pipelines.find(p => p.scopeType === 'root');
  const features = pipelines.filter(p => p.scopeType === 'feature');
  const date     = new Date().toISOString().slice(0, 10);

  const lines = [];
  const section = (title) => { lines.push(''); lines.push(`## ${title}`); };
  const note    = (text)  => lines.push(text);

  lines.push(`# AITRI SESSION RESUME — ${project.name} (${date})`);

  // ── Version sync (conditional) ──────────────────────────────────────────────
  if (project.versionMismatch || project.versionMissing) {
    section('⚠ Version Update Required — Run This First');
    if (project.versionMismatch) {
      note(`Project was initialized with Aitri v${project.aitriVersion}. Current CLI is v${project.cliVersion}.`);
    } else {
      note(`Project is missing aitriVersion. Current CLI is v${project.cliVersion}.`);
    }
    note(`Phase briefings and validation rules have been updated since this project was created.`);
    note(`Sync before continuing the pipeline:`);
    note(``);
    note(`  aitri adopt --upgrade`);
    note(``);
    note(`What it does: bumps \`aitriVersion\` and infers completed phases from artifacts on disk.`);
    note(`Preserves existing approvals. Does **not** migrate artifact schemas or re-verify.`);
    note(``);
    note(`If this project predates v0.1.80 and Phase 4 is already approved, also run:`);
    note(``);
    note(`  aitri reconcile --init    # baselines post-build code drift`);
    note(``);
    note(`After upgrade + init, run \`aitri resume\` again to see the clean state.`);
  }

  // ── Pipeline State ──────────────────────────────────────────────────────────
  section('Pipeline State');
  for (const n of CORE_PHASES) {
    const ph = root.phases.find(p => p.key === n);
    note(`- Phase ${n}: ${phaseLabel(ph)}`);
  }
  if (root.verify.passed) {
    const s = root.verify.summary || {};
    note(`- Verify: ✅ Passed (${s.passed ?? '?'}/${s.total ?? '?'})${refStateWord(root.verify.refState)}`);
  } else {
    const phase4 = root.phases.find(p => p.key === 4);
    const last   = root.verify.lastRunSummary;
    // VERIFY-ROUTING-0904: a green run awaiting its seal is not "Not run". The fact only —
    // the `Next:` ladder names the step (seal, or re-run when the binding moved).
    if (phase4 && phase4.status === 'approved' && last && last.passed > 0 && last.failed === 0)
      note(`- Verify: ⬜ ${last.passed} passed / 0 failed — not sealed${refStateWord(root.verify.refState)}`);
    else if (phase4 && phase4.status === 'approved') note(`- Verify: ⬜ Not run`);
  }
  const featureVerifyCount = features.filter(f => f.verify.summary).length;
  if (featureVerifyCount > 0 && tests?.totals?.total > 0) {
    const t = tests.totals;
    note(`- Σ All pipelines: Passed (${t.passed}/${t.total})`);
  }

  // F1: surface deployable=false alongside the phase table so the reader doesn't
  // interpret a row of ✅ as "ready to ship" when blocking reasons exist. Details
  // remain in the Health section below — this line is the signal, not the list.
  const _hasProgressForBanner = root.phases.some(p => !p.optional && p.status !== 'not_started');
  if (_hasProgressForBanner && !health.deployable) {
    const n = (health.deployableReasons || []).length;
    const label = n === 1 ? '1 blocker' : `${n} blockers`;
    note(`- **Deployable:** ❌ Not ready — ${label} (see Health below)`);
  } else if (_hasProgressForBanner && health.deployable) {
    note(`- **Deployable:** ✅ Ready`);
  }

  // ── Features (conditional) ──────────────────────────────────────────────────
  if (features.length) {
    section('Features');
    for (const f of features) {
      const approvedCount = f.phases.filter(p => !p.optional && p.status === 'approved').length;
      const driftMark = f.phases.some(p => p.drift) ? ' ⚠️  drift' : '';
      const counts = formatVerifyCounts(f.verify.summary);
      // BUG-STATE-VISIBLE-0909: a passed verify whose verdict is bound to an EARLIER tree
      // (ADR-085 stale/unreachable/dirty) rendered as `verify ✅ … → verify-run X` — read
      // literally, "verified; now verify". Name the state on the line itself.
      // ADR-093: a stale verdict the root run covers must not read `(stale)` next to no
      // rung — that is the same "verified; now verify" contradiction, one level down.
      const bindingWord = f.verify.coverage
        ? ` (covered by root @${String(f.verify.coverage.ref).slice(0, 7)})`
        : refStateWord(f.verify.refState);
      const verifyMark = f.allCoreApproved
        ? (f.verify.passed ? ` verify ✅${counts}${bindingWord}` : ' verify ⬜')
        : '';
      const next = nextActionFor(f, nextActions);
      const nextLine = next ? `  → ${next.command}` : '';
      note(`- **${f.scopeName}** — phases ${approvedCount}/5${verifyMark}${driftMark}${nextLine}`);
    }
  }

  // ── Last Session (conditional) ──────────────────────────────────────────────
  const ls = root.lastSession;
  if (ls) {
    section('Last Session');
    const when  = ls.at ? new Date(ls.at).toLocaleString() : 'unknown';
    const agent = ls.agent && ls.agent !== 'unknown' ? ` (${ls.agent})` : '';
    note(`- **When:** ${when}${agent}`);
    note(`- **Event:** ${ls.event || 'unknown'}`);
    if (ls.files_touched?.length) note(`- **Files touched:** ${ls.files_touched.join(', ')}`);
  }

  // ── Architecture & Stack Decisions (full only) ──────────────────────────────
  // These four sections are reference material already on disk (02_SYSTEM_DESIGN.md,
  // 01_REQUIREMENTS.json, 04_TEST_RESULTS.json, 04_BUILD_REPORT.json).
  // In brief mode we trust the operator to re-read them on demand; F8 showed that
  // dumping them on every resume turned the common "what's next?" view into 220
  // lines of noise.
  if (full) {
    section('Architecture & Stack Decisions');
    if (design.excerpt) note(head(design.excerpt, 80));
    else                note('_Not yet available — complete Phase 2 first._');

    section('Open Requirements');
    const rootFRs  = requirements.openFRs.filter(fr => fr.scope === 'root');
    const rootNFRs = requirements.openNFRs.filter(nfr => nfr.scope === 'root');
    if (rootFRs.length) {
      for (const fr of rootFRs) {
        const meta = [fr.priority, fr.type].filter(Boolean).join(', ');
        const head = meta ? `**${fr.id}** (${meta})` : `**${fr.id}**`;
        note(`- ${head}: ${fr.title ?? '_(no title)_'}`);
        for (const ac of fr.acceptance_criteria) note(`  - AC: ${ac}`);
      }
    } else if (root.phases.find(p => p.key === 1)?.exists) {
      note('_No functional requirements found._');
    } else {
      note('_Not yet available — complete Phase 1 first._');
    }
    if (rootNFRs.length) {
      note('');
      note('**Non-functional:**');
      for (const nfr of rootNFRs) {
        const head = nfr.category ? `**${nfr.id}** (${nfr.category})` : `**${nfr.id}**`;
        note(`- ${head}: ${nfr.requirement ?? '_(no description)_'}`);
      }
    }

    section('Test Coverage');
    const rootTests = tests.byPipeline.root;
    if (rootTests && rootTests.coverage.length) {
      for (const c of rootTests.coverage) {
        const total = c.passing + c.failing + c.skipped;
        note(`- ${c.fr_id}: ${c.status} (${c.passing}/${total} tests passing)`);
      }
      const s = rootTests.summary;
      if (s && s.total !== undefined) {
        note(`\n_Summary: ${s.passed ?? 0}/${s.total} passed, ${s.failed ?? 0} failed_`);
      }
    } else {
      note('_Not yet available — run aitri verify-run first._');
    }

    section('Technical Debt');
    const rootDebt = debt.list.filter(d => d.scope === 'root');
    if (rootDebt.length) {
      for (const d of rootDebt) {
        note(`- **${d.fr_id}**: ${d.substitution} — ${d.reason} _(effort: ${d.effort_to_fix})_`);
      }
    } else if (root.phases.find(p => p.key === 4)?.exists) {
      note('_No technical debt declared._');
    } else {
      note('_Not yet available — complete Phase 4 first._');
    }
  }

  // ── Unresolved Upgrade Findings (A1, alpha.3+) ──────────────────────────────
  // Present in brief mode because this is tier-1 signal: if absent, the
  // operator forgets the items the upgrade flagged. One block per pipeline.
  for (const pl of pipelines) {
    const findings = pl.upgradeFindings || [];
    if (findings.length === 0) continue;
    const label = pl.scopeType === 'root' ? '' : ` (${pl.scopeName})`;
    section(`⚠ Unresolved Upgrade Findings${label}`);
    note(`${findings.length} item(s) the upgrade protocol could not auto-migrate.`);
    note(`Re-author per schema, then re-run \`aitri adopt --upgrade\` to clear.`);
    for (const f of findings) {
      note(`- **${f.target}** — ${f.transform}`);
      if (f.reason) note(`  ${f.reason}`);
    }
  }

  // ── Open Bugs (conditional) ─────────────────────────────────────────────────
  // BUG-STATE-VISIBLE-0909: `fixed` bugs used to be listed under this heading with no
  // per-line status — indistinguishable from `open`. A project with 2 open + 9 fixed read
  // as 11 open, and already-fixed bugs were re-triaged as live defects session after
  // session. Active (open|in_progress) and fixed-awaiting-verification are now separate
  // groups, each line carries its status, and the fixed group names the way out.
  const bugLine = (b) => {
    const fr    = b.fr ? ` (${b.fr})` : '';
    const ph    = b.phase_detected ? `, Phase ${b.phase_detected}` : '';
    const scope = b.scope === 'root' ? '' : ` [${b.scope}]`;
    return `- **${b.id}** [${b.severity}] [${b.status}] ${b.title}${fr}${ph}${scope}`;
  };
  const activeBugs = bugs.list.filter(b => b.status === 'open' || b.status === 'in_progress');
  const fixedBugs  = bugs.list.filter(b => b.status === 'fixed');
  if (activeBugs.length || bugs.parseErrors.length) {
    section('Open Bugs');
    for (const b of activeBugs) note(bugLine(b));
    if (bugs.parseErrors.length > 0) {
      // rc.158: degrade VISIBLY — a corrupt BUGS.json hides its bugs from this section
      // entirely while the gates refuse on it.
      note(`❌ **BUGS.json unreadable** [${bugs.parseErrors.join(', ')}] — its bugs are NOT listed or counted; fix or git-restore the file (the verify/reconcile/validate --ci gates refuse until then).`);
    }
    if (bugs.blocking > 0) {
      note('');
      note(`_${bugs.blocking} critical/high bug(s) will block verify-complete until resolved._`);
    }
  }
  if (fixedBugs.length) {
    section('Fixed Bugs — awaiting verification');
    note(`_Fixed by the developer, not yet verified — still counted as unresolved by status/validate until \`aitri bug verify <id>\` (manual) or the linked TC passes in verify-run (\`aitri bug update <id> --tc TC-NNN\` links it). Not open defects — do not re-triage them._`);
    for (const b of fixedBugs) note(bugLine(b));
  }

  // ── Rejection History (conditional) ─────────────────────────────────────────
  const rejections = root.rejections || {};
  const rejectedPhases = Object.keys(rejections);
  if (rejectedPhases.length) {
    section('Rejection History');
    for (const n of rejectedPhases) {
      const r = rejections[n];
      const d = new Date(r.at).toLocaleDateString();
      note(`- Phase ${n} (${d}): "${r.feedback}"`);
    }
  }

  // ── Drift re-approvals (conditional) ────────────────────────────────────────
  if (root.driftReapprovals.length) {
    section('⚠ Re-approved After Drift — Verify Content');
    note(`The following phases were re-approved after their artifact changed.`);
    note(`A human approved the change interactively, but content correctness is not guaranteed.`);
    for (const e of root.driftReapprovals) {
      const d = new Date(e.at).toLocaleDateString();
      note(`- Phase ${e.phase} — re-approved on ${d}`);
    }
    note(``);
    note(`If you are unsure, run: \`aitri run-phase N\` to regenerate the artifact from scratch.`);
  }

  // ── Health (conditional — only when not deployable AND pipeline has progress) ─
  const hasProgress = root.phases.some(p => !p.optional && p.status !== 'not_started');
  if (hasProgress && !health.deployable) {
    section('Health');
    for (const r of health.deployableReasons) note(`- ⚠ ${r.message}`);
    if (health.staleAudit) note(`- ⚠ Audit stale (${snapshot.audit.stalenessDays} days old)`);
  }

  // ── Reconcile pending (conditional) ─────────────────────────────────────────
  if (root.reconcileState === 'pending') {
    section('⚠ Code Outside Pipeline');
    note(`Off-pipeline changes were detected and the classification briefing was shown.`);
    note(`To close the cycle, run \`aitri reconcile --resolve\` — it advances the baseline for refactor / already-registered changes.`);
    note(`Route any fr-change or new-feature through the pipeline instead.`);
    note(`Plain \`aitri reconcile\` only re-displays the briefing; it does not advance the baseline.`);
  } else if (reconcile && reconcile.uncountedFiles > 0) {
    section('⚠ Code Outside Pipeline');
    note(`${reconcile.uncountedFiles} file(s) changed outside the pipeline since last build approval and have not been classified.`);
    note(`Run \`aitri reconcile\` to classify and route each change, then \`aitri reconcile --resolve\` to close.`);
  }

  // ── Requirements Coverage nudge (ADR-048) — resume-only ─────────────────────
  // Suggest an independent idea→FR completeness audit. Most valuable run in THIS
  // (fresh) session: the agent did not write these requirements, so its review has
  // no self-grading bias. Resume-only on purpose (kept out of the Hub-facing
  // snapshot / status --json). Fires once Phase 1 is approved and either it was
  // never audited or the requirements changed since the last coverage audit.
  const phase1 = root.phases.find(p => p.key === 1);
  if (phase1 && phase1.status === 'approved') {
    const cfg = loadConfig(dir);
    // D5 (UPLAN-0703): freshness is keyed to a CONTENT HASH of the requirements, not the
    // file mtime — mtime resets on git clone (the exact failure ADR-048's timestamp escaped)
    // and AUDIT_REPORT.md is shared by three audit types. requirementsAuditState is the SSoT
    // shared with approve 1 / complete 1, so all three surfaces agree on "fresh".
    const auditState = requirementsAuditState(dir, cfg);
    if (auditState.hasRequirements && !auditState.fresh) {
      section('Requirements Coverage — Independent Check Suggested');
      note(!auditState.audited
        ? `Requirements are approved, but their completeness vs the client's original request has not been audited.`
        : `Requirements changed since the last coverage audit.`);
      note(`This is a fresh session — you can review them WITHOUT the bias of having written them. Run:`);
      note(``);
      note(`  aitri audit requirements`);
      note(``);
      note(`It compares the discovery / original brief / IDEA against the FRs and lists any client need no FR covers. Advisory — it never blocks.`);
    }
  }

  // ── Security Audit nudge (ADR-051) — resume-only ────────────────────────────
  // Suggest the adversarial security audit once there is code to attack (Phase 4
  // approved) on a project that DECLARED security NFRs — those are promises, and
  // nothing in the pipeline verifies the deployed/exposed posture against them.
  // Projects that explicitly decided security does not apply are not nudged: since
  // SEC-THREADING-0722 the phase-1 gate genuinely forces the decision at root scope
  // (an exclusion is recorded as a "Not applicable: …" security NFR, which
  // buildSecurityNfrSummary filters out — SSoT in lib/requirements.js); feature
  // increments are exempt unless they declare a security-typed FR. Resume-only on
  // purpose; Hub reads the securityAuditLastAt signal from `.aitri` and composes
  // its own nudges.
  const phase4 = root.phases.find(p => p.key === 4);
  if (phase4 && phase4.status === 'approved') {
    const cfg = loadConfig(dir);
    if (buildSecurityNfrSummary(dir, cfg)) {
      // D-10 (rc.25): freshness by requirements CONTENT HASH + report presence, not by
      // file mtime — a clone/checkout reset the mtime and re-fired this nudge spuriously.
      const sec = securityAuditState(dir, cfg);
      const neverRun = !sec.audited;
      const changedSince = sec.audited && !sec.fresh;
      if (neverRun || changedSince) {
        section('Security — Adversarial Audit Suggested');
        note(neverRun
          ? `This project declares security NFRs, but its actual exposure (code, repo, deployed surface) has never been audited adversarially.`
          : sec.reportMissing && sec.hashMatches
            ? `The last security audit's report is missing (no AUDIT_REPORT.md in the artifacts dir) — the audit's findings are not on record. Re-run and keep the report.`
            : `Requirements changed since the last security audit (or that audit predates the requirements-hash stamp — one re-run anchors it).`);
        note(`Declared NFRs prove intent, not protection. Run:`);
        note(``);
        note(`  aitri audit security`);
        note(``);
        note(`It reviews the project attacker-first — endpoints, headers, secrets, dependencies, shipped assets — and writes remediation requirements. Advisory — it never blocks.`);
      }
    }
  }

  // ── Narrative context (TPA-5 / A9; reframed BUG-STATE-VISIBLE-0909) ──────────
  // The one thing resume cannot reconstruct from state: the "what/why/next" thread.
  // It is agent-written and unverified, so it renders LAST among the state sections —
  // after bugs, health and audits, directly before Next Action — framed as narrative,
  // never as state. Stale by TIME (a transition post-dates it) and, when the checkpoint
  // stamped the counts it was written against, stale by CONTENT (bugs/backlog moved).
  // A field project carried an unverified hypothesis and dated bug counts in this text
  // for sessions; each next session re-read them as open facts.
  const sc = root.sessionContext;
  if (sc?.text) {
    section('Session Context');
    const scWhen = sc.at ? new Date(sc.at).toLocaleString() : 'unknown';
    note(`_Agent-written narrative, saved ${scWhen}. Not verified by Aitri — where it disagrees with the sections above, the sections above are current._`);
    note(`- ${sc.text}`);
    if (sc.at && ls?.at && ls.at > sc.at) {
      note(`- ⚠ **${ls.event || 'an action'}** happened after this was written — context may be stale; refresh with \`aitri checkpoint --context "..."\` before pausing.`);
    }
    const moved = stateMovedSince(sc.stateAtSave, bugs, backlog);
    if (moved.length) {
      note(`- ⚠ **State moved since this was written:** ${moved.join(' · ')} — its counts and "pending" items are dated; trust the sections above.`);
    }
    note(`- _Open items, hypotheses and pending decisions belong in \`aitri bug add\` / \`aitri backlog add\` (an id and a lifecycle) — this narrative has neither, so anything parked only here is re-read as open forever._`);
  } else if (ls && !root.allCoreApproved) {
    section('Session Context');
    note(`- ⚠ No narrative context saved. State tells the next session *where* you are, not *why* or *what's next* — the one thing it cannot reconstruct.`);
    note(`- Before pausing or handing off, run: \`aitri checkpoint --context "what you're doing, why, what's next"\` (it now persists across pipeline actions).`);
  }

  // ── Next Action ─────────────────────────────────────────────────────────────
  section('Next Action');
  if (!nextActions.length) {
    note('_Nothing pending — project is idle._');
  } else {
    const [first, ...rest] = nextActions;
    note(`1. \`${first.command}\`${first.reason ? `   — ${first.reason}` : ''}`);
    for (let i = 0; i < Math.min(rest.length, 4); i++) {
      const a = rest[i];
      note(`${i + 2}. \`${a.command}\`${a.reason ? `   — ${a.reason}` : ''}`);
    }
  }

  // Footer hint — only in brief mode, so operators know the reference data exists
  // without having to discover the flag from docs alone.
  if (!full) {
    lines.push('');
    lines.push('_Run `aitri resume --full` for architecture, requirements, and test coverage detail._');
  }

  console.log(lines.join('\n'));
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/** ` (stale)` / ` (unreachable)` / ` (dirty)` for a passed verify whose verdict is not bound to HEAD; '' otherwise. Exported for its pin. */
export function refStateWord(refState) {
  return refState && refState !== 'fresh' && refState !== 'unbound' ? ` (${refState})` : '';
}

/**
 * Content-staleness of the narrative: compare the counts stamped at checkpoint time
 * against the live snapshot. Returns human deltas, [] when nothing moved or nothing
 * was stamped (pre-rc.14 narratives). Tolerant of a hand-edited/partial stamp.
 */
function stateMovedSince(stamp, bugs, backlog) {
  if (!stamp || typeof stamp !== 'object') return [];
  const out = [];
  const cmp = (key, label, now) => {
    if (typeof stamp[key] === 'number' && typeof now === 'number' && stamp[key] !== now) out.push(`${label} ${stamp[key]} → ${now}`);
  };
  cmp('activeBugs',  'open bugs',    bugs?.active);
  cmp('fixedBugs',   'fixed bugs',   bugs?.fixed);
  cmp('openBacklog', 'open backlog', backlog?.open);
  return out;
}

function phaseLabel(ph) {
  if (!ph) return '⬜ Not started';
  if (ph.status === 'approved')    return '✅ Approved';
  if (ph.status === 'completed')   return '⏳ Awaiting approval';
  if (ph.status === 'in_progress') return '🔄 In progress';
  return '⬜ Not started';
}

function nextActionFor(pipeline, actions) {
  return actions.find(a => a.scope === pipeline.scope) || null;
}
