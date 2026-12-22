# Aitri — `.aitri` Schema Contract

**Aitri version:** v2.2.0-rc.35+
**Maintenance rule:** Update this file in the same commit as any `.aitri` schema change.

---

## File location

`.aitri` can be either a flat JSON file or a directory (`.aitri/config.json`). Subproducts must handle both. (A transient `.aitri.lock` file may appear beside it mid-write — ignore it; it is the atomic-write lock, never state.)

```js
const p = path.join(projectDir, '.aitri');
const configPath = fs.statSync(p).isDirectory()
  ? path.join(p, 'config.json')
  : p;
```

---

## Guaranteed fields (all Aitri projects)

Present after any `aitri init` or `aitri adopt --upgrade`.

| Field | Type | Default when absent | Description |
|---|---|---|---|
| `currentPhase` | `number` | `0` | Active phase (0 = not started) |
| `approvedPhases` | `array<number\|string>` | `[]` | Human-approved phases. May include `"discovery"`, `"ux"` |
| `completedPhases` | `array<number\|string>` | `[]` | Agent-completed phases (pending human approval) |
| `updatedAt` | `string` ISO 8601 | `null` | Timestamp of the last write that changed a **shared** field (since the ADR-045 split, `saveConfig` skips the write when nothing but `updatedAt` would change — so this only moves on real state changes, which is what makes it a useful change-detection signal) |

---

## Fields added by `aitri init`

| Field | Type | Default when absent | Description |
|---|---|---|---|
| `projectName` | `string` | `path.basename(dir)` | Project name |
| `createdAt` | `string` ISO 8601 | `null` | Timestamp of `aitri init` |
| `aitriVersion` | `string` | `null` | CLI version used to initialize or upgrade |
| `artifactsDir` | `string` | `""` | Subdirectory for artifacts, POSIX separators. `"aitri/product/spec"` for projects created or adopted by rc.76+/rc.78+ (contained layout) and for flat projects migrated via `adopt --upgrade --layout`; `"spec"` for rc.75-and-earlier projects; `""` for pre-rc.78 adoptions and pre-v0.1.20. Always build paths from this field — never hardcode a value |
| `layoutRoot` | `string` | `""` (flat) | **Additive, rc.76+ (LAYOUT-1/ADR-049).** Container folder for everything Aitri-owned. `"aitri"` for contained projects: the root unit lives in `<layoutRoot>/product/` (IDEA.md, idea_context/, spec/, and `archive/` for absorbed seeds — rc.80), `BACKLOG.md` at `<layoutRoot>/`, features in `<layoutRoot>/features/`. `""`/absent = legacy flat layout. The structure under `layoutRoot` is convention, not config. `.aitri` itself always stays at the project root |

---

## Optional fields (present based on pipeline activity)

| Field | Type | Default when absent | Description |
|---|---|---|---|
| `artifactHashes` | `object<string, string>` | `{}` | `{ "1": "<sha256>", ... }` — SHA-256 of each artifact file. Written on `approve` and `complete` (v0.1.63+). Backfilled from on-disk artifacts by `adopt --upgrade` for projects whose approvedPhases is non-empty but the field is absent or empty (v2.0.0-alpha.13+) |
| `driftPhases` | `array<number\|string>` | absent in old projects | Phases in drift state. Set by `run-phase` when re-running an approved phase; cleared by `complete`/`approve`. On disk, core phases are **numbers** (`saveConfig` canonicalises `"1"` → `1`, same as `approvedPhases`/`completedPhases`); optional phases stay strings (`"ux"`). Always compare with `String(phaseKey)` |
| `reapprovalPending` | `object<string, { at, prevHash, newHash, cause? }>` | absent | v2.2.0-rc.29+ (WORKPLAN-1215 A1): set by `complete` when an APPROVED phase's artifact changed in place (approval withdrawn, hash re-stamped — so `hasDrift` is false); read by `approve` to show the human the diff on that path; removed by `approve`, by a `run-phase` re-derivation of the phase, and for every phase a cascade resets. **v2.2.0-rc.30+:** also set when a CASCADE-RESET phase is completed with content that differs from `lastApprovedHashes[p]` (the cascade deleted `artifactHashes[p]`, so this is the only memory of what was approved); optional `cause: "edit" \| "cascade" \| "rederive"` says which (`"rederive"`: left by a `run-phase` re-derivation of a previously approved phase, `newHash: null`, so `complete` does not read the regenerated artifact as a hand edit and `approve` prints one informational line instead of RE-APPROVAL; cleared by `complete` when the regeneration is byte-identical to the last approval). Additive; a consumer may surface it as "re-approval of a changed artifact pending" |
| `lastApprovedHashes` | `object<string, string>` | absent | v2.2.0-rc.29+ (WORKPLAN-1215 A1): SHA-256 of each artifact at its LAST approval. Unlike `artifactHashes` it SURVIVES `cascadeInvalidate`, so `complete` can tell a cascade-reset artifact re-derived byte-identically ("unchanged since its last approval") from one that changed. Overwritten at the next approval of that phase (and by `rehash`, the human's "this IS the approved content"), never deleted. Absent for phases approved before rc.29 until their next approval **or, v2.2.0-rc.34+, the first cascade that resets them**: `cascadeInvalidate` carries the still-approved phase's `artifactHashes[p]` over before deleting it (never backfilled from disk: the on-disk content may not be what was approved). Additive |
| `cascadedPhases` | `array<string>` | absent until first cascade | Phases reset by a cascade invalidation (a real upstream re-approval/re-complete). Used by the next-action builder to recommend `run-phase` (re-derive with new context) rather than `complete` (re-validate) for these phases. Set by `cascadeInvalidate`; cleared per-phase by `complete`/`approve` (v2.0.0-rc.56+) |
| `frSnapshots` | `object<string, array<string>>` | absent until first downstream approval | Per-phase snapshot of the `functional_requirements[].id` set the phase was approved against (key = phase as string). Written on `approve` of a downstream phase (not phase 1/discovery). When a cascade later resets that phase, `run-phase` diffs the current FR ids against this snapshot to show the agent which FRs were added/removed since — so the re-derivation is directed, not blind. Advisory only (the `fr_coverage` deploy gate is the hard enforcement). (v2.0.0-rc.64+) |
| `frContentSnapshots` | `object<string, object<string, string>>` | absent until first downstream approval on v2.2.0-rc.23+ | Companion of `frSnapshots` (v2.2.0-rc.23+, FB-SCOPE-CHANGE-0914 Cause C): per phase, `{ "<FR-id>": "<16-hex sha256>" }` — a canonical (key-order-independent) hash of the FR object plus every `user_stories[]` entry whose `requirement_id` points at it (so its acceptance criteria count). Written on the same `approve` as `frSnapshots`. On a cascaded re-derivation `run-phase` names an FR that kept its id but changed content as `~ modified: FR-x`. Absent for the phase → id-only hint (pre-rc.23 approvals). Advisory only. |
| `events` | `array<Event>` | `[]` | Pipeline activity log, most recent last. **v2.2.0-rc.32+ (WORKPLAN-1215 B1, ADR-099):** the 20-cap applies to NON-approval events; approval-class events (`approved`, `rejected`) are retained past that cap with their own ceiling of 60 (oldest dropped first) — the array may therefore exceed 20 entries. Time order is preserved, so a tail reader (`events.slice(-20)`) sees exactly what it saw before. Pre-rc.32: a flat max of 20 (approval history was being evicted by verify/reconcile churn) |
| `verifyPassed` | `boolean` | `false` | `true` if `aitri verify-complete` passed. Required to unlock Phase 5. Reset to `false` by `aitri verify-run` when latest results would not pass `verify-complete` — i.e. `passed === 0` with skips, OR any failures, OR any `required` quality gate not passing (v2.0.0-alpha.13+; gate trigger v2.0.0-rc.21+). Healthy results (passed > 0, failed === 0, required gates green) leave the flag alone. Also cleared by `reconcile` on ENTERING pending (v2.0.0-rc.149+ — off-pipeline drift invalidates the verdict) and by a cascade invalidation that resets phase 4/5 (see the cascade note below the table) |
| `verifySummary` | `object` | `null` | Last test run summary — the `04_TEST_RESULTS.json#summary` object persisted verbatim (canonical shape in [ARTIFACTS.md](./ARTIFACTS.md): `total`, `passed`, `failed`, `skipped`, `skipped_e2e`, `skipped_no_marker`, `manual`, `manual_verified`). Written by `verify-complete` on success **and** by `tc verify` (which re-syncs it so `aitri resume` shows updated numbers after a per-TC verification); cleared by `verify-run` when `verifyPassed` resets, by `reconcile` entering pending, and by a cascade invalidation touching phase 4/5 (v2.0.0-alpha.13+). **Presence is NOT proof that `verify-complete` passed** — `verifyPassed` is the authoritative deploy-gate flag; consumers must read `verifyPassed`, not the presence of `verifySummary` |
| `verifyRanAt` | `string` ISO 8601 | `null` | Timestamp of last `aitri verify-run` execution (set on every run, regardless of pass/fail). Drives test-staleness signals (v0.1.79+) |
| `verifyRanRef` | `string\|absent` | absent | **v2.2.0-rc.7+ (additive, ADR-085).** The commit SHA HEAD pointed at when `verify-run` STARTED — read before any dispatch (v2.2.0-rc.15+, ADR-085 Addendum 2; older CLIs read it after the runner/e2e/gates, so a commit made mid-run could be stamped as certified) (git projects only; absent on non-git projects and on stamps made by older CLIs). Binds the verify verdict to the code tree it certified — the snapshot derives `verify.refState` from it (`fresh` when no behavioral file changed between this ref and HEAD; `stale`/`unreachable` block the deploy gate and `verify-complete`). Shared field: the binding travels with every clone/worktree |
| `verifyRanDirty` | `boolean\|absent` | absent | **v2.2.0-rc.7+ (additive, ADR-085).** `true` when `verify-run` executed over uncommitted behavioral changes — present at the START or at the END of the run, or git unreadable at one of them (v2.2.0-rc.15+; older CLIs checked the end only) — the verdict is machine-local/non-portable (`refState: "dirty"`, warn surface, not deploy-blocking). Cleared/re-stamped on every run |
| `lastVerifyRun` | `object\|null` | `null` | Last `verify-run`'s counts, written on EVERY run regardless of pass/fail: `{ passed, failed, skipped, manual, at }`. Unlike `verifySummary` (only on verify-complete success), this persists the raw run result so the no-op-loop guard survives event-log eviction. Read this for "what did the last run produce" (v2.0.0-rc.25+) |
| `driftReapprovals` | `array` | absent | First-class record of approvals granted AFTER artifact drift (v2.2.0-rc.25+, WORKPLAN-1215 D9): `{ phase, at }` appended by `approve` when the artifact had drifted since its last approval. `status`/`resume` read this list (fallback: the `approved` events carrying `afterDrift` for projects approved before the field) — the 20-event log evicted it after one busy cycle. Capped at 50. Additive |
| `releaseHistory` | `array` | absent | Durable cross-cycle release record (v2.1.0-rc.9+, RELEASE-VERSION-0722): one `{ version, version_source, at }` appended at each `approve 5` that finds a version in 05_TRACEABILITY.json. First-class for the same reason as `lastVerifyRun` — the 20-event log evicts a cycle's events, so an event-only record would not survive. Capped at 50 entries (oldest dropped). Additive — old readers ignore it |
| `verifyResultsHash` | `string\|null` | `null` | Canonical hash of the `04_TEST_RESULTS.json` content written by the last `verify-run` (re-stamped by `tc verify`). Binds the deploy gate to a real execution. **v2.0.0-rc.148+ (BREAKING): `verify-complete` now REQUIRES this stamp** — an absent stamp is rejected ("no verify-run recorded"), not just a mismatched one. Previously (rc.129–rc.147) an absent stamp was allowed (backward-compatible); that window is closed. `tc verify` holds the same line: it refuses a stamp-less file (fabrication guard) and a file whose hash no longer matches the stamp (laundering guard). A pre-rc.129 project with a real results file re-binds by running `verify-run` (or `verify-run --results <file>`) once |
| `auditLastAt` | `string` ISO 8601 | `null` | Timestamp of last `aitri audit` invocation. Persisted because `AUDIT_REPORT.md` mtime resets on git clone (v0.1.79+) |
| `coverageAuditLastAt` | `string` ISO 8601 | `null` | Timestamp of last `aitri audit requirements` invocation (formerly `audit coverage`; the field name is retained for back-compat). The idea→FR completeness audit. Persisted so the `resume` coverage nudge stops once run and re-fires when requirements change (v2.0.0-rc.75+, [ADR-048](../archive/DECISIONS-2.0.md)) |
| `coverageAuditReqHash` | `string` (sha256 hex) | `null` | Content hash of `01_REQUIREMENTS.json` at the last `aitri audit requirements` invocation. Freshness signal for the requirements coverage audit that is keyed to the requirements *version*, not a timestamp — survives git clone (mtime resets) and is not faked by the other audit types that share `AUDIT_REPORT.md`. "Fresh" = this hash equals the current requirements hash AND a report file exists. Read-only for subproducts (v2.0.0-rc.154+, UPLAN-0703 D5) |
| `securityAuditReqHash` | `string` (sha256 hex) | `null` | Content hash of `01_REQUIREMENTS.json` at the last `aitri audit security` invocation (v2.2.0-rc.25+, WORKPLAN-1215 D8/D-10). Freshness of the security audit is now read as this hash equals the current requirements hash AND `AUDIT_REPORT.md` exists — not by file mtime, which a clone/checkout resets. A legacy stamp with `securityAuditLastAt` but no hash reads "audited, not fresh" until the next invocation. Stamped at invocation (honest ceiling: Aitri never verifies the audit was performed) |
| `securityAuditLastAt` | `string` ISO 8601 | `null` | Timestamp of last `aitri audit security` invocation (the adversarial security audit). Subproducts can compose a security-gap signal from this field: security NFRs declared in `01_REQUIREMENTS.json` + this field absent/stale ⇒ surface "security audit suggested" to the operator (v2.0.0-rc.83+, [ADR-051](../archive/DECISIONS-2.0.md)) |
| `rejections` | `object<string, Rejection>` | `{}` | Map of phase key → last rejection. Key is phase as string (`"1"`, `"2"`, etc.) |
| `lastSession` | `object\|null` | `null` | Session checkpoint — see schema below. Written automatically by state-mutating commands. Its `.context` is ephemeral (overwritten by the next action); the durable narrative lives in `sessionContext` |
| `sessionContext` | `object\|null` | `null` | Durable narrative thread (the "what/why/next"). Set by `aitri checkpoint --context`; SURVIVES later state transitions (unlike `lastSession.context`). Schema: `{ text: string, at: "ISO", stateAtSave?: { activeBugs: N, fixedBugs: N, openBacklog: N } }`. Per-machine — the personal thread; cross-dev action traceability is in shared `events[]`. `aitri resume` shows it and flags staleness/absence (v2.0.0-rc.60+). `stateAtSave` (v2.2.0-rc.14+, optional): the snapshot counts the narrative was written against; `resume` diffs them against the live snapshot and flags the text as stale by content. Display-only; the narrative is agent-written and never a gate input |
| `reconcileState` | `object\|null` | `null` | Off-pipeline change baseline. Set on `approve 4`, by `aitri reconcile`, and by `aitri reconcile --resolve`. **v2.2.0-rc.24+ (WORKPLAN-1215 D1): `approve 4` advances it only when every committed behavioral file since the recorded `baseRef` is declared by a `04_BUILD_REPORT.json` written since that `baseRef` (the approving pipeline's or a sibling's; `files_created`/`files_modified`/`test_files`, annotation-tolerant, exact / `dir/` / directory-bearing suffix match); otherwise the object is left untouched (status and `pendingFiles` included) and the `approved` event carries `baselineHeld: <n>` — `reconcile` / `--resolve` or the pipeline route advance it. No prior git baseline → stamped as before. The same rule governs the ROOT baseline on a feature `approve 4`.** Schema: `{ status: "pending" \| "resolved", baseRef: "<git-sha>" \| "<ISO>", method: "git" \| "mtime", lastRun: "ISO", pendingFiles?: string[] }` (v0.1.80+; `--resolve` flag added v0.1.84). `pendingFiles` (additive, v2.0.0-rc.158+) is the sorted file set recorded when reconcile entered/refreshed pending — NEW files on a later re-run are treated as a fresh transition (they re-clear `verifyPassed`, closing the growing-drift stale-proof window at the SET level; new content inside an already-pending file is not detected — recorded residual); absent on pre-rc.158 pending states (backfilled without clearing on the next run) and dropped when the state returns to `resolved`. Since v2.2.0-rc.11 entries are git pathspecs FROM THE PROJECT DIR: project-relative inside the subtree, `:/`-anchored repo-relative outside it; the additive sibling `pendingFilesFrame: "pipeline"` marks a set written in that frame (an unmarked set predates rc.11 and is trusted for growth detection only at the repo root, where the frames coincide) |
| `upgradeFindings` | `array<object>` | `[]` | Unresolved flagged findings from the last `aitri adopt --upgrade`. Snapshot model — overwritten on every run; cleared when diagnose returns empty. Each entry: `{ target, transform, reason, module, category, recordedAt }`. (v2.0.0-alpha.3+) |
| `strictAssertions` | `boolean` | `false` (absent) | Opt-in. When `true`, `aitri verify-complete` BLOCKS if `04_TEST_RESULTS.json#low_confidence_tcs` is non-empty (any TC with ≤1 assertion). Default behavior unchanged — assertion density is a warning only. Typically set on larger projects that want stricter test-quality enforcement (v2.0.0-rc.9+) |
| `humanApprovalGate` | `boolean` | `false` (absent) | Opt-in. When `true`, `aitri approve <phase>` in non-interactive (agent) mode BLOCKS and requires a human to run it after review. Default unchanged — agent-mode approval proceeds (the summary + Human Review checklist always print regardless). Typically set on larger projects that want a human at every gate; small projects / MVPs run autonomously by default (v2.0.0-rc.12+) |
| `reviewGate` | `boolean` | `false` (absent) | Opt-in. When `true`, a `FAIL` verdict in `04_CODE_REVIEW.md` BLOCKS `aitri verify-complete` (Phase 5). Default unchanged — the code-review verdict stays advisory (ADR-034 P1). Honor-system: the verdict is agent-written, so this makes a written `FAIL` binding; it does not judge review quality. Review remains optional — an absent `04_CODE_REVIEW.md` never blocks. `CONDITIONAL_PASS`/`PASS` do not block (v2.0.0-rc.23+) |

**Phase 5 is gated on `verifyPassed` at every entry (v2.2.0-rc.30+).** `run-phase 5`, `complete 5` and `approve 5` refuse while `verifyPassed !== true` (one predicate). A consumer that scripts the pipeline must run `verify-run` + `verify-complete` before completing or approving the deploy phase; `complete 5 --check` (dry validation) is exempt.

**Cascade invalidation wipes the verify state — and, since v2.2.0-rc.24, KEEPS the reconcile baseline.** When an upstream phase is genuinely re-approved/re-completed and the cascade resets phase 4 or 5, `cascadeInvalidate` deletes FIVE fields in one write: `verifyPassed` (→ `false`), `verifySummary`, `lastVerifyRun`, `verifyRanAt`, `verifyResultsHash`. A consumer that sees them vanish after a re-approval is watching this, not corruption — nothing has been verified against the new upstream yet. `reconcileState` (per-machine, `.aitri.local`) is NOT deleted any more (pre-rc.24 it was the sixth field): the baseline records the last commit any approval sealed — a fact about the code, not about the artifact chain — and the next `approve 4` compares the committed drift against it (WORKPLAN-1215 D1). A reader that treated its presence as "phase 4 is approved" must read `approvedPhases` instead.

---

## lastSession schema (v0.1.70+)

Written automatically by state-mutating commands: `complete`, `approve`, `verify-run`, `verify-complete`, `feature init`, `feature discard`, `rehash`, `reconcile --resolve`, and `checkpoint`.

```json
{
  "at": "2026-03-30T21:00:00.000Z",
  "agent": "claude",
  "event": "complete requirements",
  "context": "implementing FR-003, JWT validation done, pending error handling",
  "files_touched": ["src/auth.js", "src/middleware.js"]
}
```

| Field | Type | Always present | Description |
|---|---|---|---|
| `at` | `string` ISO 8601 | yes | Timestamp of the checkpoint |
| `agent` | `string` | yes | Auto-detected agent: `"claude"`, `"codex"`, `"gemini"`, `"opencode"`, `"cursor"`, `"unknown"` |
| `event` | `string` | yes | What triggered the checkpoint (e.g. `"complete requirements"`, `"approve tests"`, `"checkpoint"`) |
| `context` | `string` | no | Agent/user-provided session context via `--context` flag |
| `files_touched` | `array<string>` | no | Files with uncommitted changes (from `git diff --name-only`) |

---

## Event schema

```json
{
  "at": "2025-11-01T14:23:00.000Z",
  "event": "approved",
  "phase": 1,
  "afterDrift": true
}
```

Valid `event` values: `"started"`, `"completed"`, `"approved"`, `"rejected"`, `"upgrade_migration"` (v2.0.0+), `"rehash"` (v2.0.0-alpha.3+), `"approve_preflight_autofix"` (v2.0.0-alpha.27+), `"layout_migrated"` (v2.0.0-rc.78+ — emitted once by `adopt --upgrade --layout`), `"verify-run"`, `"verify-complete"` (both carry `phase: "verify"`), `"verify-spec-complete"` (carries `phase: "adopt"`), `"reconcile-resolved"` (carries `phase: null`), `"reconcile-pending"` (v2.0.0-rc.149+ — carries `phase: null` + `{ files, method }`, and `verifyPassedCleared: true` when detecting the off-pipeline changes also invalidated a prior verify verdict; emitted on the transition INTO pending, and since v2.0.0-rc.158 also when the pending drift set GROWS while already pending **and there was a `verifyPassed` verdict to clear** — that re-emission additionally carries `grew: <new-file count>`; growth with nothing to clear updates `pendingFiles` silently, so "no event" does NOT imply "no growth"; since v2.2.0-rc.20 the event instead carries `verifyPassedKept: true` (never together with `verifyPassedCleared`) when a `verifyPassed` verdict survived the transition because its `verifyRanRef` is `fresh` for HEAD (no behavioral diff `verifyRanRef..HEAD`, not dirty-stamped — the rule `verify-complete` applies at the seal; a `dirty` verdict is cleared) — git baselines only; the mtime method still clears unconditionally. Since the same version `reconcile --resolve` re-checks that freshness itself and refuses a `stale`/`unreachable`/`dirty` verdict (ADR-094))

**`phase` field:** usually the numeric phase key, but it may also be a phase ALIAS string (e.g. `"discovery"`, `"ux"`, `"review"`, `"verify"`, `"adopt"`, `"upgrade"`) or **`null`** for a global/non-phase event (e.g. `reconcile-resolved`). The string set is not exhaustive — readers must accept number | string | null.

Optional fields by type:
- `"rejected"` → includes `"feedback": "text"`
- `"upgrade_migration"` → see schema below (v2.0.0+)
- `"rehash"` → includes `artifact`, `before_hash`, `after_hash` (v2.0.0-alpha.3+). Emitted by `aitri rehash <phase>` when an operator updates the stored hash for a phase whose artifact content has not changed from its committed state. No content drift — bookkeeping only.
- `"verify-run"` → includes `{ passed, failed, skipped, manual }` counts; `"verify-complete"` → includes `{ passed, failed }` (v2.0.0+)
- `"approved"` → **v2.2.0-rc.32+** always carries `interactive: boolean` and `agent: string`: `interactive` is whether the approve call's stdin was a TTY — a **transport** fact, never evidence of human review (ADR-040 ceilings, both ways: the sanctioned route *human confirms in chat → agent runs `approve`* reads `false`; a PTY agent typing `y` reads `true`); `agent` is `detectAgent()`'s label (verified for Claude Code only; `unknown` otherwise). A consumer may show them on a timeline; it must not derive "pending" or "unreviewed" from them. For phase 5 the event also carries `version` + `version_source` when 05_TRACEABILITY.json declares them (v2.1.0-rc.9+); `releaseHistory` (below) remains the first-class release record. Additionally may carry ONE of `ideaArchived: true` (first approve 1, v0.1.60+ carried `afterDrift` alone), `afterDrift: true` (re-approval after artifact drift), `afterEdit: true` (re-approval after an in-place edit or a cascade-reset change, v2.2.0-rc.29+), `via: "reconfirm"` (v2.2.0-rc.30+ — the artifact was byte-identical to its last approval and was approved again after an upstream change; NOT recorded in `driftReapprovals`); plus `baselineHeld` / `rootBaselineHeld` counts (rc.24+) and `version` / `version_source` on approve 5
- `"reconcile-resolved"` → includes `{ files, method, baseRefFrom, baseRefTo }` (or `{ files: 0, method, auto: true }` when auto-resolved with no changes)
- `"verify-spec-complete"` → includes `{ stubs }` (count of placeholder TCs generated by `adopt verify-spec`)
- `"layout_migrated"` → includes `{ container: "aitri" }`
- `"approve_preflight_autofix"` → carries `phase: null` + `{ target, transform, before_hash, after_hash }`

**Reader guidance:** unknown event types MUST be tolerated. New types are added without warning; a reader that filters the event log should use an allow-list of types it understands, not a deny-list.

### upgrade_migration event (v2.0.0+)

Emitted once per migration applied by `aitri adopt --upgrade`. The event log is the audit trail for the reconciliation protocol — Hub can surface it to show what an upgrade did to a project.

```json
{
  "at": "2026-04-24T01:56:55.385Z",
  "event": "upgrade_migration",
  "phase": "upgrade",
  "from_version": "0.1.65",
  "to_version": "2.0.0-alpha.1",
  "category": "blocking",
  "target": "03_TEST_CASES.json",
  "transform": "rename test_cases[*].requirement → requirement_id (16 TCs)",
  "before_hash": "a19d25a7...",
  "after_hash":  "02efaf94..."
}
```

| Field | Type | Always present | Description |
|---|---|---|---|
| `at` | `string` ISO 8601 | yes | Timestamp of the migration |
| `event` | `string` | yes | Literal `"upgrade_migration"` |
| `phase` | `string` | yes | Literal `"upgrade"` (disambiguates from phase-bound events) |
| `from_version` | `string` | yes | Source-version anchor of the migration module (e.g. `"0.1.65"`) |
| `to_version` | `string` | yes | Aitri CLI version at the time of migration |
| `category` | `string` | yes | One of: `"blocking"`, `"stateMissing"`, `"validatorGap"`, `"capabilityNew"`, `"structure"` |
| `target` | `string` | yes | Artifact filename (`"03_TEST_CASES.json"`) or config field anchor (`".aitri#reconcileState"`) |
| `transform` | `string` | yes | Human-readable summary of what changed |
| `before_hash` | `string` SHA-256 | no | Content hash before write (artifact migrations only; absent for state backfills) |
| `after_hash` | `string` SHA-256 | no | Content hash after write (paired with `before_hash`) |

---

## Rejection schema

```json
{
  "at": "2025-11-01T14:23:00.000Z",
  "feedback": "Rejection feedback text"
}
```

`rejections` contains only the most recent rejection per phase.

---

## Artifact map (phase key → filename)

```json
{
  "discovery": "00_DISCOVERY.md",
  "ux":        "01_UX_SPEC.md",
  "1":         "01_REQUIREMENTS.json",
  "2":         "02_SYSTEM_DESIGN.md",
  "3":         "03_TEST_CASES.json",
  "4":         "04_BUILD_REPORT.json",
  "review":    "04_CODE_REVIEW.md",
  "5":         "05_TRACEABILITY.json"
}
```

Full path: `path.join(projectDir, artifactsDir, artifactFilename)`
When `artifactsDir` is `""` (empty string), artifact is at `projectDir` root.
This formula already covers the contained layout (rc.76+): `artifactsDir` is
`"aitri/product/spec"` there, so readers that build paths from the field keep
working with zero layout knowledge. Readers that hardcoded `"spec"` break —
always read the field, and default a MISSING field to `""` (not `"spec"`).

---

## Drift detection

Drift = an approved artifact was modified after approval.

```js
function hasDrift(projectDir, config, phaseKey) {
  // Fast path: driftPhases[] written by run-phase (v0.1.58+)
  if (Array.isArray(config.driftPhases) &&
      config.driftPhases.map(String).includes(String(phaseKey))) {
    return true;
  }
  // Dynamic hash check: catches direct file edits outside run-phase
  const stored = (config.artifactHashes || {})[String(phaseKey)];
  if (!stored) return false; // No hash = approved before v0.1.51 = not drift
  const artifactFile = ARTIFACT_MAP[phaseKey];
  const base = config.artifactsDir || '';
  const full = base
    ? path.join(projectDir, base, artifactFile)
    : path.join(projectDir, artifactFile);
  try {
    const content = fs.readFileSync(full, 'utf8');
    return sha256(content) !== stored;
  } catch { return false; }
}
```

**v0.1.63+ note:** `complete` also updates `artifactHashes`. Hash check returns `false` (no drift) after a successful `complete` — artifact is in accepted state. Real drift only exists if the artifact was modified after the last `complete` or `approve`.

`driftPhases[]` contains strings (`["1", "ux"]`). Always compare with `String(phaseKey)`.

---

## Feature sub-pipelines

`aitri feature init <name>` creates sub-pipelines at
`<project>/<layoutRoot>/features/<name>/` — i.e. `<project>/aitri/features/<name>/`
for contained projects (rc.76+), `<project>/features/<name>/` for legacy flat ones.
Each feature has its own `.aitri` with the same schema as the parent project.
`artifactsDir` is always `"spec"` for features (feature-relative — the feature
interior stays flat in both layouts; a feature config never carries `layoutRoot`).

```js
const parentState = readStateFile(projectDir);
const featuresDir = path.join(projectDir, parentState.layoutRoot || '', 'features');
if (fs.existsSync(featuresDir)) {
  for (const entry of fs.readdirSync(featuresDir)) {
    const featureDir = path.join(featuresDir, entry);
    const featureState = readStateFile(featureDir); // same reader as parent
  }
}
```

---

## Version detection

Compare the version the project was initialized with against the installed CLI:

```js
import { execFileSync } from 'node:child_process';
function getInstalledAitriVersion() {
  try {
    return execFileSync('aitri', ['--version'], { encoding: 'utf8' })
      .match(/v?(\d+\.\d+\.\d+)/)?.[1] ?? null;
  } catch { return null; }
}
const projectVersion   = aitriState.aitriVersion;
const installedVersion = getInstalledAitriVersion();
const versionMismatch  = projectVersion && installedVersion && projectVersion !== installedVersion;
// If mismatch: emit VERSION_MISMATCH alert — project should run `aitri adopt --upgrade`
```

---

## Backward compatibility

Always be defensive — an old project may be missing any field. Use the defaults from the tables above. `loadConfig` in Aitri applies `{ ...DEFAULTS, ...raw }` internally.

Projects that run `aitri adopt --upgrade` will have missing fields written to disk automatically.

---

## Should `.aitri` be committed?

**Yes — commit `.aitri`; its per-machine sibling `.aitri.local` is gitignored.** As of v2.0.0-rc.51 ([ADR-045](../archive/DECISIONS-2.0.md)) the state is **split**: `.aitri` carries only **shared** state and is meant to travel with the repo; per-machine state lives in `.aitri.local`, which `aitri init` / `aitri adopt --upgrade` add to `.gitignore`. Committing `.aitri` is what makes the pipeline state and the drift baseline available to teammates and to Hub.

### The split (ADR-045)

| File | Content | Git |
|---|---|---|
| `.aitri` | **Shared** — everything except the three per-machine fields below: `projectName`, `aitriVersion`, `createdAt`, `updatedAt`, `artifactsDir`, `layoutRoot`, `currentPhase`, `approvedPhases`, `completedPhases`, `driftPhases`, `cascadedPhases`, `reapprovalPending`, `lastApprovedHashes`, `frSnapshots`, `frContentSnapshots`, `rejections`, `artifactHashes`, `events[]`, `verifyPassed`/`verifySummary`/`verifyRanAt`/`lastVerifyRun`/`verifyResultsHash`/`verifyRanRef`/`verifyRanDirty`, `auditLastAt`, `coverageAuditLastAt`, `coverageAuditReqHash`, `securityAuditLastAt`, `securityAuditReqHash`, `driftReapprovals`, `releaseHistory`, `upgradeFindings`, and the opt-in flags (`strictAssertions`, `humanApprovalGate`, `reviewGate`). The split is a per-machine DENY-list — any new field is shared by default | **committed** |
| `.aitri.local` | **Per-machine** — `lastSession` (`.at`, `.agent`, …), `sessionContext` (`.text`, `.at`) and `reconcileState` (`baseRef`, `method`, `status`, `lastRun`, `pendingFiles` rc.158+, `pendingFilesFrame` 2.2.0-rc.11+) | **gitignored** |

`saveConfig` writes `.aitri` only when a shared field other than `updatedAt` changed, so committing it no longer creates per-command noise — the noise that previously pushed teams to gitignore the whole file now lives in `.aitri.local`. `loadConfig` merges both files; every reader still sees one config object. **v2.0.0-rc.149+: the read side enforces the same partition as the write side** — only the per-machine fields (`lastSession`, `sessionContext`, `reconcileState`) are read from `.aitri.local`; a SHARED key found there (hand edit, old CLI, restored backup) is ignored with a warning naming it, so it can never shadow the committed team state. Also rc.149+: a **malformed shared `.aitri` refuses** instead of silently resetting to defaults — with git-restore guidance, plus a `.aitri.bak` backup on the generic-parse-failure branch (the merge-conflict branch refuses without writing one; git itself holds the recovery there) — extending the rc.128 merge-conflict rule (G-4) to every parse failure; a malformed `.aitri.local` stays lenient (per-machine, re-establishable). (An old single-file `.aitri` with per-machine fields inline auto-migrates on its first save; `adopt --upgrade` also fixes the project's `.gitignore`. A pre-existing `.aitri/` *folder* uses `.aitri/config.json` + `.aitri/local.json` instead — supported as a fallback.)

### Why committing `.aitri` matters (what the split preserves)

| Guarantee | How |
|---|---|
| Cross-machine drift detection | `artifactHashes` (the `hasDrift()` baseline) is in the committed `.aitri`, so a teammate's clone CAN tell "approved then changed" from "just approved". Before the split, gitignoring `.aitri` to escape the noise silently disabled this — Aitri's core promise failed in teams. |
| Shared approval state | `approvedPhases` / `completedPhases` / `rejections` travel with the repo — teammates see the real pipeline state. |
| Hub change detection | `updatedAt` is in the committed `.aitri`. |

`reconcileState.baseRef` is intentionally per-machine (`.aitri.local`): a fresh clone re-establishes its own code-drift baseline (auto-stamped at HEAD on the first `reconcile` when Phase 4 is approved); artifact-drift detection needs no per-machine baseline — it works from the committed `artifactHashes`.

### Guidance for subproducts

Read `.aitri` (shared) exactly as before — the path and the shared fields are unchanged. **Never depend on `.aitri.local` as shared truth** — it is per-machine and gitignored, and its fields (`lastSession`, `sessionContext`, `reconcileState`) are not in `.aitri`; a clone or another machine will not have it. Scoped exception (2026-07-05, Hub catch-up): a consumer running ON the same machine MAY read that machine's own `.aitri.local` for **display-only** enrichment (e.g. last session), if and only if absence and malformed content degrade silently — the file is optional context, never required input. A project may still legitimately gitignore the whole `.aitri` (the owner's choice); if `.aitri` is absent or its `updatedAt` is older than the project's last git commit, treat that as "state is per-machine for this project," not a corruption signal.
