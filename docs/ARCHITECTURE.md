# Aitri — Architecture Reference

> **Anchor document.** Any architectural proposal must be validated against this doc first — AND this doc must be UPDATED when an architectural change ships (new command, invariant, artifact-chain, or `.aitri`/artifact contract change — the same trigger as an ADR). A stale anchor inverts the relationship: the code ends up defining the doc instead of the doc defining Aitri.
> Last updated: 2026-07-22 (v2.1.0-rc.7).
> This is the stable mental map; the detailed dated record is `DECISIONS.md` (ADRs) + `CHANGELOG.md` (both committed at `docs/`). The per-era evolution record below is the same content, reshaped as a scannable table (was one run-on paragraph through rc.117).

## What Aitri is

Aitri is **the harness that makes agentic software engineering rigorous.** It orchestrates a **gated, spec-driven SDLC** — discovery → requirements → design → tests → build → verify → deploy, each phase human-validated — where **the agent does the work**, with the artifact chain as the single source of truth. It does **not** write the code or guarantee it is good: it makes the agent's engineering **disciplined, traceable, and inspectable instead of vibe-coded**. (A *harness* in the agentic-engineering sense — the scaffolding around the model that keeps the agent on rails and catches it when it strays, while the agent does the engineering.) That discipline is what lets the produced software grow *as a product* — in features, size, and people without rotting (maintainability, change-safety) — **not** under runtime load (performance/throughput is the team's architecture, not Aitri's promise).

Two outcomes are first-class:
- **Documentation across the whole product, not just the code.** The artifact chain IS the documentation — product discovery, requirements (PRD/SRS), UX/design spec, system/architecture design, test plan, build report, traceability. The narrative artifacts (discovery, UX spec, system design, code review) are markdown product/design/QA read directly; the structured artifacts (requirements, test plan, build report, traceability) are JSON — the machine-readable source of truth rendered for humans by Hub (Core stays a passive producer; a standalone `aitri export` to markdown is deferred until a consumer needs the rendered form without Hub). It is the byproduct of the process, not extra work.
- **Verified against intent, with nothing *silently* dropped.** Code is tested against the requirements, every MUST requirement is traced to a passing test (`fr_coverage` / `verify-complete`), and the idea→requirement decomposition is made explicit so a dropped need is caught by comparison rather than lost in silence (`coverage_map` + `audit requirements`). Honest ceiling: the FR→passing-test traceability is **mechanical** (the strong, already-built spine); the idea→requirement top of the chain is **mitigation** — it makes a drop visible/catchable, it does not make it impossible (the audit is agent-performed, not a mechanical guarantee).

It **generates briefings + gates for an AI agent** (it does not write code itself) and orchestrates the project's own tools (test runner, linter, type-checker, security scanner) by exit code — zero external dependencies. **It is for project and development teams in companies of any size and any industry:** it scales down to a solo/small project (the N=1 linear pipeline, no ceremony) and supports multi-role teams (the PM/PO/architect/developer/QA/devops personas) collaborating by **passing the baton through git** — the committed `.aitri` is the shared handoff. Be precise about what that means: the personas are the phase roles a sequence of agents/people step through, and Aitri is **single-agent-sequential**, not a concurrent multi-user system with role assignment/ownership/auth (that remains the team's own git workflow — the concurrency layer is not built). Aitri is a *passive producer*; subproducts (Hub) consume its artifacts autonomously, with no runtime coupling.

> **Target vs evidence:** the above is the *target* (who Aitri is for, and the outcome it promises — design for it, including the team/at-scale case). The *evidence base* (who has validated Aitri end-to-end) is separate and narrow (author canaries + one third-party adopter); design for the target, but do not treat the target's value as confirmed until a real consumer validates it.

### Architectural evolution (rc.45 → present)

Each row is an era, not an exhaustive list — the authoritative dated record stays in `DECISIONS.md` + `CHANGELOG.md`. The rc.117 paragraph→table reshape preserved every ADR and architectural claim; a few call-site symbol enumerations were compressed (full detail lives in the ADRs/CHANGELOG). Rows past rc.117 bring the anchor current.

| Release | What shipped (structural) | ADR / ref |
|:---|:---|:---|
| rc.51 | **State split** — `.aitri` (shared, committed) + `.aitri.local` (per-machine) | ADR-045 |
| (spine) | **Verification spine** — `verify-run`/`verify-complete` gate on MUST-FR coverage + project-declared `quality_gates`, judged by exit code. The verdict is bound to its evidence twice: to the RESULTS file (`verifyResultsHash`, ADR-069) and — since rc.7 (ADR-085) — to the CODE TREE it certified (`verifyRanRef`/`verifyRanDirty` → snapshot `verify.refState`): behavioral code changed since the run (merge window, post-verify commit) or a vanished certified commit ⇒ `verify-complete` refuses and the deploy gate blocks until a fresh run; non-git projects degrade explicitly. Branching/merging stay the team's git workflow — Aitri's only contribution at a join is that merged-but-unverified code can never read deployable | ADR-069, ADR-085 |
| (upgrade) | **`adopt --upgrade` reconciliation protocol** (`lib/upgrade/`) | — |
| rc.58–71 | **Third-party-adopter hardening** of the state machinery — cascade invalidation on re-derivation, phase-ordering gate (`upstreamProducers`), drift/`cascadedPhases`/`frSnapshots` steering, durable `sessionContext`, stack-aware Windows binary resolution | — |
| rc.72–75 | **Fidelity layer** — idea→FR completeness audit (`coverage-auditor` persona, `coverageAuditLastAt`; the command is now `audit requirements`, alias `audit coverage`), MUST-NFR-skip deploy-gate advisory, FR↔test prompt floor | ADR-048 |
| rc.76 / rc.78 | **Contained project layout (LAYOUT-1)** — everything Aitri-owned under `aitri/` (`aitri/product/{IDEA.md, idea_context/, spec/}` + `aitri/BACKLOG.md` + `aitri/features/`), `.aitri` stays at root, additive `layoutRoot`, layout knowledge in `lib/state.js` helpers + `reconcile-patterns.js#isAitriStatePath`; legacy projects opt in via `adopt --upgrade --layout` (rc.78, `lib/upgrade/layout-migration.js` — the only directory-moving op: clean-git gate, dry-run default, agent-blocked, ownership-marker claims) | ADR-049 |
| rc.80 | **Unified seed lifecycle** — the seed brief (`IDEA.md`/`FEATURE_IDEA.md`) is absorbed into `01_REQUIREMENTS.json#original_brief` at approve 1 and MOVED to `archive/` inside its unit (never deleted, never duplicated — the materialized-copy mechanism is gone); `archive/` is never read as current intent. Validated by two canary rounds + adversarial review (rc.79/81/82 fix batches) | ADR-050 |
| rc.83 | **Security layer** — `audit security`: adversarial audit of code, repo, AND deployed surface (`security-auditor` persona, `securityAuditLastAt`, RQ-SEC remediation, resume nudge on declared security NFRs); SEC-TRACE-1 (build prompts forbid @aitri-trace/internal comments in publicly-served assets); expected security `quality_gate` when security NFRs are declared | ADR-051 |
| rc.85–89 | **FB-MULTI-0619** (three consumers — one Next.js, two .NET/Umbraco): `verify-run` reads file-based results (TRX + JUnit-XML, `--results` + mtime-guarded auto-discovery), `tc verify --evidence` records an unparseable-but-real result — the universal result contract (stdout marker / JUnit-XML-or-TRX / evidence; no parser-per-stack, orchestrate-don't-bundle); build gate inherits Phase-3 manual mode (no runner when every TC is `automation:"manual"`); `adopt scan` sees nested project folders; phase briefings generalize to "change to an existing system" (preservation contracts, change-surface decomposition) | ADR-052 |
| rc.103 | **Fake-pass / C1 enablement** — mutation testing as an opt-in project-declared `quality_gate` (exit-code judged, no score parser — the only mechanical catch for a test that passes without exercising real code), additive `quality_gates[].timeout_ms`, advisory `verify-run` nudge when automated tests exist but no mutation gate. NOT a forced gate or independent-reviewer verdict (both honor-system; no API calls) | ADR-053 |
| rc.106 | **Adoption model corrected** — `adopt` is bivalent: stabilize/institutionalize OR pursue a specific objective (migration/feature/refactor/security), stabilization the DEFAULT when no objective is stated | ADR-055 |
| rc.107 | **Guided-initiation stage 1** — `ADOPTION_SCAN.md → ADOPTION_AUDIT.md` becomes a CONSUMED artifact: `adopt apply` moves it into the unit's `idea_context/` (Phases 1-3 list it, `run-phase.js` CONTEXT_PHASES), Phase-1/2 prompts ground reqs+design in its findings; `IDEA.md` stays pure intent | ADR-056 |
| rc.108 | **Guided-initiation stage 2** — bare `aitri adopt` scaffolds the objective seed (structured `IDEA.md` Adoption-Objective template, never clobbered) + `idea_context/` and guides to scan; scan respects an existing `IDEA.md`; `apply` relocates an orphan root `idea_context/`. Adopt-initiation thread closed | ADR-056 |
| rc.109–117 | **Adversarial-review hardening series** (ADV-0622/R3, 2026-06-22 full review, P0→P3 with diff-review each batch). Architectural: **ADR-057** — a *pending* `status:"manual"` TC no longer satisfies a coverage gate (only a verified manual TC counts), closing a deploy-gate false-pass; **ADR-058** — "git is never invoked through a shell with interpolated values" is a security invariant (all git via `execFileSync('git', [...])`, closing two committed-`.aitri`/`BUGS.json` RCE chains). Hardening (not new structure): no-silent-downgrade guard (`compareVersions`), BOM-tolerant reads (`state.js#readArtifactFile`), atomic writes (`state.js#atomicWrite`), verifier-floor matchers + `runner_override` + `--results` staleness, opt-in `validate --ci`, UX-before-architecture next-action ladder, audit-grounding/stack-agnostic prompt fixes (principle 4), `snapshot.js` dedup routing `.aitri` resolution through `state.js` | ADR-057, ADR-058 |
| rc.119 | **Phase-1 `no_go_zone` content gate** — `complete 1`/`approve 1` require a non-empty `no_go_zone` (≥3 root / ≥1 feature; same feature-floor as FR/NFR minimums) | REQ-RICHNESS-0624 |
| rc.120 | **`aitri feature discard <name>`** — isTTY-gated retirement of a cancelled feature: deletes the feature dir + SURFACES the shared code it built (git reverts it, not Aitri); single-path-segment guard against `discard ..` traversal | FEAT-DISCARD-0624 |
| rc.122 | **`aitri feature <name> audit requirements`** — feature-scoped idea→FR completeness audit (`FEATURE_IDEA.md`/absorbed `original_brief` vs the feature's FRs; preserves ADR-048 independence). Root `audit coverage` renamed → `audit requirements` (deprecated alias kept, non-breaking) | AUDIT-COV-FEAT-0625 |
| rc.124 | **Intent coverage map** — `01_REQUIREMENTS.json#coverage_map` (`[{need, disposition}]`): the idea→requirement decomposition externalised. Light fresh-seed Phase-1 gate (structural validity); the teeth are `audit requirements`, whose prompt directs the agent to diff its independent re-derivation against the map to surface a silently-dropped need (agent-performed, not a mechanical Aitri diff). Mitigation, not guarantee (ceiling stated) | ADR-060 |
| rc.125 | **Adoption builds grounded in existing code** — Phase-4 briefing surfaces `ADOPTION_AUDIT.md` + instructs reading the actual current source of every file to be touched before modifying (greenfield byte-identical; only when an audit exists) | ADOPT-BUILD-0628 |
| rc.126 | **Smoke/quality-gate single-executable contract** — `quality_gate` commands run shell-less (`spawnSync`), so an inline `&&`/`;`/`\|` chain silently runs only the first program; contract + 3 instruction sites now require a single executable, and `verify-run` flags a standalone shell operator (read-only advisory). Rejected a blocking smoke gate (presence-theater) + an Aitri-owned probe (passive-producer line) | SMOKE-GATE-0628 |
| rc.127 | **Verify-run stack-neutral fallback** — with no `--cmd`/`test_runner` declared, `verify-run` falls back to `npm test` only if a `package.json` exists, else refuses with stack-neutral guidance (removes the last Node bias, principle 4) | FALLBACK-DEFAULT-0628 |
| rc.128 | **`.aitri` merge-conflict refuses-don't-reset** — `loadConfig` detects unresolved git conflict markers and throws actionable guidance instead of silently resetting shared pipeline state to DEFAULTS (the team case the committed `.aitri` exists to serve); `tc verify` skip-partition kept consistent with `skipped` | G-4 / C-2 (2026-06-28) |
| rc.129 | **Spine hardening from the purpose review** — deploy-gate **run-binding**: `verify-run`/`tc verify` stamp `.aitri#verifyResultsHash`; `verify-complete` rejects a results file edited after the run (closes the "edit results to pass" shortcut; absent-hash = backward-compatible). **Phase-2 design↔FR advisory**: `complete 2`/`runReview('phase2')` surface MUST FRs whose id is absent from `02_SYSTEM_DESIGN.md` (closes the read side Phase-2 `validate(content)` structurally cannot — advisory, not a hard block) | Finding-1 / Phase-2 (2026-06-28) |
| rc.130 | **`aitri export traceability`** — first renderer of the structured (JSON) artifacts as human-readable Markdown (the req × tc × pass/fail × compliance matrix), closing the "docs PM/QA read without code" gap that Hub (being rebuilt) otherwise owns. Read-only `lib/commands/export.js`; joins 01_REQUIREMENTS + 03_TEST_CASES + 04_TEST_RESULTS#fr_coverage + 05_TRACEABILITY; degrades gracefully; zero-dep table generation (render.js can't). `requirements`/`tests` renderers are the next slices | ADR-062 (purpose-fulfilment plan) |
| rc.131 | **verify-complete default advisory for low-confidence (hollow) tests** — `verify-run` already warned by default; the deploy gate (`verify-complete`) now also surfaces ≤1-assertion TCs (advisory, never a default block — `strictAssertions` stays the opt-in gate), so "green ≠ exercised" is visible at the ship decision | purpose-fulfilment plan (Tier-1 #2) |
| rc.132 | **Build phase suggests an independent adversarial pass** — `build.md` gains the "told to break this, not validate it" subagent block (rc.118 had it in review/test/audit, not build — the highest-value spot). Advisory only; an agent-authored verdict can't be gated (ADR-053 verifier-with-conflict). Outcome of an architecture-critique whose 5 reform proposals were adversarially vetted — only this prompt nudge survived; the reliability ceiling is the zero-dep/passive/honor-system identity, already reached by the existing gates | architecture-critique panel (2026-06-29) |
| rc.138 | **Whole-flow connectivity audit (AUDIT-0630-A/B)** — stepped through every phase + the verification gates checking both consumption mechanisms (declared inputs + direct `readArtifact`). Flow + gates came back connected (verify-run/verify-complete read what they need, block correctly, outputs consumed; rc.137 fidelity TCs ride the existing TC→verify spine). Two same-class residuals closed: code **review** now takes `02_SYSTEM_DESIGN` + `01_UX_SPEC` (optional — a hard input would break `adopt --from`); the **build** briefing now lists the visual reference assets (images + `.html` prototypes) with paths when a UX spec exists (narrow exception to "no raw context at build"). Method lesson: change-scoped adversarial review is blind to un-changed structural gaps | AUDIT-0630 |
| rc.137 | **UX/design spec reaches the builder AND becomes verifiable (AUDIT-0630)** — root-caused from the Ledger pilot (a UI that passed every gate but matched no mockup): the design lived in `01_UX_SPEC.md` but **Phase 4 had no `optionalInputs`** so the build agent never received it (phases 2/3 already do), and `tests.md` required state/mobile/contrast TCs but never **declared-design** TCs. Fix: `phase4.optionalInputs:['01_UX_SPEC.md']` + a build-briefing visual-contract block; a **Declared-design fidelity TCs** requirement in `tests.md` (semantic appearance, affordances, interactions → e2e) so a colorless build now FAILS verify-run. Still passive (no pixel judgment); both blocks gated to a visual surface | ADR-063 |
| rc.148 | **The results file is trusted only when bound to a run (UPLAN-0703 Phase B, B1–B3)** — `verify-complete` now REQUIRES the run-binding stamp (absent stamp blocked, not just mismatched — B1, breaking-ish); `tc verify` holds the same line (refuses stamp-less = fabrication guard, and edited-since-stamp = laundering guard — B2; the stamp requirement was added by the adversarial pass, which showed the mismatch-only guard let `tc verify` bless a hand-fabricated file); one SSoT helper `state.js#verifyResultsBinding` re-checked on every read surface (snapshot/validate/status/health/phase5, root AND terminal features) so a post-run rewrite of `04_TEST_RESULTS.json` no longer hides behind the sticky `verifyPassed` flag (B3). Additive `resultsBinding` on status/validate JSON + new `results_tampered`/`results_missing`/`feature_results_tampered` deploy-gate reasons. Honest ceiling: raises forgery cost (an agent rewriting both the file and `.aitri` stamp still passes), not unforgeability | ADR-069 |
| rc.150 | **Prompt & briefing coherence (UPLAN-0703 Phase C, C1–C7)** — `fr.description` (the PRD's behavioral prose) finally forwarded to phases 2/3/4 and `project_summary` given its first consumer (Phase 2 only); the context-assets block renders INSIDE the briefing via `{{CONTEXT_ASSETS}}`, BEFORE the instructions (was printed after the checklist — an agent that stopped at the instructions never saw the client's spec); persona/template **division rule** written down (`lib/personas/README.md`: personas = role+judgment, templates = ALL mechanics) and the three live drifts fixed (qa vs tests.md on multi-FR/ac_id, devops restating deploy.md's table minus a level, pm hardcoding a root floor); **scope-correct floors** rendered from the `phase1.js#scopeFloors` SSoT and reframed as floors-NOT-targets (sizing comes from the seed via coverage_map — anti-anchoring, both directions: no padding, no stopping at the minimum); Human Review checklists added to ux/discovery (the only approvable phases without one); build/deploy stack assumptions removed (declared CI platform, conditional env-vars, one completion bar, declared-medium instead of unconditional 375px); all pinned by `test/rendered-briefing.test.js` (placeholder-empty renders, section ordering, drift canaries) | UPLAN-0703 C |
| rc.149 | **State integrity — unknown is never clean, corrupt is never reset, de-blocking carries evidence (UPLAN-0703 Phase B, B4–B8)** — reconcile refuses an unreachable baseline (was: false "no changes detected" via `new Date(sha)`=NaN) and clears `verifyPassed` on entering pending (the resolve gate's "tests still pass" now requires a verify that postdates the drift; since 2.2.0-rc.20 / ADR-094 "postdates" is read from the verdict's ref — a `fresh` verdict is kept, and `--resolve` refuses stale/unreachable/dirty itself); `loadConfig` reads only `LOCAL_FIELDS` from `.aitri.local` (a shared key there no longer shadows committed team state); every `.aitri` parse failure refuses with restore guidance (G-4 extended beyond conflict markers; feature snapshot keeps the tolerated `parseError` path); `computeHealth` blocks deploy on an approved-but-missing artifact (`artifact_missing`); `bug fix` on a BLOCKING bug requires `--resolution`/`--tc`, `bug verify` requires `fixed`, malformed `BUGS.json` refuses all bug commands + bug-reading gates, unknown severities warn | ADR-070 |
| rc.151–152 | **Phase 4 plan-first + the parser matrix extracted** — a fresh build writes/maintains `BUILD_PLAN.md` (working file, AUDIT_REPORT class — NOT in the artifact chain), presents the plan before code, implements per-cluster with checkpoints at boundaries; debug re-entry renders neither. `lib/verify-parsers.js` extracted from verify.js (~660 lines of pure parse/derive — the seven runner parsers + TRX/JUnit + coverage builders), re-exported so no importer moved | ADR-071 / UPLAN-0703 C8+B9 |
| rc.153–154 | **The human gate becomes a real review; one owner for routing** — agent-mode `approve` emits a PIPELINE CHECKPOINT (approval recorded, human review pending) instead of the literal-obedience imperative; `approve <phase> --show` renders the full artifact; drift re-approval shows the bounded git diff. UX-routing type-check deduped into `lib/requirements.js#hasUxRequiringFr` (the ADV-0622-29 divergence class closed); intent-coverage audit shifted LEFT (`complete 1`/`approve 1`/`resume` + rc.156 the deploy verdict) with content-hash freshness (`coverageAuditReqHash` — mtime was broken three ways) | UPLAN-0703 D |
| rc.157–158 | **Integration contract audited doc-by-doc; the adversarial review closes its findings** — the five `docs/integrations/` docs verified line-by-line against code (new fifth contract doc `VALIDATE_JSON.md` for `validate --json`/`--ci`; `"4r"`→`"review"` artifact-map fix; `nextActions` severity pinned to its enum). Then the full rc.147–157 adversarial review: 0 ship-blockers; reconcile gains `pendingFiles` (drift GROWTH while pending re-clears `verifyPassed` — set-level, content-growth recorded residual) and `status --json` gains `bugs.parseErrors` (a corrupt `BUGS.json` is no longer silently zero to Hub; gates already refused — rc.149 division of labor unchanged) | INTEG-0704 |
| rc.162–168 | **The undesigned edges become designed (UX-PRO-0707)** — the CLI's happy paths were above average, its edges below the `gh`/`cargo` bar. Structural residue of the overhaul: **`lib/format.js`** — color emission single-sourced (`useColor`/`sgr`) so piped/agent-read output never carries ANSI, enforced by `test/format-pin.test.js` (an escape literal anywhere else in `lib/`+`bin/` fails the suite); **`snapshot.js#topNextAction`** — the next-action ladder promoted to an SSoT the phase gates read, so a refused gate (`verify-run`, `verify-complete`, `approve`) names a *reachable* step instead of a command that refuses in turn; **honest agent-mode `approve`** (headline says "recorded by agent — human confirmation pending"; the hard stop stays opt-in `humanApprovalGate`, because agent/CI/sandbox approval is a supported flow, not a defect); **two-level `help`**; **`init` on an existing project** stops claiming a fresh install. Six verified defects (rc.162) → systemic color/help/gates (rc.163–164) → honesty + status/resume noise (rc.165–167) → an independent validation session's adversarial findings fixed at the root (rc.168). No schema/artifact-chain/`.aitri` contract change across the whole range | UX-PRO-0707 (2026-07-07/09) |
| rc.169 | **The UX phase emits an advisory visual preview** — the UX briefing instructs a self-contained `UX_PREVIEW.html` next to `01_UX_SPEC.md` (a visual manual of the spec: token swatches with reasons, type scale at size, computed AA contrast badges, light/dark panels side by side, one banner-bound illustrative strip) so the human approves look & feel at the UX gate instead of first seeing it in built code. Working file, BUILD_PLAN.md class: advisory, no gate, no schema, NOT hashed; single skip = no graphical surface; with client-provided mockups it becomes a transcription read-back; regenerated on feedback re-runs. Hard rule pinned by `test/rendered-briefing.test.js`: the preview RENDERS the spec, never extends it | ADR-073 / FB-UX-MOCKUP-0708 (2026-07-09) |
| 2.2.0-rc.10 | **Child output is captured to a FILE, not a pipe (DISPATCH-PIPE-0903)** — one helper, `verify.js#spawnCaptured()`, backs all three dispatch sites (test runner, Playwright auto-run, `runQualityGates`). Two reproduced defects were consequences of the pipe itself, and both turned into verification results: (1) `spawnSync` returns when the LAST holder of the pipe closes it, not when the child exits — a suite that leaves an app server running held a FINISHED run open to the 15-min timeout, which was then recorded as a killed dispatch with its e2e TCs `skipped` (green that accredits nothing); (2) the pipe ceiling killed loud-but-healthy children — the gates were still on Node's 1 MiB default and were recorded `error` for checks that never failed. Judging is unchanged and pinned in both directions (`test/dispatch-capture.test.js`): failures still fail, kills are still kills, an over-cap read still REFUSES rather than crediting a tail. **`detached` process groups REJECTED** — they would let Aitri sweep orphaned grandchildren, but a detached child leaves the terminal's foreground group and a SIGINT handler cannot run during a blocking `spawnSync`, so Ctrl-C would stop stopping the suite (both measured); orphan sweeping stays open, unbundled. Additive with it: `04_TEST_RESULTS.json#timings` + `quality_gates[].duration_ms` + a `## Cost` block in the run summary (COST-VISIBILITY-0903), because a verify-run that executes the same e2e suite twice was invisible in a pass/fail view | ADR-088 / DISPATCH-PIPE-0903 (2026-09-03) |
| 2.2.0-rc.15–16 | **The verify verdict binds to what actually ran, and a TC id belongs to one pipeline.** (rc.15) `verify-run` reads the binding ref + dirty state BEFORE any dispatch and again at stamp time — a commit made mid-run was being stamped as certified; the git path readers in `lib/git-frame.js` carry a 256 MiB ceiling (the 1 MiB default silently dropped the binding on large untracked trees). (rc.16) New cross-pipeline invariant: **TC ids are unique across the root and every feature** — `verify-run` credits results by id alone and a shared runner prints every pipeline's ids, so a shared id cross-credits. One source, `lib/tc-collisions.js`; `complete 3` refuses a new collision, `verify-run` warns on legacy ones (advisory — renames route through Phase 3) | ADR-085 Add.2 / VERIFY-REF-PRERUN-0911 · ADR-092 / TC-ID-COLLISION-0911 (2026-09-11) |
| 2.2.0-rc.35 | **What is approved, said at the prompt (APPROVE-READ-1218, FEATURE-BASELINE-1218).** New read-only `lib/approve-brief.js` composes the 1–3 line `IN SHORT` block `approve` prints right above the y/N: change since the last approval, what to look at, what `y` does and resets. Shown, never gated on. At feature scope the snapshot takes no drift count from the feature's own reconcile baseline (`featureScope`): no command moves it; the root owns off-pipeline drift. |
| 2.2.0-rc.34 | **The amend route on already-sealed projects (FIELD-REHEARSAL-1217).** `cascadeInvalidate` writes `lastApprovedHashes` from the still-approved phase's `artifactHashes` before deleting it, so phases approved before rc.29 get the diff / re-confirmation at approve. The root reconcile impact reads every feature's spec (`featureSpecs`) and labels ids with their owner. | ADR-097, ADR-098 / FIELD-REHEARSAL-1217 |
| 2.2.0-rc.33 | **Spec-truth: the narrowing sentences are said at the gate (WORKPLAN-1215 C2, ADR-100).** `approve 4` prints each technical-debt entry's words (lab 1's success criterion was narrowed there, behind a count); `approve discovery` / `approve 1` print the `## Success Criteria` items (seed vs discovery; criteria vs coverage_map size) — shown, never matched or gated; the audit protocol puts the client's words above the discovery's restatement; a `−` literal hit in the impact block names the test file it left. Rejected on measurement: a success-metric presence gate, a per-test-file diverge label. | ADR-100 / WORKPLAN-1215 C2 |
| 2.2.0-rc.32 | **Approval provenance: what is honest is retained, what is not is rejected (WORKPLAN-1215 B1, ADR-099).** `events[]`: the 20-cap bounds non-approval events; `approved`/`rejected` are retained (ceiling 60) — the retained `approved` event (afterDrift/afterEdit/via/version + new `interactive`/`agent`) is the approval TIMELINE (a log, not a state — `snapshot`/`upgrade` never derive routing from retained approvals), no new field. `interactive` is transport, never review (ADR-040 both ways: the sanctioned chat-confirmed agent call reads false, a PTY agent reads true). `detectAgent` reads the real Claude Code variables. Rejected: a per-approval record with pending semantics, `--by/--delegated-by`, `Reviewer:` parse + independence gate, per-phase hard-stop list. | ADR-099 / WORKPLAN-1215 B1 |
| 2.2.0-rc.31 | **Impact facts shown, not decided on (WORKPLAN-1215 A2, ADR-098 decision 1).** `lib/change-impact.js` (read-only — imports no writer, pinned) computes the measured facts of detected drift from the reconcile frame: size, FRs named by touched `@aitri-trace` lines with the coverage ratio, TCs named by touched `@aitri-tc` markers → FRs, removed/added string literals the spec text still contains, FR delta since the phase-4 snapshot, verify freshness. Rendered on the `--resolve` screen and as `## Impact (mechanical)` atop the reconcile briefing. Advisory only; the blocking literal gate stays rejected. | ADR-098 / WORKPLAN-1215 A2 |
| 2.2.0-rc.30 | **The amend route is safe and taught (WORKPLAN-1215 A2, ADR-098).** Panel outcome of Track A: impact is SHOWN, size is never DECIDED on. Phase 5 gates on `verifyPassed` at every entry (`requirements.js#deployVerifyGate` — `run-phase 5`, `complete 5`, `approve 5`; before, only run-phase, so edit → complete → approve sealed a release unverified); a cascade-reset artifact completed with content different from `lastApprovedHashes` leaves `reapprovalPending` (`cause: "cascade"`) and `approve` shows the diff; a byte-identical re-approval prints the FR delta (`requirements.js#frDeltaSince`, shared with run-phase) and records `via: "reconfirm"`; `complete` of an edited approved artifact on a sealed root is isTTY-gated like `run-phase`; the ladder routes an identical reset phase to `complete`. Rejected: size classes, `approve --reconfirm`, a blocking literal gate. | ADR-098 / WORKPLAN-1215 A2 |
| 2.2.0-rc.29 | **Re-approval visibility (WORKPLAN-1215 A1).** Two additive `.aitri` facts: `reapprovalPending` (in-place edit → `complete` → `approve` shows the diff — the drift path and the complete path now give the human the same view) and `lastApprovedHashes` (the hash at the last approval, surviving the cascade that deletes `artifactHashes`, so `complete` can say "byte-identical to the version last approved"). A complete-path re-approval of a changed artifact is recorded like a drift one (`driftReapprovals` `via: 'complete'`); `rehash` stamps both hashes. No gate changed; the re-confirm-vs-re-derive decision stays human (ADR-080) until Track A2's panel. | ADR-097 / WORKPLAN-1215 A1 |
| 2.2.0-rc.28 | **Spec-truth defects (WORKPLAN-1215 C1).** One AC→TC predicate (`lib/requirements.js#untestedAcIds`) for `complete 3` (blocks) and `verify-complete`/`ac_coverage` (`untested`) — a gate and its downstream reader must never compute the same fact twice; NFR-targeted TCs trace to the NFR, not to a story; `fr_coverage` is one entry per requirement (FR + NFR), the MUST gate still FR-only. | WORKPLAN-1215 C1 |
| 2.2.0-rc.27 | **Briefing projection (WORKPLAN-1215 DV).** The briefings were already projections — `run-phase` applies the PRODUCER's `extractContext` to every consumed input (`lib/phases/context.js`: `extractRequirements`, `extractTestIndex`); a consumer that re-projects its inputs is a no-op, and a test that calls `buildBriefing` with raw artifacts pins a path production never takes (compose `extractContext → buildBriefing`, as `test/connectivity.test.js` does). Doctrine: a projection carries what its reader ACTS on — `extractTestIndex` now forwards `frs`/`automation`/`manual_reason`/`downgraded_from`/`stub`; the builder implements from given/when/then (steps are QA-internal); design/UX are never truncated. `run-phase` prints one size line. Measured levers: template+persona text (~31 KB of every build briefing) and artifact size on large plans — neither cut here. | WORKPLAN-1215 DV |
| 2.2.0-rc.26 | **Lab defects that lived in text (WORKPLAN-1215 D-batch text + MULTI-TEAM M4b).** Prompt doctrine made explicit: a template never dictates a line a gate refuses (D2: the seed is "the seed brief" after discovery; `complete discovery/ux` warn early, the gate stays at `approve 1`); persona imperatives are conditional on the requirements, never absolute (D12, principle 4); a rule pair must name its escape when both halves cannot hold (D11 no-build case). CLI text: `status.js#rescopeCommand` re-scopes a feature snapshot's rungs — the snapshot still treats the feature dir as its own root, this is a presentation fix, not a scope model change. `templates/AGENTS.md` carries the parallel-branch merge guidance (M4b) — teaching, not mechanism, per the study's split. | WORKPLAN-1215 D-batch · MULTI-TEAM M4b |
| 2.2.0-rc.25 | **Six lab defects, logic half (WORKPLAN-1215 D-batch).** `parseDiscoveryConfidence` (`lib/phases/phaseDiscovery.js`) is the one reader of `## Discovery Confidence` for the validator and the snapshot — a `blocked` handoff is now a ladder rung, not only a `complete` refusal; `driftReapprovals[]` joins `releaseHistory`/`lastVerifyRun` as a first-class record that the 20-event log cannot evict; `securityAuditState()` mirrors `requirementsAuditState()` (hash + report, never mtime); a runner result outranks a plan's `manual` mark (evidence over attestation, same doctrine as the drift/verify spine); one flag reader (`lib/flags.js#makeFlagValue`) for the dispatcher, `feature`, `bug` and `review` fails closed on flag-looking values and accepts `--flag=value`. | WORKPLAN-1215 D-batch |
| 2.2.0-rc.24 | **Approving build seals the files a build report declares, not every commit since the last baseline (WORKPLAN-1215 D1 / FB-LAB-1209).** `approve 4` was the one baseline writer with no gate: it stamped `reconcileState = resolved@HEAD` over any committed off-pipeline file. Now `lib/baseline-hold.js` compares the committed behavioral drift since the recorded `baseRef` (one reader, `git-frame.js#changedBehavioralFiles`, shared with reconcile and snapshot) against the union of every pipeline's `04_BUILD_REPORT.json` declarations WRITTEN SINCE that baseline (annotation-tolerant; a sealed report vouches for nothing new); an undeclared file holds the baseline — own and root — names itself, and routes to `reconcile`. Two doctrine changes recorded here: (1) `cascadeInvalidate` KEEPS `reconcileState` (the baseline is a fact about code, not the artifact chain; deleting it made every re-derivation a laundering path); (2) the root baseline on a feature approve is no longer "last point where ANY pipeline sealed" unconditionally — it advances when no pipeline-undeclared commit stands between it and HEAD. Honest ceiling: the declaration is the agent's claim, now on the artifact the human approves. `features/<n>/.aitri*` are state in the root frame (filter fix). | ADR-096 / WORKPLAN-1215 D1 |
| 2.2.0-rc.21 | **A dispatch that exits non-zero is a red run (VERIFY-EXIT-GATE-0928, ADR-095)** — `unexplainedRedExits()` in `lib/state.js` is the one predicate; `verify-run` resets the seal on it, `verify-complete` refuses (after the failing-TC refusal, guarded by `summary.failed === 0` so the stub prompt keeps its path), the rc.17 ladder routes a red-green run to `verify-run`, and the ADR-093 blanket gains `root_run_red`. Exemption: a threshold coverage gate row that failed explains the runner's exit. No hatch built — trigger + manifest shape recorded in the ADR. Semantic change on two existing artifact fields, no shape change. |
| 2.2.0-rc.20 | **The reconcile baseline is stamped against the commit the verify certified (FB-VERIFY-COST-0914 bucket C, ADR-094)** — `reconcile` keeps a `fresh` verdict on entering pending (`verifyPassedKept` event flag) instead of forcing a no-op re-seal, and `--resolve` gate 1 reads `verifyRefFreshness` itself: `stale`/`unreachable`/`dirty` refuse (dirty is stricter than the seal on purpose — a baseline certifies committed content), `unbound` degrades to the flag. Closes the rc.158 "same-path growth" ceiling at the gate. Root-only; mtime baselines unchanged. |
| 2.2.0-rc.17–18 | **The verify ladder stops asking for work that proves nothing.** (rc.17) A finished green run that is not sealed no longer reads `Not run` and no longer routes back to `verify-run` — it routes to `verify-complete`, except where the seal would refuse (ref stale/unreachable, results missing/edited), which routes to a re-run naming the real reason; a cascade-invalidated run is no longer resurrected from the event log. (rc.18) **VERIFY-FANOUT-0915 / ADR-093** — a commit to shared code stales every sealed feature, and the ladder emitted one `feature verify-run` rung per feature, each re-executing the suite the root run had just run (field: 121 post-seal re-runs ≈ 16 h, zero regressions the root run would not have caught). A root run now RECORDS what it saw of every sibling (`04_TEST_RESULTS.json#pipelines_observed`, additive, hash-bound, root scope only) and `snapshot.js#applyRootCoverage` drops a sealed feature's rung when every automated TC of that feature was seen **passing** at HEAD — refused on any ambiguity (skip≠pass, exact id match, collisions, unbound/edited results, unstamped or drifted plan, failing root required gate, root not fresh, or the feature's OWN subtree moved since the run — judged in the FEATURE's frame, which is the contained-layout hole). New signal: a sealed feature whose test FAILED in the root run gets a rung that says so (previously a stderr note only). Feature seals, `feature verify-complete`, the deploy gate and the `--json` shapes are untouched | ADR-093 / VERIFY-FANOUT-0915 · VERIFY-ROUTING-0904 (2026-09-15) |
| 2.1.0-rc.7 | **Security threading enforced (SEC-THREADING-0722)** — the phase-threaded security model (no security phase — kept deliberately; industry shift-left shape) leaves the honor system at its four weak links: `complete 1` gates the security applicability decision (≥1 Security-category NFR — active promise or the terminator-bound exclusion idiom "Not applicable: …"; features exempt unless they declare a security-typed FR); `complete 2` requires a non-empty fence-aware `## Security Design` body when active security NFRs exist; `verify-run` gains the fifth advisory nudge (active security NFRs + no security-looking gate + no `technical_debt` record → stderr; reserved debt id `SEC-GATE`); classification SSoT in `lib/requirements.js` (see Shared predicate SSoTs). A mechanical per-FR-type TC gate (unit+integration per security FR) was KILLED as theater — phase3's own history shows type-forcing gates make agents relabel TC types | ADR-082 / SEC-THREADING-0722 (2026-07-22) |
| 2.1.0-rc.2 | **Stable epic IDs + advisory epic progress (PLAN-ARTIFACT-0715)** — the Phase-4 plan skeleton mandates stable `EP-NN` ids (assigned once, never renumbered, per plan generation); `lib/build-plan.js` reads BUILD_PLAN.md TOLERANTLY (degrade-to-null — nothing gates on it) to feed an epic-progress line in `status` and the additive display-only `buildPlan` field in `status --json`. BUILD_PLAN.json-as-contract and `verify-run --epic` REJECTED by panel (wrong layer: verify-run refuses pre-approve-4; no stack-agnostic run-time filtering; partial results break ADR-069 run-binding; agent-authored JSON contract = third artifact class). Mechanical mid-build epic verification deferred with blueprint (`epicVerifications` in `.aitri`, Aitri-written) | ADR-081 / PLAN-ARTIFACT-0715 (2026-07-17) |
| 2.1.0-rc.1 | **Feature increments inherit the parent product's standards (GOVERNANCE-0717)** — feature `ux` briefings inject the root `01_UX_SPEC.md`'s `## Design Tokens` + `## Component Inventory` (anchored section extraction, `lib/phases/context.js#extractSections`; per-block cap → loud OPEN-this pointer, never silent truncation; staleness warning when root ux is drifted); feature phase-2 briefings inject the root `02_SYSTEM_DESIGN.md`'s `## System Architecture` + `## Implementation Approach` ("conform or justify" — never `head()`, which carries decisions not standards). Adopted-case fallback: no root ux spec → the adoption audit's new `#### Conventions Observed` section (adopt scan template; conventions-to-follow, explicitly excluding Priority-Action defects) injects instead. The UX authority ladder gains a slot IN BOTH carriers (persona + template): feature-provided design → feature visual FRs → **parent standard** → archetype → inferred context (a mandate block outside the ladder = ADR-065's inversion mirrored). Adjacent verified defect fixed: the completed-pipeline re-run guard now covers every phase whose cascade hits approved core phases (`state.js#cascadeDownstreamOf`) — previously a non-TTY re-run of a drifted approved `ux` wiped 2–5 + verify state unconfirmed. Automated standards-amendment routing deliberately NOT shipped (cascade economics punish it); CONVENTIONS artifact deferred with an observable trigger | ADR-080 / GOVERNANCE-0717 (2026-07-17) |
| rc.170 | **BUILD_PLAN.md becomes epics-of-user-stories with verifiable boundaries** — the Phase-4 plan gets a fixed per-epic skeleton (`Delivers:` US ids first; FR/TC ids as derived references; every TC — incl. NFR/US-less-FR TCs — lands in exactly one epic's `Makes pass`; the epic writes its own TCs' test code) and one vocabulary (cluster→epic, layer roadmap→build steps; the collision rendered as "capa"/"item"/"punto"). An epic is `done` only when its `Makes pass` TCs run green and the boundary checkpoint presents the test OUTPUT — verifiable partial deliveries, the owner-defined value. Epic count comes from the product (small increment = ONE epic, zero intermediate ceremony). Still a working file per ADR-071 (no gate, no schema, not hashed); rejected: `epic` schema field, per-epic mechanical verify (tombstoned, Umbraco-Phase-4 trigger) | ADR-074 / PLAN-EPIC-0708 (2026-07-10) |
| rc.134–136 | **Harness-frame re-audit (AUDIT-0629)** — re-audited the codebase under the corrected "rigor-harness" identity. Four verified edge defects fixed (deploy-gate severity/status **case-fold false-pass**; `tc verify --evidence` **laundering trail** `downgraded_from`; `feature ..` **path-traversal** writing the wrong `.aitri`; null-`events[]` **crash** in snapshot + upgrade), then `export` made to **reuse** the Phase-5 evidence/MUST predicates it had drifted from (one SSoT in `requirements.js`), then the **blocking-bug predicate consolidated** into `bug.js` `isActiveBug`/`isBlockingBug` shared by the root + feature gates. Recurring root cause = a predicate reimplemented inline then drifted → see **Shared predicate SSoTs** above. Each fix adversarially reviewed before ship | AUDIT-0629 (2026-06-29/30) |

---

## What Aitri IS

A CLI harness that orchestrates a gated, 5-phase Spec-Driven Development pipeline in which an LLM agent does the engineering work and a human validates each phase.

- Generates structured phase briefings (stdout)
- The agent reads the briefing, generates the artifact, saves it to disk
- Each phase must be explicitly approved (or rejected) before the pipeline proceeds — by a human, or by an agent relaying the review checkpoint (default mode; `humanApprovalGate` makes approval human-only)
- Validates artifacts at `aitri complete` before recording completion

## What Aitri IS NOT

- NOT an LLM API wrapper — makes no API calls
- NOT an agent framework with internal loops
- NOT a Claude Code Skill — not portable across agents
- NOT MCP-based — same portability problem
- NOT a code generator — the agent does that
- NOT a context manager between agents — each phase runs in a clean context
- NOT domain-specific — it is project-agnostic

---

## Design Principles (non-negotiable)

| Principle | Implementation |
| :--- | :--- |
| **Stateless** | Every command reads/writes `.aitri` (shared, committed) + `.aitri.local` (per-machine, gitignored) via `lib/state.js` — no in-memory state. Split in ADR-045 (rc.51) |
| **Model-agnostic** | Plain-text briefings — any bash-capable agent reads them |
| **Zero dependencies** | `"dependencies": {}` — always |
| **Scriptable by default** | Every routine op is pipe-safe / CI-compatible; the deliberate exceptions are the human-gated ops (isTTY invariant) — the ops that commit or destroy state: `approve` under `humanApprovalGate` or after drift, `reconcile --resolve`, `rehash`, `feature discard`, re-running a phase of a fully-approved pipeline (and, since rc.30, completing an edited approved artifact of one — the same cascade), failing-stub-TC acknowledgment at `verify-complete`, `adopt --upgrade --layout` |
| **Human as gate** | `approve`/`reject` are explicit decisions, never automatic |
| **FS as IPC** | Artifacts are plain files — handshake: file exists + passes `validate()` |

---

## File Structure

```
bin/aitri.js              CLI entry point — Command Pattern (switch/case), VERSION const
lib/commands/             One file per command (`ls lib/commands/` is the source of truth):
                          init, run-phase, complete, approve, reject,
                          verify, tc, status, validate, help,
                          adopt, wizard, feature, resume, checkpoint,
                          backlog, review, bug, audit, reconcile, rehash, export
lib/scope.js              scopeTokens() — single source of truth for
                          `aitri feature <verb> <name> <phase>` grammar
lib/verify-parsers.js     Pure result parsers & derivations (UPLAN-0703 B9) — the ~660-line
                          stack-agnostic parser matrix (node/vitest/pytest/playwright/go +
                          regex TRX/JUnit-XML), result-file resolution, fr/ac coverage builders,
                          density/coverage scanners. No side effects, no path back to verify.js;
                          verify.js imports + re-exports so the `verify.js` API is unchanged
lib/verify-display.js     formatVerifyCounts() — three-bucket P/F/Deferred
lib/build-plan.js         parseBuildPlan() / summarizeEpicProgress() — tolerant advisory reader
                          of BUILD_PLAN.md epics (line-parser, fence-skip, degrade-to-null;
                          nothing gates on it) — feeds the status epic-progress line +
                          status --json buildPlan (ADR-081)
lib/format.js             useColor() / sgr() / divider() — the ONLY place that emits ANSI escape
                          codes (color on an interactive TTY with NO_COLOR unset; '' otherwise, so
                          piped/agent-read output stays escape-free). Pinned by
                          test/format-pin.test.js: an escape literal anywhere else in lib/ or bin/
                          fails the suite. Status glyphs are deliberately NOT centralized here
                          (verify-parsers matches a foreign runner's ✓/✗; verify-display contrasts
                          count markers against the verdict badge — both documented designs)
lib/phases/index.js       PHASE_DEFS map + OPTIONAL_PHASES export + phase alias map
lib/phases/phase1-5.js    Core phase definitions: briefings, extractContext(), validate()
lib/phases/phaseUX.js     Optional UX phase
lib/phases/phaseDiscovery.js Optional Discovery phase
lib/phases/phaseReview.js   Optional Code Review phase
lib/phases/context.js     extractContext() utilities + head() function
lib/personas/             One file per persona:
                          pm, architect, qa, developer, devops,
                          ux, discovery, reviewer (phase-bound),
                          adopter, auditor, coverage-auditor,
                          security-auditor (meta — not phase-bound)
                          Division rule (lib/personas/README.md): personas carry role +
                          judgment ONLY; ALL mechanics (fields, floors, mappings) live in
                          the phase template — a rule never lives in both (C3)
lib/state.js              loadConfig / saveConfig (merges .aitri + .aitri.local) / readArtifact /
                          writeLastSession / writeSessionContext / writeFrSnapshot / detectAgent /
                          hasDrift / cascadeInvalidate — single point of .aitri I/O (invariant)
lib/snapshot.js           buildProjectSnapshot() — unified source for status / resume / validate
                          topNextAction() — the same next-action ladder, read by the phase gates
                          (verify-run, verify-complete, approve) so a refused gate names a REACHABLE
                          step instead of a command that refuses in turn
lib/context-assets.js     listAssets() / visualAssets() — idea_context/feature_context helpers
lib/upgrade/              adopt --upgrade reconciliation protocol (diagnose + per-version migrations)
lib/agent-files.js        writeAgentFiles() — multi-agent instruction file generation
lib/prompts/render.js     Template renderer: {{KEY}} / {{#IF_KEY}} placeholders
templates/phases/         All prompt content:
                          requirements, architecture, tests, build, deploy,
                          phaseUX, phaseDiscovery, phaseReview,
                          audit, auditPlan, auditCoverage, auditSecurity, reconcile
lib/features-index.js     renderFeaturesIndex() / writeFeaturesIndex() — `<features>/INDEX.md`, the
                          creation-order view for the file tree (derived, gitignored, regenerated
                          by status/resume/feature init; never read back). creationOrdinals()
                          on top of snapshot.proposalOrder() = the ONE ordinal rule (ADR-089)
lib/reconcile-patterns.js isBehavioralFile() — SSoT for what `aitri reconcile`/snapshot count
lib/git-frame.js          gitDiffNames() / gitPorcelainPaths() (both -z: raw names, never C-quoted)
lib/change-impact.js      computeChangeImpact() / renderChangeImpact() — READ-ONLY impact facts of drift (imports no writer; rc.31)
                          + isBehavioralInFrame() / isAitriStateInFrame() / toPipelinePath() —
                          SSoT for the git PATH FRAME: git answers repo-relative, the filters
                          above speak pipeline-relative. Owns every git call that yields paths
                          (ADR-085 Add.1): reconcile's two readers, snapshot's uncounted counter,
                          the verify-ref binding, the bug files_changed trail
templates/IDEA.md         Initial project template for the user
templates/AGENTS.md       Instruction file template (copied verbatim to 5 per-agent files:
                          CLAUDE.md, GEMINI.md, .codex/instructions.md, .github/copilot-instructions.md, AGENTS.md)
templates/gitignore       gitignore template for generated projects (NO leading dot — npm strips
                          files named `.gitignore` from the published tarball; init writes it as `.gitignore`)
                          init also creates `idea_context/` (root) / `feature_context/` (feature) for assets
test/phases/              One test file per phase (phase1-5, phaseUX, phaseDiscovery, phaseReview)
test/commands/            Unit tests for each command
test/smoke.js             E2E CLI tests
```

---

## Shared predicate SSoTs (reuse, don't reimplement)

A recurring defect class (AUDIT-0629) was a predicate/guard reimplemented inline instead of reusing
its canonical definition, where the copy then drifted — a case-sensitive MUST check, an evidence rule
that wrongly accepted `manual`, a blocking-bug filter case-folded in one gate but not the other. These
are the canonical definitions — import them, never re-derive:

| Predicate | SSoT | Consumers |
| :--- | :--- | :--- |
| Hard-block MUST requirement? | `lib/requirements.js` `isMustRequirement()` | phase3, phase5, verify, review, export |
| Security posture declared / promised / excluded? | `lib/requirements.js` `securityNfrs()` / `activeSecurityNfrs()` / `isSecurityExclusion()` / `hasSecurityFr()` (terminator-bound exclusion idiom `SECURITY_EXCLUSION_RE`) | phase1 (decision gate), phase2 (Security Design body gate), verify (security-gap nudge), audit `buildSecurityNfrSummary` (→ resume nudge + audit-security briefing) (ADR-082) |
| Does coverage back a high compliance claim? | `lib/requirements.js` `HIGH_COMPLIANCE_LEVELS` / `EVIDENCE_OK_STATUSES` | phase5 (deploy gate), export |
| Bug active / blocking? | `lib/commands/bug.js` `isActiveBug()` / `isBlockingBug()` (+ `bugStatus` / `bugSeverity`) | `getBlockingBugs` (feature gate), `snapshot.aggregateBugs` (root gate) |
| Behavioral change for reconcile/snapshot? | `lib/reconcile-patterns.js` `isBehavioralFile()` | reconcile, snapshot, approve (baseline hold) |
| What of 01/03 does a downstream briefing carry? | `lib/phases/context.js` `extractRequirements()` / `extractTestIndex()` (producer `extractContext`, applied by run-phase); `reconcile.js#compactTestCases` for the reconcile briefing only | run-phase (every consumer of 01/03), reconcile |
| Which declared acceptance criteria have no TC? | `lib/requirements.js` `untestedAcIds()` | phase3 validator (`complete 3`), `verify-parsers.js#buildACCoverage` (`untested`) |
| Discovery confidence / handoff decision? | `lib/phases/phaseDiscovery.js` `parseDiscoveryConfidence()` | phaseDiscovery validator, snapshot (discovery entry `handoff` + ladder) |
| A CLI flag's value (`--x v` / `--x=v`)? | `lib/flags.js` `makeFlagValue()` | dispatcher, feature, bug, review |
| Is the security audit fresh for THIS requirements version? | `lib/commands/audit.js` `securityAuditState()` (hash + report) | resume nudge |
| Committed behavioral drift since a baseline (pipeline frame)? | `lib/git-frame.js` `changedBehavioralFiles()` | reconcile `gitChangedFiles`, snapshot `detectUncountedChanges`, `lib/baseline-hold.js` (approve 4) |
| May `approve 4` advance the reconcile baseline? | `lib/baseline-hold.js` `computeBaselineHold()` + `declaredFilesSince()` | approve (own + root baseline) |
| Which paths did git change, and is one behavioral in the right frame? | `lib/git-frame.js` `gitDiffNames()` / `gitPorcelainPaths()` (`-z`) + `isBehavioralInFrame()` / `isAitriStateInFrame()` (+ `toPipelinePath()` for emitted paths) | reconcile `gitChangedFiles` / `uncommittedBehavioralChanges`, snapshot `detectUncountedChanges` / `captureVerifyRef` / `verifyRefFreshness`, bug `gitDiffFiles` (ADR-085 Add.1) |
| Results file bound to its run? (`bound`/`mismatch`/`no-stamp`/`missing-file`) | `lib/state.js` `verifyResultsBinding()` | snapshot/health, validate, status, phase5 (ADR-069) |
| What is the operator's next step? | `lib/snapshot.js` `topNextAction()` (over `buildProjectSnapshot().nextActions`) | verify-run gate, verify-complete gate, approve gate (UX-PRO-0707) |
| Did the root run prove a sealed feature's tests at HEAD? | `lib/pipelines-observed.js` `buildPipelinesObserved()` (writes the record) + `lib/snapshot.js` `applyRootCoverage()` / `normalizeObservation()` (reads it; every ambiguity → uncovered) | the priority-5 stale rung, the `covered by root @<ref>` suffix in status/resume (ADR-093) |
| In what order were features created (the `#N`)? | `lib/snapshot.js` `proposalOrder()` via `lib/features-index.js` `creationOrdinals()` | status Features render, `features/INDEX.md`, the ladder's work-rung order (ADR-089) |
| Is color on? / how is an ANSI code emitted? | `lib/format.js` `useColor()` / `sgr()` | help.js today; every future emitter (pinned by `test/format-pin.test.js`) |

A *general* mechanical detector of semantic re-implementation is not buildable; the real catch is the
**independent adversarial pass on changes** (it is what surfaced AUDIT-0629-E/F). This registry + the
per-predicate tests lock the known ones. A new predicate that two gates/commands must agree on belongs
here, defined once.

---

## 5-Phase Pipeline

| Phase | Persona | Artifact | Inputs |
| :--- | :--- | :--- | :--- |
| 1 | Product Manager | `01_REQUIREMENTS.json` | `IDEA.md` |
| 2 | Software Architect | `02_SYSTEM_DESIGN.md` | `IDEA.md`, `01_REQUIREMENTS.json` |
| 3 | QA Engineer | `03_TEST_CASES.json` | `01_REQUIREMENTS.json`, `02_SYSTEM_DESIGN.md` |
| 4 | Full-Stack Developer | `04_BUILD_REPORT.json` + `src/` | `01`, `02` (head 120), `03` |
| ✦ | Agent | `04_TEST_RESULTS.json` | — (runs real test suite) |
| 5 | DevOps Engineer | `05_TRACEABILITY.json` + Docker | `01`, `02`, `04`, `04_TEST_RESULTS` |

---

## Context Drift Mitigation Strategy

- `extractContext()` per phase: passes only the fields the next agent needs
- Phase 2 → Phase 3: `head(sdd, 160)` — architecture + API, skips risk/deploy
- Phase 2 → Phase 4: passes the **full** system design (the rc.28 audit found `head()` truncation dropped sections the Dev needs — full design now)
- Context assets (`idea_context/` / `feature_context/`) surface only in the **spec-definition** phases (discovery, requirements, ux, architecture, tests), never in build/deploy/review (rc.39) — bounds staleness. At the **grounding/design** phases (discovery, requirements, ux) readable text is **injected in full** (capped per-file + per-briefing) so the agent cannot silently skip provided definitions, and images / oversized text get a loud "OPEN each" pointer instead of a bare path (ADR-066); phases 2–3 keep the lighter path listing (they build on approved artifacts)
- JSON artifacts: only relevant fields extracted (~40-60% token savings)
- Each phase runs in a clean context — no accumulated history

---

## Standards channels (who owns which quality bar)

Three channels feed standards into briefings; each owns a distinct layer, and the
authority ladder is **product-approved artifacts > project best-practices override >
global best-practices defaults**:

- **Phase templates** (`templates/phases/`) own PROCESS plus any standard a gate
  enforces mechanically (e.g. measurable-AC rules backed by `complete 1`). Gated
  standards live with their gate and are NOT overridable.
- **Best-practices** (`templates/best-practices/{architecture,testing,development,ux}.md`)
  own judgment-level standards — the quality bar that is not mechanically checkable.
  This is the ONE overridable channel: resolution is scope-local `best-practices/` →
  the owning project's `best-practices/` (features inherit the project override —
  BP-SYSTEM-0722) → global template. Files are injected verbatim into briefings
  (uncapped) — keep overrides lean.
- **G1/G2 injection** (ADR-080) carries THIS product's specifics (design tokens,
  component inventory, system architecture) from hashed approved root artifacts into
  feature briefings — product truth, freshness-labeled, never overridable by a file.

A CONVENTIONS registry (a fourth, append-without-invalidate channel) is deliberately
deferred with a recorded trigger — see ADR-080; do not re-design it ad hoc.

---

## Command surface & dev process — live sources, not duplicated here

Intentionally NOT inventoried in this anchor — they change every release and would rot. Read them at the source:
- **Command surface / flow** → `aitri help` (authoritative, always current).
- **Dev process · version-bump policy · release checklist · impact analysis** → `CLAUDE.md` (the *Working Method* + *Critical rules*).
- **What shipped, when** → `docs/CHANGELOG.md`.
- **What the data flow MUST uphold** (per-phase inputs + how, gates, mechanical-vs-honor-system ceiling) → `docs/FLOW_INVARIANTS.md`. This anchor is *descriptive* (what Aitri is); FLOW_INVARIANTS is *normative* (what the flow must uphold) — the reference conformance audits validate against. Keep it current in the same commit as any change to phase inputs, an `extract*` transform, the intake/injection policy, or a gate.

This doc keeps only the durable architecture (above) + the non-negotiable rejections (below). `ARCHITECTURE.md`, `DECISIONS.md`, and `FLOW_INVARIANTS.md` are committed team artifacts at `docs/`; the rest of the dev working notes are kept local to the maintainer.

---

## Discarded Decisions (do not reintroduce without an ADR)

| Decision | Reason discarded |
| :--- | :--- |
| MCP server | Not portable across agents — breaks model-agnostic principle |
| Claude Code Skill | Same problem — only works with Claude Code |
| Internal API calls | Aitri must not depend on any specific model |
| Interactive prompts as the default interface | Breaks CI/CD and pipe compatibility — the routine flow stays pipe-safe; the deliberate isTTY human gates (see Design Principles) are the exception, not the interface |
| External dependencies | Any dep is a failure vector for global install |
| In-memory state | Breaks reproducibility across sessions |
| Rename artifacts to industry acronyms (`01_PRD.json`, `02_SDD.md`) | Clear descriptive names read more modern than IEEE/waterfall acronyms; homologation is only partial (04/05 have no industry equivalent). Shipped the homologation *display* layer instead (ADR-042 Phase 3) |
| `idea/`-as-unit folder (root project inside an `idea/` sibling of `features/`) | REJECTED in ADR-049 (symmetry paradox + `idea/` name collision with the legacy assets folder). Superseded by the **contained layout** that DID ship (rc.76): `aitri/` container with `product/` + `features/` units — containment was the real goal, not unit symmetry |
| Hard gate on provenance `source` / a 2nd honor-system confirmation gate | A gate an agent can satisfy by fabricating a string is theater; provenance source is a WARNING + approve visibility, not a block (ADR-043) |
