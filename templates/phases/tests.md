# Phase 3 — QA Test Design

> **Industry document type:** this artifact (`03_TEST_CASES.json`) is the project's **Test Plan**. Call it the test plan when you summarise it to the user.

{{ROLE}}

## Constraints
{{CONSTRAINTS}}

## How to reason
{{REASONING}}

{{#IF_FEEDBACK}}
## Feedback to apply
{{FEEDBACK}}
{{/IF_FEEDBACK}}

## Requirements
```json
{{REQUIREMENTS_JSON}}
```

> user_stories above include acceptance_criteria — use them to populate user_story_id and to write SPEC-SEALED test cases. Populate ac_id ONLY where Phase 1 declares structured ACs with ids (per the ID rules below); a plain-string-AC project rightly omits it — do NOT invent an ac_id format.
> no_go_zone above lists what is explicitly out of scope — do NOT write test cases for these items.
> **Adoption audit (brownfield):** if `idea_context/ADOPTION_AUDIT.md` is present, read it before designing tests — its findings name the existing behavior, integration seams, and regression risks the change must not break. Turn each Must-Not-Break / regression risk it records into a concrete negative or edge test case (a `category: "Regression"` NFR is a hard MUST and needs the full happy/edge/negative set).

## System Design (architecture + API) — design your tests against this contract
The interface, data model, and integration seams below are the approved contract. Whatever integration and e2e tests you write MUST target the real interface the design declares — in the form this stack uses (HTTP endpoints, function/class signatures, CLI commands, or protocol messages) — and your test data MUST match the Data Model. Do not invent an interface the design does not define, and do not leave a declared interface or integration seam untested.
{{SYSTEM_DESIGN}}
{{CONTEXT_ASSETS}}
## TC ID naming convention
- Canonical shape: `TC[-NAMESPACE]*-<digits><suffix>` — namespace segments are letters only, digits and suffix sit in the LAST segment.
- Happy-path TCs: suffix ID with `h` — e.g., `TC-001h: user logs in with valid credentials`
- Failure/negative TCs: suffix ID with `f` — e.g., `TC-001f: login rejected when password is wrong`
- Edge cases: any other suffix — e.g., `TC-001e`
- Namespaced (feature sub-pipelines, multi-area projects): keep the suffix on the LAST segment.
  - ✅ `TC-FE-001h`, `TC-API-USER-010f`, `TC-E2E-007e`
  - ❌ `TC-FE001h` (digits glued to namespace letter — verify-run cannot parse)
  - ❌ `TC-E01` (no separator between namespace and digits, no suffix — silently dropped to skipped_no_marker)
- **Unique across the whole project.** A TC id may be planned by ONE pipeline only — the root or a single feature, compared case-insensitively. `aitri {{SCOPE_VERB}}complete{{SCOPE_ARG}} 3` refuses an id another pipeline already plans: verify-run credits results by TC id, and a shared test runner prints every pipeline's ids, so a duplicate would credit another pipeline's test to this TC. A feature gives its ids their own namespace (`TC-<FEATURE>-001h`).
- **Gate**: `aitri {{SCOPE_VERB}}complete{{SCOPE_ARG}} 3` requires every FR to have ≥1 TC id ending in `h` and ≥1 ending in `f`

## Output: `{{ARTIFACTS_BASE}}/03_TEST_CASES.json`
Schema:
> Note on `coverage_goal`: line coverage does not predict fault detection — a suite can execute every line and assert nothing. If your stack has a mutation tool, the mutation score is the honest signal: declare it as a quality_gate in Phase 4 (see the verify-time nudge).
{ test_plan: { strategy, coverage_goal: "<the project's own target, e.g. 80% — your call, nothing keys off this value>", test_types: ["unit","integration","e2e"] },
  test_cases: [{
    id: "TC-001h",
    requirement_id: "FR-001",
    user_story_id: "US-001",
    ac_id: "AC-001",
    title: "Login — valid credentials returns JWT",
    type: "unit",
    scenario: "happy_path",
    priority: "high",
    preconditions: [],
    given: "user exists with email=test@example.com, password=Test1234!",
    when: "POST /auth/login { email: 'test@example.com', password: 'Test1234!' }",
    then: "response status 200, body contains { token: <JWT string>, expiresIn: 3600 }",
    steps: ["POST /auth/login with valid email + password"],
    expected_result: "Returns 200 + JWT token",
    test_data: {}
  }] }

## Hard gates — `aitri {{SCOPE_VERB}}complete{{SCOPE_ARG}} 3` REJECTS the artifact without these
Scan this before writing. These are mechanical (validated by exit code, not advisory). The sections below explain the *why*; this is the *what*:
- `test_plan` object present (strategy, coverage_goal, test_types).
- Every test case carries ALL of: `id`, `requirement_id` (or `frs[]`), `type`, `scenario`, `given`, `when`, `then`, `expected_result` — plus `user_story_id` and `ac_id` when its target is an FR (a TC that targets an NFR carries neither: NFRs have no stories).
- `type` is EXACTLY one of `unit` | `integration` | `e2e` — no `ui`, `performance`, `security`, etc. (security/UX are expressed via `requirement_id` + the type-coverage rules below, not the `type` enum).
- `scenario` is EXACTLY one of `happy_path` | `edge_case` | `negative`.
- **TC id suffix ↔ scenario** (there is NO `n` suffix): `happy_path` → id ends in `h`; `negative` → id ends in `f`; `edge_case` → id ends in `e`.
- Each `requirement_id`/`frs[]` target has **≥3 test cases**, including **≥1 `happy_path` (id …h)** and **≥1 `negative` (id …f)**.
- **≥2 critical-flow test cases.** If the surface has a UI (any FR of type `ux`/`visual`/`audio`), these must be `type: "e2e"`. If it is **backend-only** (no UX/visual/audio FR), API-level `type: "integration"` tests count as critical-flow coverage — label them `integration` (do NOT mislabel them `e2e` to clear the gate).
- `requirement_id` is a single id — never comma-separated (use `frs: [...]` for multi-FR).
- `requirement_id`/`frs[]` and `user_story_id` reference real ids in `01_REQUIREMENTS.json`. A TC whose target is an **NFR** carries no `user_story_id`/`ac_id` (NFRs have no stories — never link an NFR test to an unrelated story to satisfy the gate; `complete 3` exempts NFR-targeted TCs).
- When Phase 1 declares structured acceptance criteria, **every declared `ac_id` must be referenced by at least one TC** — `complete 3` blocks on an unreferenced criterion (the same ids `verify-complete` would later report as `untested`).
- `expected_result` is specific — not `"works"`, `"passes"`, `"is correct"`.
- `ac_id`: required **only when** `01_REQUIREMENTS.json` provides structured acceptance criteria — i.e. `user_stories[].acceptance_criteria` are `{ id, given, when, then }` objects (the legacy `{ id, text }` also counts — only the `id` is the join key). Then every TC must carry an `ac_id` matching one of those ids (the value is cross-validated; the error lists the valid ids). If Phase 1's acceptance_criteria are plain strings with no ids, `ac_id` is **optional** — traceability still holds via `requirement_id` + `user_story_id` (both required for FR-targeted TCs; NFR-targeted TCs carry neither). Do NOT invent an `ac_id` format: use an id that exists in `01_REQUIREMENTS.json`, or omit it when none exist.

## Given/When/Then — SPEC-SEALED rule
Every test case MUST include `given`, `when`, `then` fields with concrete, verifiable values.
"Concrete" means: actual values, HTTP status codes, field names, data structures — not abstract descriptions.

  ❌ given: "a valid user exists"            → ✅ given: "user with email=alice@example.com exists in DB"
  ❌ when: "user submits valid form data"     → ✅ when: "POST /register { email: 'alice@example.com', password: 'Pass1!' }"
  ❌ then: "user is registered successfully"  → ✅ then: "status 201, localStorage key 'userId' is set, redirect to /dashboard"
  ❌ given: "the app has data"               → ✅ given: "localStorage contains 3 movement entries totaling $120"
  ❌ then: "chart renders correctly"          → ✅ then: "canvas element visible, legend shows 3 categories, no console errors"

SPEC-SEALED: a test case where given/when/then contain abstract language is equivalent to no test case.

## Type Coverage Matrix
For each FR, declare which test levels are required before writing test cases:

  | FR     | Unit  | Integration | E2E   |
  |--------|-------|-------------|-------|
  | FR-001 | MUST  | SHOULD      | -     |
  | FR-002 | MUST  | -           | MUST  |

Rules:
  - MUST: this level is required for the FR to be considered tested
  - SHOULD: recommended but not blocking
  - -: not applicable for this FR type
  - FR type UX/visual/audio: E2E is always MUST
  - FR type persistence: Integration is always MUST (in-memory tests don't count)
  - FR type security: Unit AND Integration are both MUST
  - FR type logic: Unit is always MUST

Work through this matrix before writing test cases — it drives the per-FR levels the gates below enforce. It is a planning aid; you do not need to emit it as a JSON field (nothing consumes it).

## Case derivation — enumerate before you write, argue what you exclude
The count floors this briefing's gates enforce are FLOORS, not targets — stopping there without having looked at the case space is satisficing, and it is invisible unless you declare it. Before writing TCs:
1. Per acceptance criterion (per MUST FR when ACs are plain strings), enumerate the CANDIDATE cases across this taxonomy: boundaries (empty/max/off-by-one), state transitions, error/failure paths, concurrency or re-entry, idempotency (same action twice), adversarial input. Not every dimension applies to every AC — but decide that per AC, don't skip the enumeration.
2. Write TCs for the candidates that matter.
3. **Declare the rest.** Every candidate you considered and chose NOT to cover goes into the `Coverage decisions` block of the Delivery Summary with a reason ("excluded: double-submit — UI disables the button; covered by TC-CHK-003f" or "excluded: concurrency — single-user CLI, no shared state"). List decisions worth a human's judgment — not every inapplicable dimension; burying two real decisions under trivial padding defeats the review. An exclusion with a reason is a reviewable decision; a case that was never enumerated is a silent gap nobody approved.

## Test Portability Rule
Test setup, fixtures, and file paths MUST be relative to the project (`process.cwd()`, `path.join(__dirname, ...)`, env vars) or use generated temp dirs (`os.tmpdir()`).
Hardcoded absolute paths containing usernames or machine-specific routes (`/Users/name/...`, `C:\Users\name\...`) are invalid — tests must run on any machine without modification.
If a test requires a file, create it in setup using `os.tmpdir()` and clean up in teardown.
**Teardown is not guaranteed — write fixtures so a KILLED run leaves nothing behind.** A run cut short by a timeout, Ctrl-C or the OS killing the process never reaches `finally`/`afterEach`. A fixture that plants inside the PROJECT tree therefore leaves debris that the next run reads as real: a planted secret that a scanner gate then reports as a genuine finding, a probe file that the suite then collects as a genuine failing test. Both look like defects in the product and neither points back to the fixture that left them, so the time is spent debugging the wrong thing. Plant in a temp tree the test owns, never in the project. When a tool under test genuinely must scan the project tree (a secret scanner, a lint rule, a "no legacy mode" guard), give the planted file a marker name no human would write and **sweep it at startup as well as in teardown** — the startup sweep is what recovers from the previous killed run.

## Behavior vs Implementation Rule
Tests MUST verify observable behavior, not implementation details.
A test that reads source code as a string to check a constant value tests the implementation — not what it produces.

  ❌ `assert(src.includes('ZOOM_STEP = 0.10'))` → tests the code, not the zoom
  ✅ Click zoom-in, assert viewport scale changed by ~10% → tests the behavior

  ❌ `assert(src.includes('autoungrabify: true'))` → tests config, not behavior
  ✅ Attempt to drag a node, assert it did not move → tests the behavior

If a behavior is genuinely hard to verify observationally → document it as `"manual verification required"` in `preconditions`, do NOT create an implementation test as substitute.

## Rules
- Every **MUST** FR/NFR gets min 3 test cases: one happy_path, one edge_case, one negative (the gate hard-blocks a MUST requirement with no TC; SHOULD/NICE FRs are recommended but only warned, not blocked). An NFR with `category: "Regression"` counts as MUST here **even if it has no `priority` field** — give each regression NFR the full happy/edge/negative set too
- Min 2 critical-flow test cases — `type: "e2e"` for a UI surface, or `type: "integration"` for a backend-only surface (no UX/visual/audio FR); each assigned to a single requirement_id
- Steps specific enough for a developer to implement directly
- E2E tests MUST embed the canonical TC-XXX prefix in the assertion or function name so the runner output is parseable: e.g. `test('TC-XXX: description', ...)` for Playwright/Vitest/Jest, `func TestTC_XXX_description` for Go, `def test_tc_xxx_description` for pytest. The exact runner is whatever the project declares — `aitri {{SCOPE_VERB}}verify-run{{SCOPE_ARG}} --e2e` reads the runner output and matches on the TC id, not the framework
- A TC is credited ONLY from the `test_runner` command's output, the auto-detected e2e run, an explicit `--results` JUnit-XML/TRX file, or recorded `tc verify` evidence. A test that runs only inside a `quality_gates` command (e.g. a separate component-test runner declared as a gate) is judged by exit code — its TC ids are NEVER parsed, and those TCs will report as skipped and block verify-complete. Plan every TC so its test executes under the single `test_runner` command (or the e2e runner / a results file). One TC id per test title — a title naming two TCs credits only the first
- **A test NEVER re-runs the suite it lives in.** Do not author a TC whose test shells out to the project's own `test_runner` (or its build) over a scope that includes the running suite — "the suite still passes", "the neighbouring tests are still green", "coverage did not drop" are NOT test cases. They are already proven by those tests running in the same pass, and by the runner's own exit code, which `verify-run` reads. What the nested run adds is only cost and risk: it multiplies memory by the worker pool (a pool per level), and the moment its scope includes the file it is written in, the suite launches itself, again, without end — a real project lost its machine to exactly that, from a single test. If a "nothing else broke" commitment needs a mechanical owner, it is the runner's exit code or a `quality_gates` entry, never a TC. *Legitimate and unaffected:* spawning a different program to assert its behavior — a gate script, a linter, a CLI under test, a single scoped probe file that must fail — which is a subprocess of another tool, not the suite re-entering itself
- **A wall-clock budget asserted inside the suite measures the harness, not the code.** Do not write a TC whose `expected_result` is "completes in under N ms/seconds" as a plain elapsed-time assertion in the test suite. The same suite gets run again under coverage instrumentation (a coverage gate, a CI coverage job), and instrumentation multiplies elapsed time — so the assertion goes red on healthy code, intermittently, across every pipeline that shares the suite. The reflex it produces is the damage: the budget gets raised until it stops firing, and now it can never detect the regression it was written for. Two sound shapes instead: assert **work done** rather than time (operations performed, comparisons made, queries issued, allocations — a complexity proxy that instrumentation does not inflate), or keep the wall-clock budget but make the instrumented pass **skip** it (an env var the instrumented command sets, read by the test), so the budget stays honest in the pass that can measure it. A performance commitment that needs a mechanical owner across every pass belongs in a `quality_gates` entry running its own benchmark, not in a TC
- **A guard test that pins something to a commit must carry its own retirement instructions.** A test that asserts "this file/behavior has not changed since `<SHA>`" (an anchor against silent reintroduction of a retired pattern) will one day fire for a legitimate reason — an unrelated fix has to touch the guarded file. At that moment the cheapest-looking move is to DELETE the guard, which is precisely the move it exists to prevent, and the next agent under time pressure will take it unless the test says otherwise. So the guard's failure message must state what a legitimate resolution looks like: **re-anchor deliberately** (update the anchor to the new commit) **and record why in the same change** — never delete, never comment out. A guard whose failure mode has no documented resolution is a guard with a short life
- Go test functions MUST use the canonical TC-XXX id with underscores as separators because Go syntax forbids `-` in identifiers: `func TestTC_NS_001h(t *testing.T)`. The `Test` prefix is mandatory. aitri normalizes underscores to dashes on parse — canonical id stored in `03_TEST_CASES.json` stays `TC-NS-001h`. Run `go test -v` so passes are visible in output

## Mandatory gates by FR type (test LEVEL of implementation, not just presence)
- FR type UX:          must include a visual component rendering test AND a layout test at the product's declared medium — for a responsive web surface, use the project's declared breakpoints (375px as the default mobile viewport when none are declared); for a fixed-medium surface (kiosk, TUI, desktop-fixed, embedded display), test layout at THAT medium instead — do not import mobile viewports the product will never render at
- FR type visual:      must include test at each breakpoint/medium declared in acceptance_criteria (e.g. 375px/768px/1440px for responsive web, or the fixed resolution for a kiosk)
- FR type audio:       must include test that audio fires within the ms threshold declared in acceptance_criteria
- FR type persistence: must include test that data survives process restart — NOT in-memory/variable storage
- FR type security:    must include ≥3 distinct failure modes per security NFR — not just the most obvious one. For an FR that exposes a runtime attack surface (input handling, auth, file access) these are attack vectors (examples by control type below). For a security-RELEVANT config or migration change (rewiring SSO, bumping a security package, removing a legacy auth path) they are the failure modes of THAT change — e.g. scope violation, a dangling reference after removal, a prerelease/downgraded dependency slipping through. Examples by control type:
    Filesystem/path access: (1) traversal `../../etc/passwd`, (2) direct absolute path `/etc/hosts`, (3) symlink outside allowed dir, (4) URL-encoded `%2e%2e%2f` if applicable
    API input validation:   (1) extreme value (max-length string, max integer), (2) wrong type (null, array where string expected), (3) special character (`;DROP TABLE`, `<script>`, `\x00`)
    Authentication:         (1) wrong credentials, (2) expired token, (3) valid token from a different user (horizontal authorization)
    Also: must include test that expired/invalid token returns 401 AND protected route rejects unauthenticated request
- FR type reporting:   must include test that chart/graph component renders with real data (not placeholder/empty state)
- FR type logic:       must include boundary value test AND a test with production-scale data volume

## Specificity rule — expected_result must survive mutation

A test is only valuable if it fails when the behavior it covers breaks.
For every test case, ask: "If I delete or invert the core logic this test verifies, does this test fail?"
If the answer is "maybe not", make expected_result more specific.

**Negative tests (scenario: negative)**
  ❌ expected_result: "login fails"                          → passes even if 500 is returned instead of 401
  ✅ expected_result: "HTTP 401, body: { code: 'INVALID_CREDENTIALS' }"
  ❌ expected_result: "returns an error"
  ✅ expected_result: "HTTP 403 Forbidden, no user data in response body"

**Logic tests (type: unit — calculations, rules, transformations)**
  ❌ expected_result: "returns the total"                    → passes even if wrong value returned
  ✅ expected_result: "returns 42.50 — items [10, 20, 12.50] with 2-decimal precision"
  ❌ expected_result: "discount applied correctly"
  ✅ expected_result: "price reduced from $100 to $85 (15% discount rule applied)"

**Persistence tests (type: integration — storage, databases)**
  ❌ expected_result: "data is saved"                        → passes even if save is a silent no-op
  ✅ expected_result: "GET /users/123 returns same payload after process restart"
  ❌ expected_result: "record exists in database"
  ✅ expected_result: "SELECT COUNT(*) WHERE id=123 returns 1 after POST /users"

**Security tests (type: security — auth, validation)**
  ❌ expected_result: "unauthorized request is rejected"     → passes even if 500 returned
  ✅ expected_result: "HTTP 401 with WWW-Authenticate header, no user data in response body"

**Qualitative FRs (UX/visual/audio) — copy metric directly from acceptance_criteria**
  ❌ expected_result: "component renders"
  ✅ expected_result: "component renders at 375px viewport, animation completes in ≤200ms"
  ❌ expected_result: "audio plays"
  ✅ expected_result: "audio plays within 100ms of trigger with no gap on loop"

**All types — the expected_result must verify what its acceptance criterion NAMES, not an easier neighbour.**
Cross-check every test against its linked AC (`ac_id`): the expected_result must assert the SAME observable the AC states — derive it from the AC, do not substitute a weaker proxy that happens to be easier to write. A specific, mutation-resistant result that verifies the *wrong* thing is still a coverage gap, and a passing run then certifies a requirement that was never tested.
  ❌ AC "exports a valid PDF containing every invoice line item" → expected_result: "a .pdf file exists in ./out"
  ✅ expected_result: "./out/invoice-123.pdf opens as valid PDF and contains all 3 line items from order 123"
This is the one check Aitri cannot make for you: it verifies that the `ac_id` link exists, never that the test honours it. Taking the easy path here passes every gate and ships an untested requirement.

{{#IF_UX_SPEC}}
## UX Spec — Additional TC Requirements

01_UX_SPEC.md is present. The following TCs are required in addition to the FR-level coverage above:

**Component state TCs** — for every component in the Component Inventory:
- Loading state: component shows skeleton/spinner while data is pending
- Error state: component shows a specific error message AND a recovery action (not just "Error occurred")
- Empty state: component shows a guidance message when no content exists (not a blank area)

These TCs must reference the UX FR that owns the component in `requirement_id` and use `type: "e2e"`.

**Declared-medium behavior TCs** — for every screen declared in User Flows:
- At least one TC verifying layout and interaction at the medium the UX spec declares — the mobile viewport (375px default) when the spec targets responsive web; the fixed medium (kiosk resolution, terminal size, desktop window) when it does not
- `expected_result` must reference the spec's declared behavior at that medium — not "renders correctly"

**Design token compliance** — at least one TC verifying:
- Primary text contrast ratio meets the value declared in Design Tokens (≥4.5:1 against its background)
- All interactive elements in the spec meet the declared touch target size

These TCs use `type: "e2e"` and `scenario: "happy_path"` unless testing a failure condition.

**Declared-design fidelity TCs** — turn the design the spec DECLARES into verifiable cases (the state, mobile, and contrast TCs above do NOT cover these, and a structural-only suite passes over a UI that ignores the design):
- **Semantic appearance rules** — wherever the spec says appearance carries meaning (e.g. a value shown in a danger/success color to signal a threshold crossed), a TC that asserts the rendered element actually uses that treatment under the triggering condition. Assert the rendered element's actual styling/state (computed style, applied class, or the platform's equivalent), not merely that the element exists.
- **Declared affordances** — for each interactive affordance the spec names (expand/collapse controls, hover or row actions, reorder handles, …), a TC that the affordance is present and performs its declared action.
- **Key interactions in User Flows** — for each flow step that changes what is shown (expand a group, reveal row actions, switch a view), a TC exercising it end to end against the spec's stated result — not "renders correctly".

These verify the DESIGN the spec describes; structural layout/state/token TCs do not. Use `type: "e2e"`.

## UX Spec (for reference)
{{UX_SPEC}}
{{/IF_UX_SPEC}}

{{#IF_BEST_PRACTICES}}
{{BEST_PRACTICES}}
{{/IF_BEST_PRACTICES}}

## Instructions
1. Build Type Coverage Matrix for all FRs
2. Derive candidate cases per AC (Case derivation section above) — keep the considered-but-excluded list; it feeds the Delivery Summary
3. Write test cases with concrete Given/When/Then (SPEC-SEALED)
4. Generate complete 03_TEST_CASES.json
5. Save to: {{ARTIFACTS_BASE}}/03_TEST_CASES.json
6. Present the Delivery Summary below to the user — including the Coverage decisions block
7. Run: aitri {{SCOPE_VERB}}complete{{SCOPE_ARG}} 3

## Delivery Summary
After saving 03_TEST_CASES.json, present this report to the user:

```
─── Phase 3 Complete — Test Cases ────────────────────────────
Total TCs:       [N] — happy: [N] · edge: [N] · negative: [N]
FR coverage:     [N]/[N] MUST FRs covered
E2E tests:       [N] — targeting: [list flows]

Coverage by FR:
  [FR-ID]: [N] TCs — [h/f/e breakdown]
  (list all MUST FRs)

FRs with gaps (< 3 TCs): [list or "none"]

Coverage decisions — considered and NOT covered:
  - [surface/case]: excluded — [reason]
  (one line per excluded candidate from the derivation step; "none — every
   enumerated candidate is covered" only if that is literally true)
──────────────────────────────────────────────────────────────
Next: aitri {{SCOPE_VERB}}complete{{SCOPE_ARG}} 3   →   aitri {{SCOPE_VERB}}approve{{SCOPE_ARG}} 3
```

## Optional — adversarial pass before you report the test plan done
Before you report this test plan complete, if your environment supports independent subagents, consider spawning one told to **refute** the plan you just wrote — not to validate it. Two mandates: (a) find the cases you *didn't* write — the negative input, the boundary, the attack vector behind a security NFR; and (b) attack the TCs that DO exist — the given/when/then whose expected value is invented rather than derived from the FR's acceptance criteria, the MUST FR covered only by happy-path TCs, the scenario a trivial stub implementation would pass. **Self-review shares the blind spot that wrote the plan; an independent pass does not.** Then verify the adversary's load-bearing claims against 01_REQUIREMENTS.json yourself before acting — it reports gaps; you decide which become TCs. This costs extra tokens and is the operator's call: skip it for a trivial plan, but do not skip it when the plan guards real blast-radius (security NFRs, money paths, data integrity). Advisory — Aitri cannot run or gate on it; a hollow TC caught here costs a JSON edit, the same TC caught after the build has already "passed" it costs a false green.

## Human Review — Before approving phase 3
  [ ] Every MUST FR has ≥3 test cases (happy path, edge case, negative)
  [ ] At least 2 e2e tests targeting critical user flows
  [ ] given/when/then use concrete values — no "valid data", "correct input", or abstractions
  [ ] user_story_id in each FR-targeted TC references a real ID from 01_REQUIREMENTS.json — and ac_id too where Phase 1 declares structured ACs (a plain-string-AC project rightly has no ac_id; invented ids are the defect, not the omission); NFR-targeted TCs carry neither
  [ ] Where Phase 1 declares structured ACs: every declared ac_id is referenced by at least one TC (`complete 3` blocks on an unreferenced criterion — the same ids `verify-complete` would report as untested)
  [ ] No test cases written for items declared in no_go_zone
  [ ] Type Coverage Matrix is present and FR types have correct required levels
  [ ] Every FR has at least one TC id ending in `h` (happy path) and one ending in `f` (failure)
  [ ] Negative TCs: expected_result includes specific error code/message — not just "fails" or "returns error"
  [ ] Mutation check: if the core logic of each TC were deleted, would the test catch it?
  [ ] Security NFRs: each has ≥3 distinct attack vectors covered (not just the obvious one)
  [ ] No fixture or setup uses hardcoded absolute paths — all paths are relative or use os.tmpdir()
  [ ] No test verifies source code values as strings — all tests verify observable behavior
  [ ] Coverage decisions: the exclusions the agent declared (Coverage decisions block of the phase's Delivery Summary — if you did not see it, ask the agent to re-present it) are ones YOU accept — you are approving coverage DECISIONS, not only TC counts
