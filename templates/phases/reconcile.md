# Reconcile — Code Outside Pipeline

{{ROLE}}

## Constraints
{{CONSTRAINTS}}

## How to reason
{{REASONING}}

---

## Context

**Project:** {{PROJECT_NAME}}
**Changes detected since:** {{BASE_LABEL}}
**Files changed outside the pipeline:** {{FILE_COUNT}}

```
{{FILE_LIST}}
```

> **This command detects and classifies — it does not close the cycle.**
> Running `aitri reconcile` again will only re-display this briefing; it never
> advances the baseline. After classifying every file below, close the cycle by:
> - `aitri reconcile --resolve` — for refactor / already-registered changes (advances the baseline), **or**
> - routing any `fr-change` / `new-feature` through the pipeline (re-approving build advances the baseline over the files the new build report declares; a committed file no report declares holds it).
> Until you do one of those, `status`/`resume` will keep reporting these changes.

---
{{#IF_IMPACT}}
## Impact (mechanical)

Measured from the same frame as the file list — size, the FRs the touched `@aitri-trace`
lines name (with how many touched source files carry a trace at all), the TCs the touched
`@aitri-tc` markers name, string literals that left or entered the code and also appear in
the spec's text (01/UX/03 prose — JSON keys never count; at the root, every feature's spec is
read too, and `[feature]` or `feature/01_UX_SPEC.md` names the pipeline that owns the hit: amend
it there), the FR delta since the phase-4
requirements snapshot, the verify verdict's freshness. **These facts inform your
classification; they do not make it.** A literal hit is a place to look, not a verdict: open
the spec passage it names and decide whether a promise changed. A touched file with no
trace, or one the scan could not read, is a file the facts cannot see into — read its diff.

```
{{IMPACT}}
```

---
{{/IF_IMPACT}}
{{#IF_DIFFS}}
## Code changes (diff vs baseline)

The actual changes in the files above — read them to classify each change.

{{DIFFS}}

---
{{/IF_DIFFS}}
## Current spec artifacts

> Compact projection for classification — **every FR and TC is listed**, but verbose
> per-test execution detail (steps, given/when/then, test data) is omitted to keep this
> briefing proportional to the change. Open the files on disk if you need a test's full
> detail.

### 01_REQUIREMENTS.json
```json
{{REQUIREMENTS}}
```

### 03_TEST_CASES.json
```json
{{TEST_CASES}}
```

### 04_BUILD_REPORT.json
```json
{{MANIFEST}}
```

---

## Your task

For each file listed above, read the actual code changes and classify the change using the spec artifacts above as reference.

### Step 1 — Classify each file

For each file, determine:

1. **What changed** — one sentence describing the behavior change (not the code change)
2. **Maps to existing FR?** — FR-XXX / none / partial
3. **Covered by existing TC?** — TC-XXX / none / partial
4. **Classification** — exactly one of:
   - `new-feature` — introduces behavior not covered by any existing FR
   - `fr-change` — modifies or extends behavior that an existing FR describes
   - `bug-fix` — restores behavior that an existing FR required but was broken
   - `refactor` — no observable behavior change (internal restructure, rename, extract)
   - `undetermined` — cannot classify without more context; state what is missing
   A `−` literal hit in **Impact (mechanical)** that *left a test file* means a text the spec still promises is no longer asserted anywhere in the diff. That file cannot be classified `refactor` unless the spec was amended first — say where (which FR / UX line / TC), or classify it `fr-change`. Tests rewritten to follow the code are the one drift Aitri's detection cannot see by itself; this line is where it becomes visible.

### Step 2 — Output classification table

| File | What changed | FR | TC | Classification | Action |
|------|--------------|----|-----|---------------|--------|

### Step 3 — Propose Aitri commands

For every non-`refactor` entry, propose the exact command:

- `new-feature` → `aitri feature init <descriptive-name>`
- `fr-change` → two sanctioned routes, same gates (re-approving requirements cascades and invalidates ux, architecture, tests, build and deploy either way):
  - *re-derive* — `aitri run-phase requirements --feedback "<what changed and why>"` when the change needs new design/test/build content;
  - *amend in place* — when the code change is a correction the spec must simply follow (a renamed label, a corrected rule, a changed literal): edit EVERY spec occurrence by hand (01_REQUIREMENTS.json, 01_UX_SPEC.md, 03_TEST_CASES.json — grep the old wording; name each file:line you changed), then `aitri complete 1` → `aitri approve 1` and `complete` + `approve` each reset phase in order. `complete` names the artifacts that came back byte-identical; `approve` shows the diff of what changed and the FR delta for what did not. Then `verify-run` + `verify-complete` at HEAD (`complete 5` / `approve 5` refuse without it). Neither route skips verification or the spec amendment.
- `bug-fix` → `aitri bug add --title "<title>" --severity <critical|high|medium|low> --fr <FR-XXX>`
- `undetermined` → describe exactly what information is needed to classify

List commands in dependency order (bug fixes first, then fr-changes, then new features).

### Step 4 — Flag blockers

If any file cannot be classified, explain why and what the user must clarify before you can proceed.

Do not make assumptions about intent — ask.

### Step 5 — Close the cycle

After executing the proposed commands in Step 3, the warning in `aitri status` clears automatically in two cases:

- **Pipeline re-run path:** for any `fr-change` or `new-feature`, re-approving Phase 4 at the end of the re-run advances the baseline **over the files the new `04_BUILD_REPORT.json` declares**. A committed file the report does not declare holds the baseline and is named at approve time — declare every file the route touched, or close it through the maintenance path below.
- **Maintenance path:** if every entry is `refactor`, a `bug-fix` that has been registered *and* verified in `BUGS.json`, or a file already declared in the approved `04_BUILD_REPORT.json` (committed after `approve build`), the pipeline did not need spec changes. Run:

  ```
  # 1. Commit every fix first. --resolve stamps the baseline at HEAD and
  #    refuses to run while behavioral files are uncommitted.
  git add -A && git commit -m "fix: ..."
  # 2. Prove the committed code still passes.
  aitri verify-run && aitri verify-complete
  # 3. Advance the baseline.
  aitri reconcile --resolve
  ```

  `reconcile --resolve` performs mechanical gates (tests passing, no open critical/high bugs, **clean working tree of behavioral files**) plus a human TTY confirmation, then advances the baseline to current HEAD without cascading Phase 5.

  If `verify-run` forces a code edit (e.g. a linter reorders imports), commit that edit **before** `--resolve` too — the baseline is the committed HEAD, so an uncommitted edit re-triggers `reconcile` the moment you commit it, costing a second cycle.

Do NOT use `--resolve` if any entry is `fr-change`, `new-feature`, or `undetermined`. Route those through the pipeline first.
