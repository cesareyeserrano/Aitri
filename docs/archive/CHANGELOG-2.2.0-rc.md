# Aitri — Changelog archive: the 2.2.0 canary line (2.2.0-rc.1 … rc.35)

> Archived 2026-12-22 from `docs/CHANGELOG.md` (WORKPLAN-1215 docs growth, owner GO). Entries are verbatim;
> only relative link targets were re-pointed for this folder. The live file keeps the current release line.

---

## [2.2.0-rc.35] — 2026-12-19 — the approve prompt says in one to three lines what is being approved, and whether it went through; a feature stops asking for a reconcile that cannot clear (APPROVE-READ-1218, FEATURE-BASELINE-1218) — canary

Both found by the T-Ledger field validation of rc.24–rc.34. The owner approved four phases without reading the ~80-line screens, and later could not tell whether the last approval had been run.

- **`IN SHORT`, right above the y/N (and in agent mode, for the relay).** What changed since the last approval, with the replaced words (`"Password updated" → "Password changed" ×3`); or that nothing changed, with the requirement delta; or the size of a first approval. Then what deserves a look (assumed inputs, needs left out of scope, technical debt, an assumed release version), and what `y` does. It says when the diff starts at the last commit and misses earlier changes, when a fragment is only part of the change, and when there is no approved version to compare with. Facts only, no gate (ADR-098, ADR-099); the full screen above it is unchanged.
- **A terminal approval ends with `✅ DONE — your approval of <phase> is saved`**; a cancelled one says nothing was saved.
- **Approving an already approved, unchanged phase says `ALREADY APPROVED` and names what a second `y` resets, the test verification included.** It always reset them; the screen never said so before the prompt.
- **`aitri feature status` no longer reports "N files changed outside pipeline — run: aitri reconcile" from the feature's own baseline.** No command moves that baseline, so the notice was permanent (659 files in the field). The root, whose frame sees every file a feature touches, reports drift as before. `approve build` on a feature drops the matching notice, except for undeclared files kept inside the feature's own folder under `aitri/`: the root does not look there, so they are named with what to do (declare them).
- **The re-confirmation note no longer says "Requirements unchanged" when it only compared FRs** (an edited NFR passed unmentioned), nor "none modified" when the stored snapshot holds ids only.

## [2.2.0-rc.34] — 2026-12-17 — the amend route works on projects sealed before rc.29, and root drift is measured against the feature that owns it (FIELD-REHEARSAL-1217) — canary

Found by rehearsing the rc.24–rc.33 field validation on a throwaway clone of a real project with 33 sealed features. The unit fixtures seeded `lastApprovedHashes` by hand, so they never saw a project that predates it.

- **An edited artifact was approved with no diff (defect, rc.29/rc.30).** Phases approved before rc.29 have no `lastApprovedHashes`, and the cascade deleted their only approved hash. On the first amend of any already-sealed pipeline, `complete`/`approve` said nothing: no `RE-APPROVAL` diff for edited test cases, no `RE-CONFIRMATION` for untouched phases. `cascadeInvalidate` now carries the approved hash over for phases still approved at that moment. A pipeline already cascaded by an older version cannot be recovered.
- **The impact block missed feature specs (defect, rc.31).** Feature code lives in the root's tree, but the root `reconcile` looked ids and texts up in the root's spec only. It reported a text promised by a feature as appearing in no spec, and that feature's FRs and TCs as unknown. It now reads every feature's 01/UX/03, labels each id with the pipeline that declares it, and keeps every owner of a shared id.
- **Feature `verify-complete` told the agent to re-derive phase 5 (`run-phase 5`) when the cascade-reset traceability artifact was byte-identical to its last approval.** `status` already routed it to `complete deploy`; verify-complete now does too.
- **`approve build` on a feature printed `aitri feature reconcile <name>`, which does not exist.** It now says that no command moves a feature's own baseline and sends classification to the root `aitri reconcile`, never to the root's ungated `--init`.

## [2.2.0-rc.33] — 2026-12-17 — the sentences that narrow a product reach the human where they are approved: `approve 4` prints every technical-debt entry's own words, `approve discovery` shows the seed's success criteria beside the discovery's, `approve 1` lists the criteria next to the coverage_map, the audit puts the client's words above the discovery's restatement, and a spec literal that left a TEST file is named in the reconcile impact block; a success-metric gate and a per-test-file diverge label are rejected on measurement (WORKPLAN-1215 C2 / FB-LAB-1209 S2 S3, lab 1 + lab 4) — canary

Track C2 (study + skeptic record: local `_TRACK-C2-1215.md`; ADR-100). The study proposed the Panorama's `complete 1` success-metric gate and a per-test-file `tests follow | diverge | no evidence` label. Both fell to measurement. **S2:** the success metric has no structured home (0/85 field 01_REQUIREMENTS carry one; the criteria are prose in `00_DISCOVERY ## Success Criteria`), so the gate would have been a presence check on a new declaration. And lab 1's narrowing did not happen at phase 1: the discovery had already restated the client's "visible oscillations" as "one local maximum within 1000 ticks", FR-014 carried the restatement faithfully, the real `audit requirements` signed it off (the template called the discovery "the client's intent"), and the decisive sentence was written in BUILD — `technical_debt[FR-014].reason: "sustained multi-cycle oscillation was not a requirement"` — where `approve 4` printed only `Technical debt: 3 substitutions`. **S3:** the per-file label was right on lab 4 and 0/12 precise on 40 commits of real history (common words, fixture ids, cross-file moves); rc.31's aggregate already carried the literals.

- **`approve 4` prints each `technical_debt` entry** — `FR-014 — <substitution>  (<reason>)`, truncated, 12 max — after the count line; a reason-only entry (the reserved `SEC-GATE` record) prints its reason; a malformed entry (null, a string) is dropped instead of crashing the count line, as it did before. The decision that narrows a requirement is now read at the gate that approves it.
- **`approve discovery` prints the seed brief's `## Success Criteria` items beside the discovery's** ("the client's words win over a restatement"); the seed is still on disk until approve 1. **`approve 1` lists the criteria** — from the discovery, else the seed on disk, else the seed as absorbed into `original_brief` (every re-approval: the seed is archived at the first approve 1) — with the coverage_map's size and out_of_scope count; the human checks each criterion has a disposition. Wrapped items and indented sub-bullets are joined into their criterion (a criterion cut at the wrap read inverted in a field file), checkboxes stripped, fenced examples ignored, 12 shown with the true total and `… N more`. Nothing is matched by heuristic: measured word-overlap was ≈ 1-in-3 precise and 100 % false on a pipeline whose criteria are NFRs. `lib/requirements.js#successCriteriaItems` / `markdownSection` (anchored heading, list items, emphasis stripped).
- **`audit requirements`:** the discovery is labelled a restatement; a new protocol step lists every success criterion as the client stated it, the discovery's version, and the FR that carries it — any quantification or qualifier the client did not state is a finding even when the need reads COVERED. **`requirements.md`:** every success criterion is a `need` in `coverage_map`, carried as stated; a later narrowing goes in `technical_debt`, where approve 4 prints it.
- **Impact block:** a `−` literal hit names the test file(s) it left (`— left test file(s): tests/e2e.test.js`); cancellation stays whole-diff so a cross-file move is never a hit. **`reconcile.md` Step 1:** such a file cannot be classified `refactor` unless the spec was amended first — say where. No label, no gate (ADR-098 grounds; `baseline-hold.js` already lets `approve 4` advance over `test_files`).
- **Rejected (ADR-100):** a `complete 1` success-metric gate · a structured `success_criteria[]` with FR ids (a presence field the lab-1 agent would have filled correctly) · the per-test-file `diverge` label · a `diverge` refusal at `--resolve` · CONVENTIONS registry / `open_questions[]` (ADR-080 deferral stands; re-triggers named).

## [2.2.0-rc.32] — 2026-12-16 — approval history stops evaporating and the approve event says how it was run: `approved`/`rejected` events survive the 20-cap, `approved` carries `interactive` + `agent` (transport, never "pending"), `approve 5` states the transport of every approval on record, `detectAgent` reads the variables Claude Code actually exports, `audit plan` asks for a reproduction before a finding becomes a bug; the per-approval provenance record, the piggy-back confirmation, `--by/--delegated-by`, the `Reviewer:` parse and the independence gate are REJECTED with grounds (WORKPLAN-1215 B1 / FB-APPROVAL-FATIGUE-0914, FB-LAB-1209 S1 S4 D9) — canary

Track B went through a three-seat panel (study + record: local `_TRACK-B-1215.md`; ADR-099). The study's own position — a per-phase `approvals` record with `mode: tty|agent` and a "pending human confirmation" count discharged by a `y` at the next TTY gate — was KILLED on a verified fact: the sanctioned route is *human confirms in chat → agent runs `approve` as a non-TTY call* (`AGENTS.md`), so `mode: agent` would have marked every approval in 41/41 field pipelines as unconfirmed, forever; a PTY agent would read `tty`. isTTY measures transport, not review. What survives is the honest subset.

- **Approval-class events are retained.** `EVENT_CAP = 20` evicted `approved` events first — 0 left in 3 of 4 mature consumer roots, while verify/reconcile churn filled the log. The flat cap now bounds the OTHER events; `approved`/`rejected` keep their own ceiling (60). The `approved` event already carries `afterDrift`/`afterEdit`/`via`/`version` — retained, it is the approval TIMELINE (every approval granted, including ones a later cascade superseded — a log, not a state), with no new field. Readers today: a human reading `.aitri` or `git log -p -- .aitri`; Hub slices the last 20 events and would have to lift that slice to show older approvals; `status`'s own fallbacks now read only phases still approved. Time order preserved; tail readers unaffected. `adopt --upgrade`'s phase inference ignores approval events (a retained approval for a reset phase is evidence of a reset, not of completion).
- **`approved` carries `interactive` and `agent`.** Whether the call's stdin was a TTY, and `detectAgent()`'s label. Stated in SCHEMA.md as a transport fact with both ceilings (ADR-040); nothing derives "pending" from it.
- **`approve 5` prints one transport line** — `Approvals on record: N interactive · M non-interactive (agent: …) · K before transport was recorded — how each approve was run (transport), not evidence of review.` A fact at the final gate, never a nag.
- **`detectAgent` fixed (verified defect).** It read `CLAUDE_CODE`/`CLAUDE_CODE_ENTRY`; Claude Code exports `CLAUDECODE` and `CLAUDE_CODE_ENTRYPOINT` → `unknown` in 41/41 field pipelines. Exact harness names only (a `GEMINI_API_KEY` in a Claude Code session is a credential, not a driver — pinned); legacy names kept.
- **`audit plan` step 2: reproduce before you file** — a finding nobody reproduced is filed as an observation marked `not reproduced`, never as a bug.
- **Rejected, with grounds (ADR-099):** per-approval `approvals` record + confirmation question (wrong in both directions; the batch `y` ADR-098 rejected; a withdrawal rule at three sites for a field with no honest semantics) · `--by` / `--delegated-by` (`git log -p -- .aitri` already carries author, date and signature; an OS account is the human's even when a PTY agent typed) · `Reviewer:` parse and an independence gate (0 `04_CODE_REVIEW.md` in 83 field pipelines — the review phase has never run in a consumer; re-trigger: the first one) · per-phase `humanApprovalPhases` (blocked on Track A owner input + data) · a phase-5 provenance injection (`05_TRACEABILITY` never claimed human review).

## [2.2.0-rc.31] — 2026-12-16 — the human and the agent route drift from the same measured facts: `reconcile --resolve` and the reconcile briefing open with an advisory `Impact (mechanical)` block — size, FRs the touched traces name (with how blind the scan is), TCs the touched markers name, changed string literals the spec still promises, the FR delta since the phase-4 requirements snapshot, verify freshness (WORKPLAN-1215 A2 / FB-SCOPE-CHANGE-0914, FB-LAB-1209 lab 3) — canary

Second and last slice of Track A2 (ADR-098 decision 1: impact is SHOWN, size is never DECIDED on). The panel killed a blocking spec-literal gate at `--resolve` (bypassed by `approve 4` + a build-report note; false-positive-prone on real code) and kept the facts as advisory — this is them.

- **`lib/change-impact.js` (new, read-only).** One module computes the facts for the files reconcile detected, from the same frame (`baseRef..HEAD`, pipeline-relative, `git-frame.js`): **size** (files, +/− lines via numstat, new files, test files touched — declared `test_files` first, then common test-path shapes); **FRs traced** — ids named on `@aitri-trace` lines of the touched NON-test files, with the ratio of touched source files that carry any trace (an untraced file is a file the scan cannot see into — the ratio says how blind the fact is; ids not in 01_REQUIREMENTS are listed apart, never dropped); **TCs touched** — `@aitri-tc` markers in the touched test files through the canonical TC grammar, mapped to FRs via 03_TEST_CASES (`requirement_id` / `frs[]`); **literal hits** — string literals (≥ 6 chars) removed or added by the diff, a literal both removed and added cancels (a move), checked verbatim against the spec's PROSE — the string VALUES of 01_REQUIREMENTS / 03_TEST_CASES (a JSON key or type name such as `priority` or `string` leaving the code is never a hit) and the UX markdown — a REMOVED hit is a text the spec still carries that left the code, listed as a place to look, not a verdict; **FR delta** since the phase-4 requirements snapshot (`requirements.js#frDeltaSince`, the rc.30 reader); **verify** freshness as `verifyRefFreshness` reports it. Pinned read-only: imports no writer (`state.js`, commands) — the hasher is passed in; no fs writer, no mutating git verb; `.aitri` byte-identical after a run. Honest by construction: an mtime baseline says line counts and literals are *unavailable* (not zero); a file list git matched nothing against says *not measured* (the adversarial pass caught a subdir pipeline where re-prefixed pathspecs matched nothing and every fact printed as a measured zero — files are now passed exactly as detection emitted them); unreadable files are counted apart from untraced ones; the 200-file literal cap names itself; no snapshot says so; a malformed artifact degrades the fact instead of crashing the briefing.
- **Shown on both sides of the same decision.** The `--resolve` TTY screen prints the block between the file list and the confirmation text; the briefing opens with `## Impact (mechanical)` above the diffs so the agent classifies from the facts the human will see. The block ends with "these facts are measured, not judged — they inform the routing; they do not make it". No gate reads them.
- Out, with grounds, in ADR-098: a blocking literal gate, size classes, `approve --reconfirm`.

## [2.2.0-rc.30] — 2026-12-16 — the amend route is safe and taught: the deploy phase cannot be completed or approved unverified, a cascade-reset artifact that changed shows its diff, a byte-identical re-approval shows the FR delta, and `complete` on a sealed root is gated like `run-phase` (WORKPLAN-1215 A2 / FB-SCOPE-CHANGE-0914, FB-LAB-1209 lab 3) — canary

Track A2 went through a three-seat panel (study + record: local `_TRACK-A-1215.md`). The owner's centre — a MEASURED change weight — survives as facts shown on the existing gates; the size CLASS and the `approve --reconfirm` batch did not (the batch saves ≤ 1 keystroke once the ordering gate and `verify-run`'s phase-4 precondition are applied; a blocking literal gate is bypassed by `approve 4` + a report note). What shipped is what makes the in-place amend route — edit the spec occurrences, `complete` + `approve` each reset phase, verify at HEAD — safe to teach:
- **Phase 5 verify gate, one predicate (`lib/requirements.js#deployVerifyGate`).** `complete 5` and `approve 5` now refuse without `verifyPassed`, with `run-phase 5`'s message. Before, only `run-phase 5` checked; after a cascade the results binding read `no-stamp` and the validator accepted the stale `04_TEST_RESULTS.json`, so edit → `complete 5` → `approve 5` sealed a release on an unverified tree (found by all three panel seats). `complete 5 --check` stays a dry shape validation.
- **A cascade-reset artifact that comes back DIFFERENT is no longer approved blind.** The cascade deletes `artifactHashes[p]`, so `complete` had nothing to compare and left no marker. It now compares against `lastApprovedHashes[p]` and leaves `reapprovalPending[p]` with `cause: "cascade"`; `approve` prints `RE-APPROVAL — … was reset by an upstream change and DIFFERS from the version last approved` plus the diff. In-place edits carry `cause: "edit"`; a `run-phase` re-derivation leaves `cause: "rederive"` so the sanctioned route is NOT read as a hand edit (adversarial pass: without it every regenerated phase printed RE-APPROVAL + the whole diff and logged a false drift re-approval) — `approve` prints one informational line for it.
- **Informed re-confirmation.** Approving an artifact byte-identical to its last approval after an upstream change prints `RE-CONFIRMATION` with the FR delta since that approval (added / removed / modified ids — the same reader `run-phase` uses, now `lib/requirements.js#frDeltaSince`) and how often each modified id appears in the unchanged artifact (advisory, ADR-080). The `approved` event carries `via: "reconfirm"`; it is not a drift re-approval.
- **`complete` of an edited approved artifact on a SEALED root is gated like `run-phase`:** non-TTY refuses (names `feature init` and the human route), a TTY asks `y/N` naming the cascade; same predicate as run-phase's guard (discovery/review, whose cascades are empty, stay ungated on both paths); features and `--check` unchanged. The two paths performed the same cascade with only one guarded.
- **Ladder (C5b amendment):** a cascade-reset phase whose on-disk artifact is byte-identical to its last approved version is routed to `complete` (then `approve` shows the FR delta), not `run-phase`; a changed one keeps `run-phase`. `status --json` phases gain `identicalToLastApproved`.
- **Guidance:** AGENTS.md, `build.md`, `reconcile.md` teach two sanctioned routes for an `fr-change` — re-derive or amend in place — both ending at the same approvals and the same `verify-run` at HEAD.
- Tests: `test/a2-amend-route.test.js` (17 pins, three from the adversarial pass: the run-phase route is not read as a hand edit, an identical regeneration gets RE-CONFIRMATION, guard parity on discovery) + one rc.29 pin updated; two fixtures that approved phase 5 unverified corrected. ADR-098.

## [2.2.0-rc.29] — 2026-12-16 — the human stops re-approving blind: an in-place edit shows its diff at approve, and a cascade-reset artifact that came back unchanged says so (WORKPLAN-1215 A1 / FB-SCOPE-CHANGE-0914 gap, FB-LAB-1209 lab 3) — canary

The additive slice of Track A (proportional change). Two facts the pipeline computed and discarded, now kept in `.aitri` and said at the moment they matter. No gate changes.
- **Diff on the `complete` path.** An approved artifact edited in place and re-completed had its approval withdrawn and its hash RE-STAMPED by `complete`, so `approve` saw no drift and the human re-approved a changed artifact blind — the drift path showed a diff, this path showed nothing (field case T-Ledger `transferencias`, recorded under FB-SCOPE-CHANGE-0914; lab 3). `complete` now leaves `reapprovalPending[phase]`; `approve` prints `RE-APPROVAL — <artifact> was edited in place and re-completed` plus the bounded `git diff` (or, if the edit is already committed, how to see it) and clears the marker. `run-phase` re-derivation clears it too; a cascade clears it for the phases it resets.
- **"Unchanged since its last approval".** The cascade deletes `artifactHashes` for the reset phases, so nothing could tell a re-derived artifact that came back byte-identical (lab 3: the UX spec was re-approved identical, with no way to know) from one that changed. `lastApprovedHashes[phase]` is stamped at approve and survives the cascade; `complete` on a cascade-reset artifact whose hash equals it says so and names both exits (re-confirm with `approve`, or `run-phase` if the upstream change should have changed it). Information only — whether re-confirming is right stays the human's judgment (ADR-080); the ladder is unchanged (that is Track A2's panel).
- From the adversarial pass: a complete-path re-approval is recorded like a drift one (`driftReapprovals` entry `via: 'complete'`, event `afterEdit`) — before, consuming the marker left no trace while the drift path left two; the no-diff note distinguishes committed / untracked / no-git and shows the approved→current hashes; a revert to the approved content says "byte-identical" instead of "review what changed"; `rehash` stamps `lastApprovedHashes` too; agent-mode wording says the approval proceeds and the diff must be relayed. ADR-097 records the decision (and ADR-096 records rc.24's, which shipped without one).
- Tests: `test/a1-reapproval-visibility.test.js` (8 pins, through the CLI).

## [2.2.0-rc.28] — 2026-12-16 — the test plan stops lying about NFRs and acceptance criteria: NFR tests trace to the NFR, every declared criterion has a test before the plan completes, and NFRs appear in the coverage the deploy gate reads (WORKPLAN-1215 C1 / FB-LAB-1209 D3, D4, D6) — canary

Three defects from the five-lab study, all in the "validators check shape, not truth" class, each pinned by `test/c1-spec-truth.test.js`.
- **D3** — `complete 3` required `user_story_id` and `ac_id` on EVERY TC, NFR tests included; NFRs have no stories, so agents linked NFR TCs to unrelated stories to pass the gate (lab 1: four fake links in the traceability matrix). A TC whose target is an NFR (its `requirement_id`, or every id in `frs[]`) is now exempt from both; FR-targeted TCs are gated as before.
- **D4** — a declared acceptance criterion with no TC referencing it blocked only at `verify-complete` (`untested`, ADR-041), three phases after the plan was written (lab 5: eight commands to recover). `complete 3` now blocks on the same ids, after the invented-id check, with one shared predicate (`lib/requirements.js#untestedAcIds`) so the two gates cannot disagree. The gate is priority-blind, as the verify-complete one always was: every structured AC needs a TC whatever its FR's priority — the message says so and names the escape (remove the structured AC from a non-MUST story rather than invent a test). **Re-run impact, measured:** four sealed canary features (Cesar `ux-ui-upgrade`, `card-inline-retirement`, `ux-polish`; Ultron `network-monitoring`) carry a declared AC no TC references — sealed before the rc.49 AC gate existed, so verify-complete never caught them; a `complete 3` re-run there now refuses (and `adopt --upgrade` flags phase 3 as invalidated by gate evolution). T-Ledger: zero across 33 pipelines.
- **D6** — `fr_coverage` was FR-only, so a MUST NFR whose tests skipped was invisible at the deploy gate except through the rc.73 advisory re-derived from raw results. `verify-run` and the `tc verify` recompute now emit an entry per NFR **that at least one TC targets** (a zero-TC requirement reads `partial` in `buildFRCoverage` — a pre-existing mislabel that, emitted for every SHOULD NFR, would have made `complete 5` refuse ~30 sealed real pipelines on their next verify-run; the adversarial pass caught it). Phase 5's claim-vs-evidence join stays **FR-only** (one explicit filter in `phase5.js`): NFR evidence is advisory, as rc.73 decided — the export renderer still flags a MUST NFR with weak evidence. `verify-complete`'s MUST gate still blocks on MUST FRs only.
- **Measured, not built:** an AC→FR consistency check (does the TC's `ac_id` belong to a story of the TC's target FR?) would be the natural companion of the shared predicate — but a read-only scan of 64 real plans found 955 mismatches (agents reuse AC ids across FRs freely). That is a Track C finding (AC ids are decorative in practice), recorded in the plan; adding the check as a gate today would wall every consumer.

## [2.2.0-rc.27] — 2026-12-16 — the test-plan projection every briefing receives forwards what builder and reviewer act on; every briefing says what it weighs (WORKPLAN-1215 DV / FB-LAB-1209 P1-1, July D-2) — canary

The five-lab report blamed the token cost on the five on-disk rule copies; a copy costs tokens once. What enters context every turn is the briefing — and the briefings were ALREADY projections: `run-phase` applies the producer's `extractContext` to every consumed input (requirements → `extractRequirements`, test plan → `extractTestIndex`, since UPLAN-0703 C1), so neither the builder nor the reviewer ever received the raw 72 KB / 63 KB files. The first cut of this slice projected the review inputs a second time and measured its "win" against the disk file; the adversarial pass caught it (the review briefing had grown by 270 bytes). What ships is the real projection, fixed:
- **`extractTestIndex` forwards `frs`, `automation`, `manual_reason`, `downgraded_from`, `stub`** — fields `03_TEST_CASES.json` carries for exactly these readers (ARTIFACTS.md) that never reached them: a TC authored with `frs[]` arrived at the builder with no FR mapping at all; a `manual` TC arrived without its mark, so the builder could try to automate it; the reviewer could not tell a justified manual test from skipped automation nor see an automation downgrade or an adoption stub. Optional, omitted when absent — the projection does not grow for plans without them. `priority` stays (the reviewer's FAIL criterion names "critical TC"); steps/preconditions/test_data/notes stay out (QA-internal).
- **Build briefing lock** — `id (FRs)` without the title the Test Specs block already carries (the one duplication left after C8); a multi-FR TC rendered `(undefined)` before and now lists every FR.
- **One size line** — every `run-phase` prints `[aitri] briefing: N KB — inputs as injected: …` on stderr, so the operator sees what weighs the briefing. Measured: on a small fixture the build briefing is 34 KB with 3 KB of inputs — the template + persona text is ~31 KB of every build briefing; on a 59-TC real plan the artifacts dominate. Both levers are now visible; neither is cut here (template layering is a study with a measured trigger; scope is Track A).
- Doctrine recorded where it was wrong: the builder implements from given/when/then, not from `steps` (FLOW_INVARIANTS.md already said so); design and UX are never truncated for anyone.
- Tests: `test/dv-briefing-projection.test.js` composes the REAL flow (`extractContext` → `buildBriefing`) — the earlier cut's tests had pinned a path production never takes.

## [2.2.0-rc.26] — 2026-12-16 — the lab defects that lived in text: templates stop dictating what the gates reject, imperatives become conditional, CLI text tells the truth, and agents learn how to merge parallel branches (WORKPLAN-1215 D-batch text / FB-LAB-1209, MULTI-TEAM M4b) — canary

The prompts/text half of the lab batch. Each row pinned by `test/d-batch-text.test.js` (M4b in `test/agent-instructions.test.js`).
- **D2** — the discovery template told agents to write `supersedes IDEA.md §X`, the exact line `approve 1` then refuses because it archives the seed (lab 5: two rejects, five commands, twice). It now says "the seed brief" and why; `complete discovery` / `complete ux` warn about a seed-file citation in THAT artifact (only while the seed file exists, scope-aware command) where the fix is one edit — the gate itself stays at `approve 1`.
- **D10** — `feature status <name>` printed root-shaped commands (an agent copying `aitri complete 3` acted on the root pipeline, lab 3) → the next actions AND the phase table's `Run:` label are rescoped (`lib/commands/status.js#rescopeCommand`; `audit` deliberately excluded — the P9 rung is the root code audit, which feature scope refuses — and project-level commands such as `reconcile`/`resume` are left as they are); `approve review` after Phase 5 approved sent the agent back into `run-phase deploy` → routes to `status`; `help` said the review phase is "run via `aitri review`" (that is the cross-artifact check) → names the phase commands and the distinction; `feature audit <name> requirements` listed (the only audit at feature scope); the skipped-TC label "no marker detected" now says what to do.
- **D11** — the `@aitri-trace` rule required traces in source AND forbade them in served assets with no way out when the source IS the asset and there is no build step (lab 5) → the no-build case is named: traces in test names / `@aitri-tc` markers + a sidecar map, recorded in the build report (template + developer persona).
- **D12** — "Always define Design Tokens — every product has a visual layer", "every component must have loading/error/empty/disabled" and "Never implement UX as plain functional HTML" were unconditional (lab 2: a spec that forbade styling) → conditional on the product having a visual layer / on a UX spec existing. The exemption keeps the `## Design Tokens` heading `complete ux` requires and writes `Not applicable — per <NFR-id or quoted constraint>` under it — silence about visuals is not an exemption (the first cut said "write the line and stop", which the validator would have refused: the D2 class, caught by the adversarial pass). Principle 4: conditional, never imperative.
- **deploy.md** — a constraint the client imposed is a decision recorded in the requirements, not technical debt: do not log it as debt or downgrade a covered FR to `partial` for honouring it (lab 2 shipped a conformant product as `partial`).
- **M4b (MULTI-TEAM)** — `templates/AGENTS.md` gains the parallel-branch merge guidance the 2026-08 study designed and rc.7 (ADR-085) unblocked: feature dirs merge clean; the root `.aitri` MAY conflict only when both branches ran root-scope state-writing commands (the study retracted "guaranteed conflict" — feature work alone does not touch it) and is hand-resolved (never `--ours`/`--theirs` blindly, never reset; drift on the other branch's artifacts is a fail-safe — re-approve after review, never `rehash` it away); the verify verdict is stale at the merged HEAD by definition (re-run verify there); `reconcile` lists the other branch's work only on the machine that merged (a fresh checkout auto-stamps at HEAD — there verify-run is the only honesty mechanism); bugs/backlog go to feature scope during feature work (root appends collide on ids).

## [2.2.0-rc.25] — 2026-12-16 — six small defects from the five-lab study, logic half: manual mark yields to runner evidence, blocked discovery reaches the ladder, drift re-approvals outlive the event cap, security-audit freshness by content hash, alien failing TC named, flag values that look like flags fail closed (WORKPLAN-1215 D-batch / FB-LAB-1209) — canary

Each row is a defect reproduced in the labs or in the code and pinned by `test/d-batch-logic.test.js`.
- **D5** — a TC the plan still marks `automation: manual` whose id the RUNNER reported as **pass or fail** is credited from the runner (evidence, not attestation) and `verify-run` tells the operator to fix the plan's `automation` field. Before, the manual mark won and only a 3→4 cascade could clear it (lab 5). Guards from the adversarial pass: a runner `skip` (a `test.skip('TC-… manual QA')` placeholder) keeps the TC manual so `tc verify` still accepts it; an id another pipeline also plans NEVER credits a manual TC (the collision check now covers manual ids — before, a sibling's passing test could have credited it silently); a fresh runner `fail` on a now-automated TC is not overwritten by an earlier manual pass (`downgraded_from` records the attestation).
- **D13** — `Handoff decision: blocked` in 00_DISCOVERY.md now reaches `status`/`resume`: the top action is "re-validate discovery — waiting on the client", Phase 1 is not proposed (lab 5 saw `run-phase requirements` over a blocked discovery). Only before any core phase is approved — discovery is advisory, and once the human chose to proceed the rung must not hijack the pipeline. **D7** — the `Evidence gaps:` bullet block is reported whole; one parser (`parseDiscoveryConfidence`: `##`/`###`, CRLF, stops at `---`) for the validator and the snapshot.
- **D9** — re-approvals after drift are a first-class `.aitri#driftReapprovals` record (one entry per phase, the latest; cap 50) instead of being derived from the 20-event log that forgot them after one cycle (lab 3). A cascade that re-opens a phase prunes its entry — the warning describes the artifact that was approved, not the one about to be re-derived. Fallback to events for older projects.
- **D8 / July D-10** — `audit security` stamps `securityAuditReqHash`; `resume` judges freshness by hash + report presence, not by file mtime (a clone/checkout re-fired the nudge — the same bug rc.154 fixed for the requirements audit). A hash that matches with no `AUDIT_REPORT.md` on disk says so ("report missing — re-run and keep it") instead of claiming the requirements changed. Stamp semantics unchanged and stated: written at invocation.
- **D14** — the failing-TC refusal names a pipeline that also plans the same id (`↳ also planned by feature X`, ADR-092 collision), so the operator knows where the failure may belong. Gate unchanged (ADR-095 — a red run is red; no feature seals on its own TCs).
- **FLAG** — one flag reader, `lib/flags.js#makeFlagValue`, replaces the four that had drifted apart (dispatcher, `feature`, `bug`, `review`): `--flag=value` accepted everywhere (the feature-scope parser used to reject it); a space-form value that itself starts with `--` is treated as missing and named on stderr ("looks like a flag; use --x=…") instead of silently re-routing the next lookup (`backlog add --problem "--files" --files …` wrote the wrong field — hazard recorded at rc.13, now closed). The stderr note matters for optional flags such as `run-phase --feedback`, where silence would have meant a phase re-run without the feedback.
- Not in this batch, recorded: `tc verify --notes` was already mandatory (lab item moot); "once-per-state" verify nudges stay open (needs a per-machine field — evidence-gated); the prompts/text half (D2, D10, D11, D12, M4b, deploy.md) ships as rc.26.

## [2.2.0-rc.24] — 2026-12-16 — approving build seals the files the build report declares, not every commit since the last baseline (WORKPLAN-1215 D1 / FB-LAB-1209) — canary

`approve 4` stamped the reconcile baseline `resolved @ HEAD` unconditionally, so any committed off-pipeline file since the previous baseline — listed as pending by `reconcile` or never reconciled at all — was silently baselined, past every gate `reconcile --resolve` exists for (TTY confirmation, verdict at HEAD, blocking bugs, clean tree). Labs 1/2 of the five-lab study reproduced it; lab 2 also paid seven extra commands because the build's own files, committed after approve, read as drift.
- `approve 4` advances the baseline only when every committed behavioral file since `baseRef` is declared in `04_BUILD_REPORT.json` (`files_created`/`files_modified`/`test_files`; exact or path-suffix match). Otherwise the baseline — status and `pendingFiles` included — is left where it was, the undeclared files are named with the `reconcile` route, and the `approved` event carries `baselineHeld`. The approval itself is still recorded. Same rule for the ROOT baseline on a feature `approve 4`. No prior git baseline (first approval, fresh clone, mtime project) → stamped as before. Honest ceiling: the declaration is the agent's claim — a laundered file now has to appear in the artifact the human approves instead of vanishing in a side effect.
- **The cascade keeps the baseline.** `cascadeInvalidate` deleted `reconcileState` whenever phase 4/5 was downstream, so every re-derivation of build (the sanctioned route for an `fr-change`/`new-feature` found by `reconcile`) handed the next `approve 4` a blank slate and the hold never fired — the adversarial pass reproduced the full laundering sequence (pending → `complete 4` → `approve 4` → resolved@HEAD) against the first cut. The baseline is a fact about the code, not the artifact chain; it now survives the cascade and the sequence is pinned held.
- **Declarations are project-wide, time-bound and annotation-tolerant.** The hold compares drift against every build report **written since the baseline being judged** — the approving pipeline's and any sibling's whose report file changed after the baseline commit (root + features, discovered the way `status` discovers them). Two features with interleaved commits therefore cannot hold the root forever (the second approval counts the first's report), while a report the baseline already sealed vouches for nothing: re-approving a byte-identical report after an off-pipeline edit to a file it declared is held (second adversarial pass: with every report ever approved counted, T-Ledger had 80 of its 85 recently touched files "declared" by some past build). A path is read up to its ` (FR-…)` annotation (7 of 15 T-Ledger features annotate every entry). A bare basename never covers the tree, a longer declaration never covers a shorter drift path, a `dir/` declaration covers that directory only. Feature holds judge out-of-subtree paths in the root's frame, so root/sibling artifacts under a contained layout are not feature drift.
- **The ladder never proposes reconcile over an in-progress rebuild.** With the baseline surviving the cascade, the `reconcile`/`--resolve` rungs could sit above the build work and point at two commands that refuse in turn; they now emit only while phase 4 is approved.
- Ceiling, stated: non-git (mtime) projects have no committed-drift reader, so there `approve 4` still stamps unconditionally; and a declaration is the agent's claim, now on the artifact the human approves.
- Declared build files left uncommitted at approve time are named with a warning: the baseline is the committed HEAD, so they will read as drift at the next `reconcile` unless committed first (lab 2's seven commands).
- `reconcile --resolve` confirmation and `reconcile.md` Step 5 name the third legitimate class: a file declared in the approved build report. `AGENTS.md` says what `approve build` does and does not advance.
- Root-cause fix surfaced by the new reader: `isFeaturePipelineArtifact` matched `features/<n>/.aitri` but not `.aitri.local`/`.aitri.lock`, so a feature's per-machine state counted as project code in the root frame. One drift reader now (`git-frame.js#changedBehavioralFiles`) shared by reconcile and approve.
- `reconcile --init` is named for what it is on the unreachable-baseline path: a gate-free re-baseline — review the changes since the lost baseline by hand first. The build checklist (agent DoD + Human Review) gains the inverse check: every file the build touched is listed.
- Tests: `test/approve-baseline-hold.test.js` (10 pins incl. the laundering sequence, annotated paths, sibling-feature root hold + release, `.aitri.local` through the shared reader), cascade pins flipped to "keeps the baseline" in `test/commands/reconcile.test.js`, `test/layout.test.js` filter pin; `test/commands/approve.test.js` sequential-feature case now declares its file.

## [2.2.0-rc.23] — 2026-09-28 — the FR delta hint names an FR that changed but kept its id: `~ modified: FR-x` on a cascaded re-derivation (FB-SCOPE-CHANGE-0914 Cause C) — canary

Advisory hint + one additive `.aitri` field; no gate changed.

**The defect (verified, field).** When an upstream requirements change cascades a phase, `run-phase`
diffs the current FR *id set* against `frSnapshots` and names what was added or removed. An FR
whose text, priority or acceptance criteria changed but kept its id produced NO hint — exactly the
"changed my mind" case (T-Ledger `transferencias`: one string inside a kept FR; the re-derivation
went in blind and carried the old wording over).

- **`.aitri#frContentSnapshots[phase] = { FR-id: hash }`** (additive; `frSnapshots` is a public
  `array<string>` and could not change element type). Written by `approve` of a downstream phase
  next to `frSnapshots`. The hash covers the FR object **and** every user story linked to it by
  `requirement_id` — acceptance criteria live there (phase1.js), so a criterion change counts.
  Canonical key order: a re-serialized file does not read as "every FR modified".
- **`run-phase`:** the hint gains `~ modified: FR-x  (text, priority or acceptance criteria changed
  — re-derive its coverage, do not carry it over)` and now fires on modified alone. A phase approved
  before rc.23 has no content snapshot → id-only hint, never a false "modified".
- **Order-independent (adversarial pass):** stories and acceptance criteria are sorted by id inside
  the hash — the agent re-emits the whole file and their order within an FR is unconstrained, so a
  reorder-only re-emit must not read as modified.
- **rc.22 follow-ups (same adversarial pass):** the gate-output sink now runs every stdout parser the
  runner path uses (generic, vitest, pytest, go, playwright — a coverage gate re-running a pytest or
  `go test -v` suite is now named too) and is keyed by gate index, so two gates with the same name
  no longer overwrite each other's ids. `templates/AGENTS.md` now says the delta hint names
  added/removed/modified FRs.
- **Docs:** `docs/integrations/SCHEMA.md` (row + shared-field list), integrations CHANGELOG.
- **Tests:** `test/commands/run-phase.test.js` — text change → `~ modified`; AC change under the
  FR's story → modified; key-order-only re-serialization → no hint; story/AC reorder → no hint; no
  content snapshot → no "modified". `test/commands/approve.test.js` — the companion snapshot is written.

## [2.2.0-rc.22] — 2026-09-28 — verify-run names the work it did twice: a gate whose output repeats TC ids the auto-run or the runner already credited gets a duplicate-work advisory with both durations; the double-execution nudge recognises a gate named `e2e` and no longer tells you to keep it (DUP-WORK-ADVISORY-0904) — canary

Advisory only — nothing blocks, nothing credited changes, no artifact field added.

**The defect.** Per verify-run in the field (T-Ledger, 22 pipelines) ~480 s, of which the e2e suite
ran twice (the Playwright auto-run + an `e2e` gate over the same suite) and the unit suite ran again
for a command-mode coverage gate — 77 % of every run, invisible in a pass/fail summary. The only
detector was the rc.171 nudge, which grepped the literal "playwright" in the gate name/command and
missed the common shape `{name:"e2e", command:"./e2e.sh"}`. Its advice ("do NOT just delete the
gate — a required gate blocks on ANY e2e failure") was true until rc.21 made the auto-run's exit
code block too; since then a gate running the same suite with the same config protects nothing.

- **Mechanical detection, not a heuristic:** `runQualityGates` accepts an optional sink and hands
  the caller the TC ids each gate's FULL output carried (the artifact keeps only the 600-char
  tail; nothing new is persisted). `verify-run` intersects them with what the auto-run credited
  and with what the runner credited, separately, and prints per gate:
  `⚠ duplicate work: gate "e2e" re-ran N TC(s) the Playwright auto-run already credited (auto-run
  166 s + gate 165 s = 76 % of this 433 s run)`, or the runner variant pointing at the threshold
  coverage form. A gate whose reporter prints no ids yields no line (no false positive by binary
  name — `npm run coverage` vs `npm run test:run` are both `npm`).
- **`hasPlaywrightGate`** also matches a gate NAMED `e2e` (bare word, name only — `eslint
  src/e2e/**` is not an e2e gate), so the nudge fires on the field shape.
- **Nudge rewritten for rc.21:** the auto-run's exit code now blocks like a required gate, so a
  same-suite/same-config gate adds no protection — delete it or point it at a different config or
  a scoped check; if kept, raise its `timeout_ms`.
- **Tests:** `test/dup-work-advisory.test.js` — name-token matching (and the lint-path
  non-match), the sink (ids delivered, row unchanged, no sink → unchanged), end to end: e2e
  duplicate advisory with durations + share and the nudge; runner duplicate advisory; silent
  gate → no line, no nudge for lint.

## [2.2.0-rc.21] — 2026-09-28 — a dispatch that exits non-zero is a red run, whatever the parsed TCs say: `verify-complete` refuses it, `verify-run` resets the seal, the ladder routes to `verify-run` (VERIFY-EXIT-GATE-0928, ADR-095) — canary

Gate change. No artifact or `.aitri` field changed shape; two existing fields
(`04_TEST_RESULTS.json#exit_code`, `#e2e_exit_code`) stop being informational.

**The defect.** `verify-run` keyed pass/fail on parsed TC ids and printed a note when the runner
(or the Playwright auto-run) exited non-zero with no parsed failure; `verify-complete` never read
either exit code. A test failing without a TC id in its title, a crash after the last test, a
setup/teardown/webServer error — all sealed and deployed. Field: T-Ledger, five seals on exit 1
with zero parsed failures (the latest two days before this release, on rc.19), twelve commits
carrying the signature, and a bug record stating the owner discards such runs by hand. "Aitri keys
on parsed TCs only" was never a decision: it descends from an rc.43 attribution whose "benign
skip" example does not hold (`node --test` exits 0 on skips). Every declared quality_gate was
already judged by its exit code (ADR-037); the test runner was the one dispatch that was not.

**The rule.** A numeric non-zero `exit_code` or `e2e_exit_code` while `summary.failed === 0` is a
red run. One predicate (`unexplainedRedExits`, `lib/state.js`), three readers, same document:
- **`verify-run`:** the Z1 reset also fires on a red exit (otherwise the sticky seal kept
  `deployable` and the ladder never entered the verify branch). The note becomes a ⚠ that says
  verify-complete will refuse. The results file is still written (diagnosis + bug prompt).
- **`verify-complete`:** refuses, after the failing-TC refusal and before the stub prompt — guarded
  by "no parsed failure", so a parsed failure keeps owning its exit and the stub acknowledgement
  path is untouched. Feature scope adds that the failure may belong to another pipeline when the
  feature's runner executes the whole suite.
- **Ladder (`status`/`resume`):** a red-green run routes to `verify-run` naming the exit, never
  into the refusal (rc.17's rule). **ADR-093 blanket:** a red root run covers no sibling
  (`root_run_red`).
- **Not applicable:** `exit_code: null` (all-manual) and an absent `e2e_exit_code` (killed e2e,
  already handled via `e2e_run`). **Exemption:** a threshold coverage gate row that reads `fail`
  explains the runner's exit — Aitri itself injected `--coverage`, and a runner-level threshold
  makes a green suite exit 1; that verdict belongs to the gate row (which honours `required`). The ad-hoc
  `--coverage-threshold` flag now writes the same row (`required: false`, `source: "flag"`) so the exemption
  covers both instrumentation paths (post-panel adversarial pass). Every red message also names "the
  runner's own threshold (coverage, lint-in-test)" as a cause, so the operator does not chase a phantom test.
- **No downgrade hatch.** The panel's kill seat showed every motivating case dissolves (coverage →
  the exemption; a sibling's failure → a real red; flaky teardown → a defect by rc.19's rules) and
  a declared hatch buys visibility, not prevention. ADR-095 records the trigger (a runner that is
  non-zero by design on a green suite) and the shape to build then (manifest `exit_code_policy`).
- **Upgrade residual:** a seal earned on a red run before rc.21 is not retroactively reset; the
  next `verify-run` resets it. A project with a chronically red runner blocks at its next
  `verify-complete` — that is the point.
- **Docs:** `docs/integrations/ARTIFACTS.md` (`exit_code`, `e2e_exit_code` no longer
  "informational, never a gate"), integrations CHANGELOG (semantic change, additive marker with the
  change in bold), `templates/AGENTS.md` (the rule, the exemption, "do not wrap the runner to force
  exit 0", the whole-suite feature note; line 195 no longer overstates), ARCHITECTURE row.
- **Tests:** `test/verify-exit-gate.test.js` (predicate incl. null/absent/failed-owns-it/coverage
  exemption; verify-run Z1 + note; verify-complete runner red, e2e red, feature wording, tc-verify
  laundering, all-manual untouched; ladder routes to verify-run and the seal rung is gone;
  `redExits` is not an enumerable status field), `test/verify-fanout.test.js` (`root_run_red`),
  `test/agent-instructions.test.js` (template clause).

## [2.2.0-rc.20] — 2026-09-28 — `reconcile` keeps a verify verdict that already certifies the drift, and `--resolve` checks the verdict's ref itself (FB-VERIFY-COST-0914 bucket C, ADR-094) — canary

Gate change in `aitri reconcile` / `reconcile --resolve` (git baselines only); one additive event
field, no schema type changed.

**The defect (two halves of one root).** (a) Entering `pending` cleared `verifyPassed`
unconditionally, assuming the verdict predated the off-pipeline commits. Since rc.15 the verdict
carries the commit it certified (`verifyRanRef`), so the assumption was checkable — and false in
the common order "commit the fix → `verify-run` → `verify-complete` → `reconcile` → `--resolve`":
every drifted file is committed and inside the certified HEAD, yet `--resolve` refused with
"verify has not passed for current code" and the operator re-ran `verify-complete` to get the
identical verdict back. Field: T-Ledger 14-sep, 15-sep, 28-sep-2026 (event log: `verify-complete`
15:58:05 → `reconcile-pending` 15:58:19 `verifyPassedCleared` → `verify-complete` 15:58:28); the
project kept a memory note prescribing a workaround order. (b) The mirror hole: `--resolve` gated on
the `verifyPassed` flag alone and never asked WHICH commit it certified. Set-level drift tracking
cannot see a later commit to an already-pending path (documented since rc.158 as needing "a
verify-time ref binding"), so a seal at H2 followed by another behavioral commit to the same file
resolved at H3 with a verdict that never saw H3. The binding has existed since rc.15; nothing read it
at the resolve.

**The fix.** One rule, read at both moments, the same rule `verify-complete` applies at the seal
(`verifyRefFreshness`, ADR-085 M1):
- **`reconcile` (transition into pending / drift growth):** keeps the verdict when it is `fresh`
  (no behavioral diff `verifyRanRef..HEAD`, tree clean at run time), printing `verify verdict kept`.
  Clears on `stale`, `unreachable`, `unbound` (pre-rc.15 seal), mtime baselines — the stale-proof
  protection the clear exists for is untouched. **`dirty` is cleared, not kept** (adversarial pass
  pre-commit): a dirty verdict tested HEAD plus uncommitted edits; revert them and HEAD's committed
  content was never under test while the tree reads clean.
- **`--resolve` gate 1 now checks the ref, not just the flag:** `stale` and `unreachable` refuse
  with the same doctrine as the seal; `dirty` refuses too — stricter than the seal on purpose,
  because a baseline stamp certifies committed content and a dirty run never tested HEAD as
  committed. `unbound` degrades to pre-rc.20 behavior. The refusal names the cause and the order:
  commit, `verify-run`, `verify-complete` at this HEAD, resolve.
- **Ladder (`status`/`resume`):** a pending root whose seal is `stale`/`unreachable`/`dirty` no
  longer gets the `reconcile --resolve` rung (it would refuse — the visible-deadlock class rc.17
  removed); stale/unreachable already have the P5 `verify-run` rung, and dirty now gets one at P4 with
  the commit-first reason (second adversarial pass, pre-commit). An unsealed pending root keeps the
  rung as before.
- **`.aitri` events (additive):** `reconcile-pending` carries `verifyPassedKept: true` when the
  verdict survived (never together with `verifyPassedCleared`). `docs/integrations/SCHEMA.md` updated.
- **`templates/AGENTS.md`:** the reconcile section no longer says detection always clears the
  verdict; either order works, and `--resolve` now says why when the verdict is not for HEAD.
- **Tests:** `test/reconcile-verify-kept.test.js` (11) — kept when bound to HEAD; cleared when bound
  to a pre-drift commit; cleared when unbound; kept on growth already inside the certified HEAD;
  dirty → cleared; `--resolve` refuses a kept verdict after a same-path commit (set unchanged,
  ref stale); `--resolve` refuses a dirty-sealed verdict on a now-clean tree; kept + fresh + clean
  → `--resolve` reaches the human TTY gate with no re-verify; ladder: stale seal → no `--resolve` rung, dirty seal → P4
  `verify-run` rung, fresh seal → `--resolve` rung.

## [2.2.0-rc.19] — 2026-09-15 — four test-craft rules, each from a defect that fired in a real project; the agent-instruction template gets its first content pins (TEST-CRAFT-0904) — canary

Briefing/instruction text only — no command, schema, gate or artifact changed. Consumer projects
pick it up on `adopt --upgrade`. Every rule below is a rule about **how tests are written**, and
each one traces to a concrete failure, not to a style preference.

**`templates/phases/tests.md` — three rules for Phase 3:**
- **A wall-clock budget asserted inside the suite measures the harness, not the code.** The same
  suite gets run again under coverage instrumentation, which multiplies elapsed time, so an
  "under N ms" assertion goes red on healthy code — intermittently, across every pipeline sharing
  that suite (field: a `required` gate flapping across 13 features + root). The damage is the
  reflex it produces: the budget gets raised until it stops firing, and then it can never catch
  the regression it existed for. The briefing now names two sound shapes instead — assert **work
  done** (operations, queries, allocations) rather than elapsed time, or keep the budget and have
  the instrumented pass skip it — and points a cross-pass performance commitment at a
  `quality_gates` entry, where it belongs.
- **A guard test that pins something to a commit must carry its own retirement instructions.** An
  anchor test ("this file has not changed since `<SHA>`") will one day fire for a legitimate
  reason, and at that moment the cheapest-looking move is to delete it — which is exactly the move
  it exists to prevent. Field: an agent proposed deleting one when an unrelated fix had to touch
  the guarded file. The rule: the failure message must state the legitimate resolution —
  re-anchor deliberately and record why in the same change; never delete, never comment out.
- **Teardown is not guaranteed — fixtures must survive a killed run.** A run cut short by a
  timeout, Ctrl-C or the OS never reaches `finally`/`afterEach`, so a fixture that plants inside
  the PROJECT tree leaves debris the next run reads as real (field: a planted secret that a
  scanner gate then reported as a genuine finding; a probe file the suite then collected as a
  genuine failing test — neither points back at the fixture that left it). Plant in a temp tree
  the test owns; where a tool under test must scan the project tree, use a marker name no human
  would write and **sweep at startup as well as in teardown** — the startup sweep is what recovers
  from the previous killed run.

**`templates/AGENTS.md` — one rule:**
- **Never run two `verify-run`s at once.** A single run dispatches strictly in series, and that is
  what keeps it interpretable. Two runs on one tree share its ports, its test database and its
  build output, and the failures that produces belong to neither run — they read as product
  defects, are not reproducible in isolation, and cost a full re-run to dismiss. Field: 9 kernel
  OOM events in 7 days from hand-overlapped runs, plus two bugs (shared test-DB accounts, a shared
  planted probe) that were caused by the overlap rather than by the product.

**New: `test/agent-instructions.test.js`.** `templates/AGENTS.md` is the highest-leverage prose in
the repo — it is written into every consumer project and tells other teams' agents what to do —
and nothing pinned its content: the existing tests only checked that the four agent files exist and
are identical, so any clause could be deleted in an edit with the whole suite green (rc.18's own
root-first rule shipped unpinned; it is pinned now). The new suite pins the clauses whose absence
would cause measurable damage, each with the damage named, and deliberately does **not** pin the
whole file — that would freeze prose and make every wording improvement a test failure.

It also corrects a wrong belief this repo held about that file: it is **not** copied byte-for-byte.
`writeAgentFiles` renders it (`render('AGENTS', layoutEmissionVars(config))`) so each project reads
its own layout paths, and `render()` blanks a key it was not given — so a mistyped or newly invented
`{{KEY}}` would ship a sentence with a hole in it to every consumer project, silently. The suite now
renders the template across three layouts (flat, contained, root-level artifacts) and fails on any
unresolved placeholder or blanked path.

Tests: 3 clause pins in `test/rendered-briefing.test.js` (the only detector these rhetorical rules
have), 8 in `test/agent-instructions.test.js`. Suite 2502.

## [2.2.0-rc.18] — 2026-09-15 — one root verify-run covers every sealed feature whose tests it ran; the ladder stops asking for N re-verifications (VERIFY-FANOUT-0915, ADR-093) — canary

Field (T-Ledger, 2026-09-15): 23 feature pipelines, 22 sealed, **21 stale at HEAD** because one
commit to shared code stales every stamped verdict. **155 feature verify runs are committed in
that project's history; 121 of them ran after the feature was already sealed — about 16 hours.
One batch re-verified 21 features on the same commit the root had just been verified at (2.8 h,
zero findings). Not one of the 121 caught a regression the root run would not have caught.** Every
feature there runs the project's whole suite, and so does the root — the root run was already
executing those tests, parsing their TC ids and throwing them away. At 300 features the same
shape is ~45 h per merge.

- **A root `verify-run` now records what it saw of every sibling** — `pipelines_observed` in
  `04_TEST_RESULTS.json` (root scope only, additive, hash-bound, nothing gates on it):
  `{ planned, seen, missing, failed, collisions, failed_ids?, missing_ids? }` per feature.
- **A sealed feature the root run covers loses its re-verify rung.** `status`/`resume` show
  `verify ✅ (covered by root @<ref>)` instead of a bare `(stale)` next to no action.
- **Coverage is refused unless all of it holds:** root's verdict is `fresh` and its results are
  `bound`, no root `required` gate failed, the record parses to its exact shape, every one of the
  feature's automated TCs was seen **passing** (a `skip`/`todo` is not evidence, ids match
  exactly), none failed, none collides with another pipeline's id (ADR-092), the feature's own
  results are `bound`, its plan is stamped and undrifted, and **no code inside the feature's own
  directory changed since the root run** — the last one closes a real hole: in a contained layout
  the root's frame calls everything under `layoutRoot/` state, so a feature's own code can move
  while the root still reads `fresh`.
- **New signal: a sealed feature whose test FAILED in the root run now gets a rung that says so**,
  naming the ids. Until now that was a stderr note and nothing else — invisible to every surface.
- **Untouched on purpose:** feature seals, `feature verify-complete` (still refuses a stale ref),
  the deploy gate (root only), and the `status --json` / `validate --json` shapes. The feature's
  own required quality gates are **not** re-run by the root — coverage means its tests passed at
  HEAD, not that its feature-only gates were re-executed.
- `templates/AGENTS.md`: agents are told to re-verify **at the root first** and never to walk
  every feature — consumer projects pick it up on `adopt --upgrade`.

Adversarial pass before commit closed two defects the tests had not reached: the coverage guards
were **fail-open** (`undefined > 0` is false, so a record missing its counters read as covered),
and a malformed id list would **throw inside every snapshot-building command** — `status`,
`resume`, `validate`, `verify-complete`. Both are closed by one normalizer at read; coverage also
now requires the feature's plan to be hash-stamped, because drift detection is itself fail-open
without a stored hash.

Tests (`test/verify-fanout.test.js`, 34): what the record does and refuses to record (pass-only,
exact match, manual + `verified_manually` exclusion, collisions, absent on feature/all-manual
runs), and the derivation (covered; failed/missing/collisions/drift/unstamped-plan/tampered-record
/root-stale/root-gate-failed/feature-code-moved all keep the rung; in-flight features untouched;
ten hostile-input cases that must neither cover nor throw; `status --json` shape unchanged).

## [2.2.0-rc.17] — 2026-09-15 — a green verify-run no longer reads as "Not run" or routes back to itself (VERIFY-ROUTING-0904) — canary

Field (T-Ledger, 2026-09-04): `verify-run` finished 36/0/0 and printed its `verify-complete`
pointer; `status` then said `Not run — required before deploy` and `→ Next:` offered
`verify-run` again — a 7-minute battery re-offered against Aitri's own pointer. The snapshot
knew the run happened (`verify.lastRunSummary`), but `status`, `resume` and the ladder read
only `verify.passed`, which is set by the seal, not by the run. The all-skip and all-manual
runs had their own rungs since alpha.12; the healthy run fell through.

- **A finished run with ≥1 pass / 0 fails routes to the seal:** `→ Next: aitri verify-complete
  (verify-run produced 36 passed / 0 failed — not sealed yet; verify-complete checks coverage
  and gates)`. Feature scope emits `aitri feature verify-complete <name>`.
- **Three exits where the seal would refuse route to `verify-run` with the real reason** —
  the ref binding says the code moved since (`stale` / `unreachable`, ADR-085), or the results
  file the run stamped is missing / edited (`resultsBinding`). The missing-file case matters
  twice: `verify-complete`'s own refusal reads this ladder for its `Next:`, so routing it to
  `verify-complete` would have named itself.
- **A red run's rung says so:** `last verify-run had 2 failing — fix the implementation, then
  re-run` (was: "Phase 4 approved — Aitri now re-runs the tests independently", which reads as
  a first run).
- **`status` / `resume` verify line:** `⬜ 36 passed / 0 failed — not sealed` instead of
  `Not run`; the STALE / UNREACHABLE / non-portable suffixes now render on a green-unsealed run
  too (the binding is stamped by the run, not by the seal). The label states the fact only;
  the `→ Next:` ladder names the step, so the two can never disagree.
- **A cascade-invalidated run is no longer resurrected from the event log.** `cascadeInvalidate`
  deletes `lastVerifyRun` + `verifyRanAt` so nothing describes a pre-cascade run, but the
  snapshot's event-log fallback (kept for pre-rc.25 projects) rebuilt the summary from the
  surviving `verify-run` event — with the new rung that would have routed a re-approved phase
  4 to `verify-complete` over a run the cascade had thrown away (pre-commit adversarial find).
  Now `lastVerifyRun` is authoritative when present and the event-log fallback only runs while
  `verifyRanAt` is still recorded → after a cascade: `Not run` + `verify-run`, as before.
- Contract: `status --json` `phases[].verify.status` keeps its `"passed" | "not_run"` enum;
  `nextAction` changes value in the cases above (it is the ladder's output). No schema change.

Tests: `test/snapshot.test.js` (green → verify-complete, with skips, stale → verify-run,
unreachable → verify-run, missing-file → verify-run, mismatch → verify-run, cascade ghost →
generic verify-run, feature scope, red-run reason), `test/commands/status.test.js` (text line +
`--json` nextAction, cascade ghost), `test/commands/resume.test.js` (Verify line, cascade ghost).
The all-skip / all-manual / never-ran rungs keep their pins.

## [2.2.0-rc.16] — 2026-09-11 — TC ids are unique across the project: Phase 3 refuses an id another pipeline already plans, verify-run warns on older plans (TC-ID-COLLISION-0911, ADR-092) — canary

Found while analyzing field feedback FB-VERIFY-ONCE-0911. `verify-run` credits a plan TC by its
id alone, and a feature's runner often executes the whole repo (T-Ledger: 13 features share one
`unit.sh`), so its output carries every pipeline's ids. Phase 3 only rejected duplicates inside
one file. A feature planning `TC-001h` while the root also plans `TC-001h` got the root's test
result: a pass while the feature's own test was missing, or a failure it never owned — silently.
A read-only scan of four real projects found it live: in one, a feature records three TCs as
`pass` ("…removed from chat.js", "lang-toggle references removed", "translation keys removed")
credited by a sibling feature's same-id tests that assert unrelated things, while no test anywhere
checks what those TCs describe. Another project carries 270 colliding ids across 14 of 16
pipelines; two projects (T-Ledger among them) have none.

- **`complete 3` refuses a TC id another pipeline of the project already plans** (root or any
  feature; case-insensitive, matching verify-run's case fallback). The refusal names the other
  pipeline and, in a feature, suggests a namespace from the feature name (`ciclos` →
  `TC-CICLOS-001h`). `complete 3 --check` reports it too.
- **`verify-run` warns (advisory)** when automated plan ids still collide — plans approved before
  this gate are not walled; renaming routes through Phase 3.
- `adopt --upgrade`'s validator pass (report-only) surfaces existing root-side collisions with
  the rest of its validator findings.
- One source: `lib/tc-collisions.js` enumerates the pipelines through the layout and reads each
  plan tolerantly (a conflicted or malformed sibling is skipped — its own gates refuse it).
- Briefing `templates/phases/tests.md` and `templates/AGENTS.md` state the rule. No schema change.

Tests: `test/tc-collisions.test.js` — the finder (root/feature/sibling, case-insensitive ids,
both layouts, tolerant reads, a feature dir typed in another case is still itself), the refusal
through the real `complete 3` in feature and root scope and with `--check`, and the verify-run
warning through the real command. Two adversarial findings folded before commit: a feature could
collide with its own plan when its name was typed in a different case (self-identity is now
device + inode), and the refusal was pinned only through `validate()`.

## [2.2.0-rc.15] — 2026-09-11 — a commit made while verify-run is running is no longer stamped as verified (VERIFY-REF-PRERUN-0911, ADR-085 Addendum 2) — canary

Found while analyzing field feedback FB-VERIFY-ONCE-0911 (T-Ledger: a feature `verify-run`
takes ~9 minutes — runner, Playwright auto-run, quality gates, strictly in series).
`verify-run` read the commit it binds the verdict to (`verifyRanRef`, ADR-085) only AFTER all
of that. Anything committed in those minutes — by the operator, another agent session, a merge
into the same checkout — became the certified commit although no test had run against it, and
`status` read the verdict `fresh`. The dirty flag had the mirror gap: code uncommitted when the
run started and committed or reverted before it ended stamped clean.

- **The ref is read before any dispatch.** The verdict binds to the commit the run started on.
  A behavioral commit made mid-run now reads `stale` (deploy-blocked, `verify-complete`
  refuses) until a new `verify-run`; a docs-only one stays `fresh`, as before.
- **`verifyRanDirty` covers both ends of the run** — dirty at start OR at end. If git cannot be
  read at one end, the verdict still binds (to the commit that was read) as dirty, with its own
  message instead of the "uncommitted changes" one.
- **Git path readers no longer overflow on large working trees.** Past 1 MiB of `git status`
  output (a few thousand untracked, non-ignored files) the read failed: every `verify-run`
  silently dropped the binding, and the `reconcile --resolve` uncommitted-files guard silently
  let the resolve through. Past 1 MiB of diff, `status` read the verdict `unreachable` instead of
  `stale`. `lib/git-frame.js` now reads with a 256 MiB ceiling. **Visible consequence:** a
  leftover, non-ignored report or coverage tree now blocks `reconcile --resolve` like any other
  uncommitted behavioral file (commit it, ignore it, or delete it); the refusal lists at most 50 paths.
- **`verify-run` says when HEAD moved during the run** and names the commit the verdict is bound to.
- `templates/AGENTS.md`: the verify-binding rule now says "the commit it **started** on — do
  not commit mid-run". Consumer projects pick it up on `adopt --upgrade`.
- Contract: no shape change; `docs/integrations/SCHEMA.md` states the precise meaning of both
  fields (additive entry in `docs/integrations/CHANGELOG.md`).
- Residual (ADR-085 Addendum 2): a tree edited and restored entirely within one run, with no
  commit, is invisible to both reads.

Tests (`test/verify-ref-binding.test.js`): 5 command-level pins drive the real `verify-run`
with a runner that mutates git mid-dispatch (commit → stale; start-dirty then revert → dirty;
git unreadable at the end / at the start → still bound, dirty, own message; clean control),
plus a ~1.3 MiB porcelain-output pin on `captureVerifyRef`. All five defect pins fail on the
pre-fix code.

## [2.2.0-rc.14] — 2026-09-09 — already-fixed bugs stop reading as open; the record is correctable; the narrative stops posing as state (BUG-STATE-VISIBLE-0909) — canary

Owner field feedback (2026-09-09, T-Ledger): "things already fixed keep being treated as
open — it's always something different." Triage found four mechanisms, three of them Aitri's,
all verified against the project's files:

1. **`resume` listed `fixed` bugs under "Open Bugs" with no per-line status** — 9 of the
   project's 11 "active" bugs were fixed-awaiting-verification, indistinguishable from open;
   `status` said "11 active (open/in-fix)", `validate` said "11 open". And they stay `fixed`
   indefinitely: the fixed→verified transition is mechanical only through `tc_reference`,
   which 0 of the project's 55 bugs carry, so the manual `bug verify` is the only exit and
   nobody runs it.
2. **The `checkpoint --context` narrative was printed verbatim above bugs and Next Action**,
   framed only by a clock-based stale flag that `bug fix|verify|close` / `backlog done` never
   tripped (they did not write `lastSession`). The 4 KB narrative carried dated bug counts and an
   unverified hypothesis parked deliberately outside bug/backlog ("pending, not recorded yet")
   — every next session re-read it as an open fact.
3. **`bug` had no `update`/`note`** (backlog got both in rc.13, ADR-090): a title written on a
   wrong root cause could not be corrected, so the correction lived in the narrative as "do not
   trust the title".
4. **A delivered P1 backlog item stayed open** — nothing links a backlog item to the feature(s)
   that deliver it; closing is manual and happens weeks after the item was read.

Shipped:

- **Bug state visible everywhere.** `resume`: active bugs (open|in_progress) under "Open Bugs"
  with `[status]` per line; `fixed` bugs under a separate "Fixed Bugs — awaiting verification"
  section that names the exits (`bug verify`, or `bug update --tc` so `verify-run` verifies it
  mechanically) and says "not open defects — do not re-triage". `status`: "11 unresolved bugs
  (2 open/in-progress · 9 fixed awaiting verify)" — "unresolved", not "active": the text count
  includes fixed-awaiting-verify while `status --json` `bugs.active` and the gates' `isActiveBug`
  mean open|in_progress only (adversarial finding: the first draft used "active" for both).
  `validate`: same breakdown. `status --json`: additive `bugs.active` + `bugs.fixed`
  (`bugs.open` keeps its meaning — see integrations CHANGELOG). `resume` also prints the verify ref state on the root and every feature line
  (`verify ✅ (stale)`) — a passed verify bound to an earlier tree used to render as
  `verify ✅ → verify-run X`, literally "verified; now verify".
- **`aitri bug note <id> --text` / `aitri bug update <id> --<field>`** — parity with rc.13's
  backlog verbs (ADR-091). `note` appends to an append-only `log[]`. `update` corrects
  `title/description/severity/fr/tc/steps/expected/actual/environment/evidence/phase` in place;
  `--status` and `--resolution` are refused (they stay with fix/verify/close). Unlike backlog
  update, **every severity change is journaled in `log[]`** and **lowering a BLOCKING bug out of
  critical/high requires `--reason`** — BUGS.json is the deploy gate's input (ADR-086's
  "severity gaming" residual, closed). `update --tc` links the proving test without touching
  the fix stamps. **`bug fix` on an already-fixed bug now refuses** — it re-stamped
  `fix_commit_sha`/`fix_at` to the current HEAD, falsifying the fix trail, and was the only way
  to attach a TC after the fact.
- **The narrative is narrative, not state.** `resume` renders Session Context LAST among the
  state sections (directly before Next Action), framed "agent-written, not verified by Aitri —
  where it disagrees with the sections above, the sections above are current", with a standing
  line on where open items belong. `checkpoint --context` stamps `sessionContext.stateAtSave`
  (`{ activeBugs, fixedBugs, openBacklog }`, per-machine) and `resume` diffs it against the live
  snapshot: "State moved since this was written: open bugs 2 → 1 · fixed bugs 9 → 0" — stale by
  CONTENT, mechanical, no text parsing. `bug fix|verify|close|note|update` and
  `backlog done|note|update` now write `lastSession`, so the clock-based flag fires too.
  `checkpoint` prints the counts it stamped and the reminder (root scope only — nothing renders
  a feature's narrative back, so a feature checkpoint does not stamp). No length cap (a proxy,
  not the defect). Side effect worth knowing: `bug`/`backlog` mutators go through `saveConfig`,
  so on a project last written by an older CLI a `bug note` can now normalize the committed
  `.aitri` (the designed canonicalization pipeline commands already perform) — never on a
  directory without one (`configExists` guard: a `bug add` from a non-project dir must not
  create `.aitri`).
- **`bug fix` on a `fixed`/`verified`/`closed` bug refuses** (all three re-stamped the fix SHA
  and regressed the lifecycle); `bug verify` compares the status case-folded (a hand-written
  `"Fixed"` was refused by both verbs, leaving no CLI exit); `--steps`/`--reason` are trimmed
  and empty ones refused.
- **Feature seal advisory.** `aitri feature verify-complete <name>` on success prints, when the
  root backlog has open items, one line: "N open backlog item(s) in the root project — if this
  feature delivered any, close them now". No auto-close: the field case (BL-040) was delivered
  by TWO features (`meses-y-saldo-inicial` + `multi-anio`), so a mechanical close at the first
  seal would be a false close — worse than a stale open. `feature init --from BL-NNN` stays
  evidence-gated as ADR-090 left it.
- **`templates/AGENTS.md`**: what does NOT go in the narrative (open items, hypotheses, pending
  decisions, state counts — and why: no id, no status, no close); a `fixed` bug still counts as
  active until verified; the new bug verbs; file a bug with `--steps` once reproduced.

Adversarial pass before commit folded: the plan's own `bug fix --tc` hint on a fixed bug (would
have pointed at the SHA-re-stamping path — replaced by `update --tc` + the fix guard); Hub reads
`bugs.open` as open|in_progress|fixed from `status --json` while its direct BUGS.json reader
counts `open` only — so `bugs.open` is left untouched and the split is additive; the N:M
delivery of BL-040 that killed auto-close. Not built, recorded for their own items: `package.json`
is not a behavioral file though gate commands resolve through its scripts (a script rewire
changed what `verify-run` executes without marking drift); the security-audit nudge is
mtime-based.

Deliberately NOT done: auto-verifying `fixed` bugs without a TC when a later verify-run passes
(FR tests predate the bug and never encoded it — a mechanical false-pass on the deploy gate's
input). `fixed` stays visible-and-counted until a human or a linked TC verifies it.

## [2.2.0-rc.13] — 2026-09-09 — a backlog item can grow after it is created: `backlog note` / `backlog update`; hand-edited statuses stop being silent (FB-BACKLOG-AMEND-0909) — canary

Owner field feedback (2026-09-09): "`aitri backlog` has no way to extend an item — only add,
list, show, done. An analysis that keeps growing has nowhere to accumulate inside the tool."
Triage turned a usability ask into a **verified defect**: with no mutator, the agent in the
owner's own project hand-edited `BACKLOG.json` — one item's `problem` grew 883→3743 chars by
hand-dated append, its `acceptance` was replaced and its priority bumped, and five items were
closed by writing `status: "done"` + `resolvedAt`, which the case-folded `!== 'closed'`
predicate counts as OPEN: `aitri status`, `status --json` and Hub reported 9 open where 4
were. The shipped `templates/BACKLOG.md` Entry Standard itself says items "should be
expanded before scheduling" — the CLI offered no way to do it.

- **`aitri backlog note <id> --text "..."`** — appends `{ at, text }` to a new optional
  `log[]` on the item, append-only (earlier entries are never edited, file order is the
  record, `show` prints it in file order so a merge that reorders stays visible). This is
  the "accumulate" the owner asked for. Named `log`, not `notes` — `notes` is a string
  elsewhere in the contract.
- **`aitri backlog update <id> --title|--priority|--problem|--fr|--files|--behavior|--decisions|--acceptance "..."`**
  — sets fields in place (the Entry-Standard expansion; the owner's project did exactly this
  by hand). No history for field edits — the backlog is not a gate or audit record, and
  `bug fix` overwrites the same way. `--status` is refused: the lifecycle stays in `done`.
- Both stamp `updatedAt`, both allowed on closed items (a post-mortem note is legitimate),
  both reach feature scope through the existing dispatch (`aitri feature backlog <name> note|update …`).
- **B8 parity with bugs** — a malformed `BACKLOG.json` (merge-conflict marker is the usual
  cause) is marked, not silently emptied: every mutator (`add`, `done`, `note`, `update`)
  refuses and leaves the file byte-identical — before this, `add` **overwrote** the corrupt
  file with a one-item list. `list` degrades with a warning; `show` refuses instead of
  claiming "not found".
- **Unrecognized-status warning** (once per file per process, stderr, on `aitri backlog`
  sub-commands — `status`/`--json` stay silent by design, Hub polls them) naming the items
  and saying they count as open — the Ultron `done` case stops being invisible.
- **Shape corruption = malformed** (adversarial fold): a top-level array or an `items` that
  is not an array is refused like bad JSON, mirroring `snapshot.readJsonList` — the first
  cut coerced it to `[]` and would have rewritten the file with one item. A hand-written
  non-array `log` on an item is refused by `note`, not overwritten.
- **`done` is case-folded** like every reader — a hand-written `Closed` was re-stamped.
- Not built (no evidence): `--file`/stdin for long text (agents pass paragraphs fine), reopen,
  `done --note`, `feature init --from BL-xxx`. Documented limit: a backlog item reaches **no**
  phase or audit briefing (nothing reads the file; the audit prompt only suggests `backlog add`); the log retains intent, the agent carries
  `backlog show <id>` into `FEATURE_IDEA.md` when the item becomes a feature (AGENTS.md).
- Contract: `docs/integrations/ARTIFACTS.md` + `CHANGELOG.md` (additive). Agents: `templates/AGENTS.md`
  (feature-creation rule + backlog section). ADR-090.

## [2.2.0-rc.12] — 2026-09-09 — creation order reaches the file tree: `features/INDEX.md`, a generated, gitignored view (FEATURE-INDEX-0909) — canary

Owner field feedback (2026-09-09, second time): "the order we did the features in is hard to
see in the project." rc.2 (FEATURE-ORDER-0729) put `#N · created · verified` in `aitri
status` — and the owner was looking at the **folder tree**, where an IDE sorts `features/`
alphabetically and no Aitri surface lived. The literal request (a number in the directory
name, `001.grid-ux`) stays tombstoned for the rc.2 reasons: a frozen ordinal collides on
parallel branches, lies about implementation order (creation ≠ verified — `backend` is #5
by creation and verified after #20), breaks the `aitri feature <verb> <name>` grammar, and
renames every consumer's directories. Ids never encode order; order is presentation.

- **`<features>/INDEX.md`** (`lib/features-index.js`) — a markdown table, one row per
  feature in creation order: `# · feature · created · phases · verify · last verified`.
  Derived from `createdAt`; nothing stored, nothing renumbered, never read back by Aitri.
  Undated (pre-`createdAt`) features sort last without an ordinal. Same numbers as the
  terminal by construction: `creationOrdinals()` sits on `proposalOrder()` (the ladder's
  rule) and the status render now consumes it instead of its own copy.
- **Regenerated, not maintained:** `status` (text mode — `--json` is Hub's read-only polling
  surface and never writes), `resume`, and `feature init` refresh it; idempotent (no write
  when unchanged), never manufactures `features/` for a feature-less project, removed when
  the last feature goes.
- **Gitignored, decided:** a committed derived file conflicts on every parallel feature
  creation (the mild form of the branch-collision cost above) and carries no state. The
  IDE tree is the reported need, and every session opens with `status`/`resume`, which
  regenerates it in any clone. The ignore entry is layout-aware
  (`aitri/features/INDEX.md` / `features/INDEX.md`): added by `init` and `adopt --upgrade`
  via `ensureAitriGitignore({ extra })` — which now extends an existing Aitri block in
  place instead of appending a second header — and, for a project that never re-ran
  either, once on the index's first creation (the one bounded moment a read-ish command
  touches the user's `.gitignore`; it says so on stderr).
- `templates/AGENTS.md` names the file in the layout line: read it, never edit it.
- **Adversarial pass on the first cut folded four corrections pre-commit.** (D1/D2) the
  writer deleted or overwrote a `features/INDEX.md` it had not created — a Cucumber-style
  `features/` in a flat project, or a hand-written index — so every index now opens with an
  ownership marker and a file without it is left untouched and said so once; (D3) the
  `.gitignore` entry was ensured only on first creation and AFTER the write, so an ignore
  failure (or a pre-existing file) left an un-ignored derived file forever — the entry is
  now ensured whenever it is missing, BEFORE the write, and if the ignore file cannot be
  updated nothing is written; a hand-edited `layoutRoot` (`..`, absolute) resolved the
  features dir outside the project — refused; the write is atomic (`state.atomicWrite`);
  the in-place `.gitignore` insertion lands after the last known Aitri entry (not after
  the user's contiguous lines) and a slash-anchored equivalent counts as present.

Pins (`test/features-index.test.js`): ordinal parity with `proposalOrder`, undated-last,
idempotent/updated/removed lifecycle, no manufactured dir, discovery never sees the file as
a feature, gitignore in-place extension, and the wiring — `status` text and `resume` write,
`status --json` does not, `feature init` shows the new feature at once. Rendered against a
copy of the owner's 21-feature project. Suite: 2375.

## [2.2.0-rc.11] — 2026-09-08 — reconcile stops manufacturing drift out of Aitri's own writes: the git readers judge paths in the pipeline frame (RECONCILE-FRAME-0908, ADR-085 Addendum 1) — canary

Field report from a consumer project: "the action ladder can form a closed loop between
`verify-complete` and `reconcile --resolve`, and neither names the exit." The reported
loop does not exist — reproduced against the CLI, the cycle terminates in one extra
verify pass, and the exit is named in three places (the `verifyPassed cleared` notice,
the `--resolve` refusal, and Step 5 of the reconcile briefing). The proposed fix — teach
"re-derive Phase 4" as the escape — was **rejected**: that is the expensive route (it
cascades and re-stales every feature verified against the old baseline), and the cheap
one already works.

The adversarial pass on that verdict found a **real** livelock of exactly the reported
shape, one frame away. `git diff --name-only` and `git status --porcelain` answer in
REPO-relative paths; `isAitriStatePath()` matches prefixes relative to the PIPELINE root.
Wherever the two diverge — a project whose root is a repo SUBDIR (monorepo), or a feature
pipeline under `aitri/features/<name>/` — Aitri's own `.aitri` and spec artifacts were
classified as project code. Aitri then manufactured its own drift:

    reconcile finds "drift" (it is Aitri's own state) → clears verifyPassed
    → --resolve refuses: verify has not passed
    → verify-run/complete → they rewrite .aitri + 04_TEST_RESULTS.json
    → --resolve refuses: uncommitted behavioral changes: .aitri
    → commit them, as the gate demands → that commit is fresh drift → repeat, forever.

`aitri run-phase deploy` is unreachable for the whole run. rc.7 (ADR-085 / M1) built the
normalization for exactly this reason and its header named this livelock — but wired it
into the verify-ref binding only, leaving the three reconcile-side readers filtering raw
repo-relative paths. This is the root fix, not a patch on one reader:

- **`lib/git-frame.js` (new)** — the SSoT for the frame, and the owner of every git call
  that yields paths: `gitDiffNames` / `gitPorcelainPaths` (both `-z`), `gitShowPrefix`,
  `isBehavioralInFrame` / `isAitriStateInFrame`, `toPipelinePath`, `verifyRefRootCtx`. The
  raw predicates are reached THROUGH it, so no reader can filter an unframed path again.
- **`-z`, not a quote parser (adversarial D1, ship-blocker).** `git diff --name-only`
  C-quotes any non-ASCII path under the default `core.quotePath` — a feature named `café`
  came back as `"app/aitri/features/caf\303\251/.aitri"`, the quoted string failed every
  prefix match, and Aitri's own state under that feature counted as project code, at the
  repo root too. NUL-separated output is the only unquoted form git offers; every path
  reader now asks for it and nothing parses quoted names.
- **Migrated:** `reconcile.gitChangedFiles`, `reconcile.uncommittedBehavioralChanges`,
  `snapshot.detectUncountedChanges`, `snapshot.captureVerifyRef` /
  `verifyRefFreshness` (the M1 readers, now on the shared `-z` helpers), and — found by
  the adversarial sweep — `bug.gitDiffFiles`, whose `files_changed` trail listed Aitri's
  own files for subdir projects.
- **Emitted paths are now pipeline-relative** — the frame `mtimeChangedFiles` already
  used, and the only one that is a valid pathspec from the project dir: the briefing's
  per-file diffs silently rendered EMPTY for subdir projects. Out-of-subtree paths keep
  their repo-relative form anchored with git's `:/` prefix (honest marker + a pathspec
  that resolves from any cwd); they stay conservatively behavioral, as M1 has them.
- **Frame marker, not a permanent alias (adversarial D2):** `pendingFiles` written by
  rc.11 carry `pendingFilesFrame: "pipeline"` (additive, per-machine). A set WITHOUT the
  marker came from a pre-rc.11 run; it is trusted for growth detection only where the two
  frames provably coincide (project at the repo root) and otherwise backfills without
  clearing — the doctrine a pre-rc.158 set already follows. The first cut was a "known under
  either frame" alias; the adversarial pass showed it under-fires forever (a subtree dir
  named like the project basename masks real growth — a false negative in the very
  stale-proof guard `pendingFiles` exists for) and still misses out-of-subtree entries.

Projects whose root IS the repo root — the common case, and the one the field report came
from — are unaffected: `--show-prefix` is empty and every path is byte-identical. Pinned
by `test/reconcile-frame.test.js` (livelock, feature frame, repo-root parity, migration),
at the command level as well as the helper level. `templates/AGENTS.md` now states that
Aitri's own files are never drift, whatever the layout — if an agent sees `.aitri` listed
as an off-pipeline change, that is a bug in Aitri, not work to classify.

Suite: 2358.

## [2.2.0-rc.10] — 2026-09-03 — every child dispatch is captured to a file, not a pipe: Aitri stops manufacturing kills of its own, and a verify-run says what it cost (DISPATCH-PIPE-0903 + COST-VISIBILITY-0903, ADR-088) — canary

Field diagnosis from a consumer project whose machine kept dying under verification
(nine kernel OOM events in seven days, one forcing a restart mid-session). Three causes
were separated; two are Aitri's, and both live in HOW it captured child output.

**The pipe held the run open.** `spawnSync` with piped stdio does not return when the
child EXITS — it returns when the LAST holder of the pipe closes it. An e2e suite that
starts an app server leaves that server holding the inherited pipe, so a run that
finished in 2 minutes held the CLI until the 15-minute timeout, was then reported as a
KILLED dispatch, and recorded every e2e TC as `skipped`: a green verify-run that
accredited nothing, plus 15 minutes of peak memory per occurrence. The project measured
it themselves (2:07 to a file vs not finishing in 30 min through the pipe) and worked
around it inside their own test harness. **The pipe also imposed a ceiling.** Past it
Node kills the child mid-run and truncates — and while the runner's ceiling had been
raised to 64 MiB for exactly this reason (rc.129), `runQualityGates` was still on Node's
1 MiB default, so a gate that merely talks a lot died and was recorded `error` for a
check that never failed.

`spawnCaptured()` now backs all three dispatch sites (test runner, Playwright auto-run,
quality gates) with temp files: no pipe for a survivor to hold, no ceiling to be killed
over. Deliberately NOT `detached` — a private process group would let Aitri sweep
orphans, but it also removes the child from the terminal's foreground group, and a SIGINT
handler cannot run while `spawnSync` blocks (measured), so Ctrl-C would stop stopping the
suite. Group-sweeping stays a separate decision.

What Aitri JUDGES is unchanged, and the rigor is pinned in both directions by
`test/dispatch-capture.test.js`: a real failure still fails, a timeout kill is still a
kill (never a pass), a gate's real exit code is judged however loud it is, and a log past
the read cap still REFUSES rather than crediting a partial tail (the ADR-068 doctrine —
same refusal, minus the murdered process). The change is strictly MORE accreditation:
results that used to vanish into `skipped` are recorded.

Additive with it (COST-VISIBILITY-0903): `04_TEST_RESULTS.json#timings`
(`runner_ms`/`e2e_ms`/`gates_ms`/`total_ms`) and `quality_gates[].duration_ms`, plus a
`## Cost` block in the run summary naming the slowest gates. A verify-run that executes
the same e2e suite twice — once as the auto-run, once as a declared gate — was invisible
in a pass/fail summary; it is unmissable in a timing one. Nothing gates on it.

Also shipped: the test-authoring templates now forbid a TC that re-runs the suite it
lives in (`templates/phases/tests.md`, `templates/AGENTS.md`). The same project lost its
machine to one such test — a regression TC that shelled out to the whole suite, which
re-entered itself ~54,000 processes deep in 11 minutes. "The suite still passes" is not a
test case: it is the runner's exit code, which `verify-run` already reads. Spawning a
different program (a gate script, a linter, a CLI under test, a probe file that must
fail) is explicitly unaffected.

Adversarially reviewed before ship; six defects folded in, all in the new code: the capture is unlinked at open time (a `finally`-only cleanup leaked on exactly the signal kill this change is about, and the orphan kept growing the leaked file), an unreadable capture is now refused instead of credited as an empty run, `Buffer.alloc` with an honoured short-read length, no 130 MB tail read for a log about to be refused, additive `e2e_output_incomplete` to keep the provenance an over-cap e2e log used to carry, and a capped raw-Playwright block. Honest residue recorded in ADR-088: the pipe ceiling was a resource bound and it is gone — a runaway child now fills temp disk until the runner timeout, and on Windows a grandchild holding the capture open can still defeat the unlink.

Still open from the same diagnosis, deliberately not in this release: the Playwright
auto-run cannot be scoped or suppressed even when a declared gate already runs the same
suite (the auto-run is the only path that credits e2e TC ids, so suppressing it today
would cost accreditation — the fix is to parse TC ids from gate output first), and no
dispatch sweeps orphaned grandchildren after a kill. Both are structural and get their
own decision.

## [2.2.0-rc.9] — 2026-09-02 — red CI stops rotting invisibly: plain `validate` and the security audit read the host's workflow run state, advisory-only (CI-VISIBILITY-0906, ADR-087) — canary

Owner-requested with two same-day field cases: one consumer project's govulncheck
Security Gate had been RED on main since June, another's scheduled npm-audit job was
failing — real vulnerabilities, correctly caught by the gates those projects declared in
CI, invisible to the operator's terminal loop the whole time. The mitigation hierarchy,
in order: (1) the mechanical answer already existed — the same checks declared as
project `quality_gates` block verify-complete locally (both projects had NOT declared
them; both now do); (2) rc.6's posture step audits CI configuration; (3) NEW — run-state
visibility: `lib/host-ci.js` probes the project's own `gh` read-only (latest COMPLETED
run per workflow on the default branch; in-progress is not a verdict; 8s timeout;
silent-with-reason degradation, never an error). Plain `validate` renders the advisory
(workflow, date, and the teaching: fix it or bring the check into the verify spine as a
quality_gate); `audit security` now reads run results where the host CLI works — a red
default-branch run is a finding with its age. Deliberately NOT in `status`
(fast/offline), NOT in `--ci` (circular), NOT in `--json` (Hub polls in cycles — the
battery-leak class; no consumer for the field yet). Never blocks: a red run does not
mechanically mean a broken build — the evidenced case was a scheduled audit job.
Daemon/watcher re-rejected (WATCH-0718 stands, reaffirmed by Hub's own battery
incident). Tests: `test/host-ci.test.js` (probe semantics + wiring pins including
--json/--ci never probing).

## [2.2.0-rc.8] — 2026-08-05 — root gates stop being blind to feature bugs: verify-complete and reconcile --resolve block on critical/high bugs in ANY scope (GATE-SCOPE-BLIND-0805, ADR-086) — canary

Panel find from the MULTI-TEAM study, verified: root `verify-complete` and
`reconcile --resolve` read only root `BUGS.json` while the snapshot deploy gate
aggregates cross-scope — an in-progress critical FEATURE bug let root verify-complete
flip `verifyPassed` while status said blocked. The divergence had teeth because
`health.deployable` is display + optional CI, and the mechanical door to Phase 5 is
`verifyPassed` alone — the sealing path was open over a fleet-critical bug. The
adversarial check reversed the implementer's own warn-and-teach recommendation: three
witnesses (AGENTS.md's teaching, the deploy spec's "global — features can block root
ship too", rc.110's alignment intent) already declared the global contract; only the
input set disagreed, and a warn would re-introduce an honor system the repo had
deliberately eliminated. Now: root gates use `getBlockingBugsAllScopes` (shared
`isBlockingBug` predicate, B8 refuse per scope on unreadable BUGS.json); refusals name
the owning scope and its fix command; **feature gates deliberately stay scope-local**
(root bugs never block a feature's own verification); `--resolve`'s zero-changes
baseline refresh stays ungated (deliberate, documented). AGENTS.md states the precise
scope contract. Behavior note: root gates now also REFUSE when any feature's `.aitri`
is merge-conflicted or malformed (a conflicted scope could hide blockers — G-4
propagates; status keeps rendering via tolerateConflict). Objection recorded in
ADR-086: severity-inflation gaming, accepted as residual with the audited-exit
rationale; `approve 4`'s ungated baseline stamp recorded as a named residual.
Tests: `test/gate-scope-aggregate.test.js` — helper AND command-level wiring pins
(root aggregate refusal with provenance, feature scope-locality, B8 per scope).

## [2.2.0-rc.7] — 2026-08-05 — the verify verdict is bound to the code tree it certified; merged-but-unverified code can never read "deployable" (MULTI-TEAM-0722, ADR-085) — canary

The MULTI-TEAM study's reproduce-first answer: the concurrency layer stays unbuilt
(feature dirs merge clean, git already mediates — tombstone confirmed by a full
3-adversary panel), but the verification spine was not merge-aware. Reproduced with the
installed CLI: after merging two feature branches — including a hand-resolved conflict
in shared code — the sticky shared `verifyPassed` reported **"deployable Ready" on a
tree no verify run had ever seen**, and fresh clones/worktrees auto-stamped their
per-machine reconcile baseline at merged HEAD, burying the window. Reachable solo today
(worktree flows, PR merges, dependabot — evidenced in the consumer repos), plus a
single-machine hole (post-verify commits surface a count but never block). And a silent
false-pass cannot fire a field trigger — the victim ships believing the gate passed —
so this is the one finding that could not wait for evidence-gated deferral.

`verify-run` now stamps `verifyRanRef` (HEAD) + `verifyRanDirty` (uncommitted
behavioral files, reconcile-allowlist filtered) as SHARED fields that travel with every
clone. The snapshot derives `verify.refState`: `fresh` (no behavioral diff since the
stamp — docs-only commits stay fresh) · `stale` (behavioral change since the run —
blocks deployable with `verify_stale_ref`, `verify-complete` refuses, a P5 ladder rung
routes `verify-run`) · `unreachable` (certified commit gone — rebase/squash;
refuse-not-pass) · `dirty` (ran over uncommitted code — machine-local, non-portable
warning at run time + status marker, not a block) · `unbound` (non-git projects and
pre-rc.7 stamps — explicit degradation to prior behavior, pinned by test). Status marks
a stale/unbound/dirty verdict inline on the verify row; `status --json` verify entry
gains additive `refState`. AGENTS.md teaches the two rules that fall out: commit first,
then verify (the `--resolve` clean-tree discipline generalized); after any merge that
touches code, re-run verify — the pre-merge verdict does not cover your conflict
resolutions. ADR-069's run-binding doctrine extended from the results FILE to the code
TREE, at the same register: raises the cost of a stale pass, does not prevent a
deliberate `.aitri` edit. Study corrections recorded (R1 retracted as fixture artifact,
M3 dropped, R4 reclassified as correct behavior); rejected designs with grounds in
ADR-085. Dedicated tests (`test/verify-ref-binding.test.js`).

## [2.2.0-rc.6] — 2026-08-04 — feature phases inherit the project's best-practices override, and the security audit stops being blind to repository posture (BP-SYSTEM-0722 + REPO-AUDIT-0722) — canary

Two verified defects, one joint study (3-adversary panel + field evidence,
`_bp-system-repo-audit-design-0803.md`). (1) The README-documented `best-practices/`
project override (shipped 2026-03) never reached feature scope: feature dispatch passes
the feature dir as `dir`, so `readBestPractices` skipped the owning project's override
and fell silently to the global default — the README promise was false for every
feature phase, exactly where ADR-080 made standards inheritance the point. Resolution
chain is now scope-local → owning project (`featureRoot`) → global, with the
previously-absent precedence tests (`test/best-practices-override.test.js`, both
scopes + fallback). (2) A real consumer `audit security` run (Ultron, 2026-07-14,
GitHub-hosted) had zero coverage of repository posture — branch protection, Dependabot,
secret scanning, CI presence — and its "surfaces NOT reached" section did not even name
the dimension. Posture is now part of the static surface in the audit template and the
security-auditor persona (attacker lens: an unprotected default branch IS exposure):
file-level signals always (`.github/` workflows, `dependabot.yml`, `.gitignore`
coverage, license); host-side settings ONLY via the project's own host CLI when present
— read-only calls, permission-ambiguous 404/403 → NOT AUDITED (never a finding), and
skipped host-side checks must be named in NOT-reached. No new command, persona, or
artifact — `audit repo` was rejected (one attacker-shaped question, not two
half-audits). Docs: ARCHITECTURE.md gains the standards-channels section (templates =
process + mechanically-gated standards, non-overridable; best-practices = judgment
standards, the one overridable channel; G1/G2 = product-specific injection; CONVENTIONS
deferred with its ADR-080 trigger) — it previously described the BP channel nowhere;
AGENTS.md teaches the override (one bullet, keep-it-lean warning). Rejected by the
panel with grounds recorded: BP header comments (no reader), new BP files for phases
1/5 (phase-1 gates already enforce more; the deploy residue IS the posture step).

## [2.2.0-rc.5] — 2026-08-03 — the next-action proposal becomes deterministic and intentional: work-rung ties resolve oldest-feature-first, never directory order (FEATURE-QUEUE-0722) — canary

With several features mid-pipeline, each emits a phase-work action at equal priority and
the tie for the TOP proposal — the line `resume` numbers "1." and `/aitri` executes —
fell to `readdirSync` directory order: arbitrary (alphabetical-ish, not intentional) and
non-deterministic across filesystems, so two clones of the same committed state could
propose different next actions. Every per-pipeline rung (P2 drift, P3 upgrade-findings,
P5/P6 phase work, P7 stale-verify — the last two shipped first; the adversarial pass
caught the first two as the same defect class one rung up) now iterates one proposal
order: root first, then features oldest-created-first (`createdAt` ascending, name
tiebreak), undated features after dated ones by name — the same rule the status Features
render uses, which also gains the missing name tiebreak so ladder and display agree even
on same-second creations. Deliberately local to the emission loops: `--json features[]`
order and resume sections are untouched. `createdAt` is now normalized
(string-or-null) at the snapshot source, `buildPipelineEntry` — the rc.2 crash class
(numeric/garbage createdAt in hand-edited `.aitri`) fixed at the root it should have
had, instead of a third render-site guard. `templates/AGENTS.md` gains the timing rule
the study showed was missing entirely: create a feature when work on it STARTS; ideas
and future capabilities go to `aitri backlog add` — a feature exists because someone is
building it, not to remember it. Dedicated tests (`test/feature-queue-order.test.js`).
Study record: 3-adversary panel + field census (zero instances ever of ≥2 concurrent
mid-pipeline features across all consumer projects) tombstoned the park/activate design
and the backlog link with named re-open triggers — `_feature-queue-design-0802.md`.

## [2.2.0-rc.4] — 2026-07-31 — Claude Code projects get an explicit `/aitri` slash command (INTEG-CCMD-0718) — canary

Ambient CLAUDE.md rules decay over a long session — the agent "knows" the pipeline
protocol but improvises by turn 40. `init` and `adopt` (via `lib/agent-files.js`) now
also write `.claude/commands/aitri.md`: typing `/aitri` in Claude Code re-injects the
exact protocol for one action — run `aitri resume`, follow the PIPELINE INSTRUCTION
verbatim, no alternatives, no skipped phases, no re-opening approved ones. Complements
the instruction files, does not replace them. Same conventions as the other agent
files: non-destructive (a user-modified command is never clobbered), own marker for
the layout-migration regenerate path (user-authored versions kept). `init` output
mentions the new file. `templates/AGENTS.md` audited — no content change (the command
is Claude-specific; the shared rules are unchanged).

Adversarial pass corrected the blueprint's own payload before ship: the fixed text
said "follow the PIPELINE INSTRUCTION at the end" — a block `resume` never prints
(only approve/verify emit it; resume prints a "Next Action" list of up to 5). Shipped
text targets the FIRST Next Action entry, carries an escape valve for reject/drift
flows (which legitimately re-run approved phases), defers to a real PIPELINE
INSTRUCTION when a command emits one, and the regenerate marker moved from the
frontmatter description to a body comment so a customizer who keeps the description
doesn't get their edits regenerated away. Upgrade path pinned (existing projects get
/aitri via `adopt --upgrade`; dry-run parity). Closes the FB-8WK-0718 batch's last
implementation item. Pins in init + layout-migration + upgrade tests.

## [2.2.0-rc.3] — 2026-07-30 — the minimum stops being silent: exclusions are enumerated, argued, and reviewed (COVERAGE-CRITIQUE-0724) — canary

Owner field feedback (cross-project, 2026-07-24): TCs, user stories, and acceptance
criteria land at the gate floor — minimal, never aiming at sufficient. Root cause: a
floor teaches the target, and nothing anywhere required the agent to ARGUE what it left
OUT — coverage decisions were invisible, so the minimum passed in silence. The fix
inverts the burden at the prompt + checkpoint layer (ADR-077 ceiling stands: ratio/count
gates are theater — none added; no new command, no blocking gate, `ac_coverage` stays
the mechanical net):

- **Phase 3**: new "Case derivation — enumerate before you write, argue what you
  exclude" briefing section — per AC (per MUST FR on plain-string ACs), enumerate
  candidate cases across a taxonomy (boundaries, state transitions, error paths,
  concurrency/re-entry, idempotency, adversarial input), write the TCs that matter,
  and declare every considered-but-not-covered candidate in the Delivery Summary's
  new `Coverage decisions` block with its reason. QA persona: stopping at the floor
  without declared exclusions is an incomplete deliverable.
- **Phase 1**: the analog for the story layer — per MUST FR, the personas/states/
  scenarios considered and NOT split into stories are declared in the Delivery
  Summary's `Story decomposition` block ("single real user — a second persona would be
  padding" is legitimate; silence is not). Attacks the observed 1:1 FR→US formula
  without mandating multi-persona padding. PM persona constraint added.
- **Human checkpoints**: Phase 1 + Phase 3 Human Review checklists gain the acceptance
  line — the human approves coverage/decomposition DECISIONS, not counts.

Structured `coverage_decisions` JSON field NOT added (blueprint's open call): the
Delivery Summary is the surface; a field waits for a consumer (no consumer → no field).
**Honest ceiling (skeptic find): the declarations live in the ephemeral Delivery
Summary, not the artifact — in a git-handoff flow the approver may not have seen them.**
The checklist lines carry a locator clause ("ask the agent to re-present it"); if a
field case shows a handoff losing the declarations, the approve checkpoint becomes the
consumer that justifies the JSON field. No artifact schema change. Skeptic pass: 7
findings folded (derivation became numbered Instruction step 2 — execution-path, not
aside; anti-padding clause; escape-hatch pin; persona texts genericized per the
division rule). Pattern family: 3rd instance of reason → manifest → human decides
(discovery logic check, `## Resolutions`) — generalization material for the
CODE-FIRST-BURST study. Pins in `test/rendered-briefing.test.js`.

> Batch-adversarial addendum (2026-07-31, shipped with the rc.3 line before push): the
> accumulated pass over rc.2 found a reproducible crash — a non-string `createdAt`
> (hand-edited/numeric) blew up the ordinal sort with a TypeError on the flagship read
> surface (same defect class as rc.10's `severity.padEnd`). Fixed with a type guard at
> all four read sites (sort, rank, label, `--json` projection — garbage degrades to
> "undated", never crashes, never leaks a non-ISO value into the contract) plus a
> name tie-break so equal-timestamp ordinals are deterministic across filesystems.
> Pins: numeric-createdAt degradation + tie-break tests.

## [2.2.0-rc.2] — 2026-07-30 — feature order becomes visible: creation ordinals + dates in status, additive `createdAt` in `--json` (FEATURE-ORDER-0729) — canary

Owner field feedback (2026-07-29): reviewing a project you can't tell what order features
were created or implemented in — the Features section listed alphabetically. The data
existed all along (`feature create` writes `createdAt`; verified on all 8 T-Ledger
features) but no surface showed it — the FB-SCOPE-BLIND family again. The owner's
numbered-ID proposal was evaluated and tombstoned in design (ids in names lie about
implementation order, rename directories, and collide on branches — ADR-074/081 lesson:
ids never encode order).

- **`status` Features section**: render-derived creation ordinal `#N` + `created MM-DD`
  per feature, chronological within each attention rank (failures → incomplete → passed
  stays — that grouping is the section's job; creation order replaces the alphabetical
  tiebreak). Undated (pre-`createdAt`) features sort last in their rank, no ordinal.
  Nothing stored, nothing renumbered.
- **Implementation order**: `verified MM-DD` from `verifyRanAt` (durable, survives event
  eviction) shown when a verify ran. **Decision (blueprint's open call): NO `sealedAt`
  field** — `lastVerifyRun` answers "implemented when" for review purposes; a stored
  approve-5 stamp waits for a consumer that needs approve-time precision (no field
  without a consumer).
- **`status --json`**: `features[]` gains additive `createdAt` (ISO | null) — Hub can
  render a real feature timeline. STATUS_JSON.md + integrations CHANGELOG (additive) in
  the same commit. No `.aitri` schema change.

Pins: chronological-within-rank + ordinal + undated-last render test, verified-date test,
`--json` createdAt (verbatim + explicit-null) test. Display-level change accumulated for
the next batch adversarial pass (sub-threshold on its own; rc.1 got a full skeptic pass).

## [2.2.0-rc.1] — 2026-07-30 — discovery becomes a reasoned conversation, and its re-run stops being amnesic (DISCOVERY-DIALOGUE-0724) — canary

Owner field feedback (2026-07-24): "discovery throws a few questions, the user answers,
and that was it — poor and superficial, no discussion, no iteration." Verified: the
briefing was one-shot synthesis + honor-system confidence, and the wizard agent mode
scripted the interview "field by field … CONFIRM each" by design. Prompt-level root fix,
four touch points:

- **Elicitation protocol in the discovery briefing** — on non-trivial uncertainty:
  synthesize understanding → **logic check** (contradictions MANIFESTED to the user to
  resolve — never silently harmonized; unresolved → Evidence gaps verbatim, weighing
  confidence) → derive the 3-5 open questions THIS material raises (not the form fields)
  → present a discussion brief → iterate → only then write the artifact. Explicitly
  subordinated to the existing proportionality tier: a trivial seed "skips to a single
  confirmation pass". No-human fallback in those words: never simulate the conversation.
- **Resolutions survive the handoff** — the conversation's resolved contradictions and
  decisions are recorded in a `## Resolutions` section of `00_DISCOVERY.md` (one line
  each; `supersedes IDEA.md §X` when a decision overrides the seed — IDEA.md itself is
  never edited). Phase 1 injects the artifact whole on its FIRST run, so resolutions
  flow into the initial requirements derivation (once `01_REQUIREMENTS.json` exists it
  is the SSoT — re-runs do not re-read discovery, by design; whether a post-phase-1
  discovery iteration should cascade is a separate open question, recorded in the
  backlog). Optional section, honor-system (no validator change); additive note in
  `docs/integrations/ARTIFACTS.md` + integrations CHANGELOG. Delivery Summary gains a
  `Contradictions: N resolved · N open` line; Human Review gains the "resolved by YOU —
  the agent did not pick a side" checkbox.
- **Memoryful re-run (the owner's loop, at the mechanical layer)** — the sanctioned
  iteration path (low confidence → BLOCKED → re-run) regenerated the briefing blind:
  `00_DISCOVERY.md` was not an input to its own re-run, so a fresh session never saw the
  Evidence gaps it existed to close, and `rejections.discovery` was write-only state read
  by nothing. Now discovery declares `optionalInputs: ['00_DISCOVERY.md']` and the re-run
  briefing injects the prior round under a "close its gaps, do not restart" objective,
  plus the reject feedback when present (cleared on approve, as before). Same injection
  pattern as phase 1's `DISCOVERY_MD`.
- **Wizard agent mode conducts a conversation, not a form** — understanding + the open
  questions it raises first; the REQUIRED FIELDS become the closing coverage checklist
  ("they are not the interview script"). The `[ASSUMPTION]` discipline and the D1
  anti-collapse rules survive verbatim. Both targets (`idea`/`discovery`) inherit —
  shared builder. `templates/AGENTS.md` updated in the same commit.

Persona: discovery CONSTRAINTS gain "never silently reconcile contradictory inputs";
REASONING gains the interrogative stance (sections are the coverage floor, never the
script). Pins in `test/phases/phaseDiscovery.test.js` (protocol, logic check, fallback,
Resolutions, prior-round injection, orphan-rejection guard) and
`test/commands/wizard.test.js` (reframe). Generalization to Phase 1/ux intake stays
evidence-gated (blueprint: `_discovery-dialogue-design-0724.md`).

