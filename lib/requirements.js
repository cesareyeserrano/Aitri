// Single source of truth for "does this requirement count as a hard-block MUST?".
//
// A requirement is MUST when it is explicitly priority:"MUST", OR when it is a
// regression NFR (category:"Regression"). A Must-Not-Break commitment is a MUST by
// definition, so it is enforced even when the agent omits priority — REG-GATE-0621:
// the canonical NFR schema (templates/phases/requirements.md) historically omitted
// `priority`, so a regression NFR written per that schema got priority:undefined and
// silently escaped every MUST gate (forced-TC at Phase 3, traceability at Phase 5,
// the deploy advisory) while still looking documented and rigorous. The category arm
// makes `category:"Regression"` mechanically load-bearing — it was decorative before.
//
// FRs have no `category` field, so the category arm never changes FR behavior.
// Match `category` case/whitespace-insensitively: an agent typo like "regression" or
// "Regression " must not let a Must-Not-Break NFR silently escape the MUST gates (ADV-0622-06).
export function isMustRequirement(r) {
  // Guard the type: a hand-authored non-string `category` (array/number/object) must degrade
  // to "not a regression", not throw — the strict-equality original never crashed, and
  // verify-complete has no try/catch around this filter (ADV-0622-06 follow-up).
  const cat = typeof r?.category === 'string' ? r.category.trim().toLowerCase() : '';
  return r?.priority === 'MUST' || cat === 'regression';
}

// Single source of truth for the claim-vs-evidence rule, shared by the Phase-5 deploy gate
// (phase5.js validate) AND the `aitri export traceability` renderer (export.js). They MUST agree:
// the gate REJECTS a high compliance claim not backed by test evidence, so the rendered matrix has
// to FLAG that same claim, not print it as authoritative QA truth. AUDIT-0629-E: export kept its own
// copy that also accepted "manual", so it rendered a clean "complete" over an FR the gate rejects.
// One definition here, imported by both — they can no longer drift.
//   A compliance entry whose level is in HIGH_COMPLIANCE_LEVELS is evidence-backed only when its
//   FR's fr_coverage status is in EVIDENCE_OK_STATUSES. A verified manual TC is recorded pass →
//   status "covered"; a pending "manual" is NOT acceptable evidence.
export const HIGH_COMPLIANCE_LEVELS = new Set(['complete', 'production_ready']);
export const EVIDENCE_OK_STATUSES   = new Set(['covered']);

// Single source of truth for "do these requirements force the UX phase before Architecture?".
// The FR-type list (ux/visual/audio) is the divergence-prone bit (UPLAN-0703 D4): approve.js
// (the `approve requirements` next-action) and snapshot.js (the status/resume ladder) both read
// it. snapshot.js's own comment said "Mirror the exact detection approve.js uses" — and one
// divergence was already caught (ADV-0622-29), where approve steered to `run-phase ux` while a
// later `status` pointed straight at Architecture (the architect would then design without the
// UX spec). One definition here, imported by both — they can no longer disagree on what counts.
//   Type-guarded: a hand-authored non-string `fr.type` (number/array/object) degrades to "not a
//   UX type" instead of throwing — both former copies used `fr.type?.toLowerCase()`, which throws
//   on a numeric type; the throw was swallowed by each call site's try/catch (→ uxRequired false).
//   For an all-malformed FR set the outcome is unchanged (false). The one reachable difference is a
//   MIXED set (a non-string type sitting before a valid ux/visual/audio FR): the old `.some` could
//   throw before reaching the real UX FR and steer false; this never loses that steer (it moves
//   false→true toward the correct answer — a real UX FR SHOULD force the UX phase). Never true→false.
export const UX_REQUIRING_FR_TYPES = new Set(['ux', 'visual', 'audio']);
export function hasUxRequiringFr(reqs) {
  return (reqs?.functional_requirements || [])
    .some(fr => UX_REQUIRING_FR_TYPES.has(typeof fr?.type === 'string' ? fr.type.toLowerCase() : ''));
}

// Single source of truth for the security-NFR predicates (SEC-THREADING-0722). Three gates
// and two nudges key on the same two questions — "did this project declare a security
// posture?" and "is any of it an active promise (vs an explicit exclusion)?" — so the
// classification must live in ONE place: the phase-1 decision gate, the phase-2
// Security-Design body gate, the verify security-gate nudge, and audit.js's
// buildSecurityNfrSummary (which feeds the resume nudge and the audit-security briefing)
// all import from here. Divergence here is the exact drift class this module exists to
// prevent (see hasUxRequiringFr above).
//
// Exclusion idiom: an NFR whose `requirement` (or legacy `title`) OPENS with
// "Not applicable" / "N/A" / "Does not apply" / "No aplica" is an explicit exclusion
// decision — a recorded "security does not apply here", not a promise to protect.
// ("no aplica" is intentional non-English: Spanish-authored requirement sets are a
// supported input — same precedent as the bilingual vague-title gates.)
// The phrase must be terminated — ":", ".", ";", end-of-text, or a dash PRECEDED BY
// WHITESPACE ("Not applicable — offline tool") — so that a real promise that merely
// STARTS with those letters is never silently classified as an exclusion. A comma and
// an unspaced hyphen are deliberately NOT terminators (rc.7 adversarial finding):
// "Not applicable, except the login form which must validate all input" is an
// exclusion-with-exception — i.e. a PROMISE — and "NA-region access control must…" /
// "Not-applicable-fields must be encrypted" are promises that only look like the idiom.
// All of those classify ACTIVE. Mis-exclusion silently disables blocking gates (the bad
// direction); mis-active costs one teaching rephrase (the safe one).
// Leading markdown decoration (quotes, bullets, emphasis) is stripped before matching.
export const SECURITY_EXCLUSION_RE =
  /^(?:not[\s-]*applicable|n\/?a|does\s+not\s+apply|no\s+aplica)(?:\s*[:.;]|\s+[—–-]|\s*$)/i;

export function securityNfrText(n) {
  const raw = n?.requirement ?? n?.title ?? '';
  return typeof raw === 'string' ? raw : String(raw);
}

export function isSecurityExclusion(n) {
  const text = securityNfrText(n).replace(/^[\s>*_•-]+/, '');
  return SECURITY_EXCLUSION_RE.test(text);
}

// All NFRs that carry the security category — the "posture was decided" set
// (an explicit exclusion still counts as a decision).
export function securityNfrs(reqs) {
  return (reqs?.non_functional_requirements || [])
    .filter(n => typeof n?.category === 'string' && /security/i.test(n.category));
}

// The declared security PROMISES — security-category NFRs minus explicit exclusions.
// Non-empty ⇒ the project owes a real security design (phase 2), a mechanical re-check
// (verify nudge), and eventually an adversarial audit (resume nudge).
export function activeSecurityNfrs(reqs) {
  return securityNfrs(reqs).filter(n => !isSecurityExclusion(n));
}

// Security-typed FRs force the posture decision even in a feature sub-pipeline
// (a feature adding an auth endpoint must not inherit "not applicable" silently).
export function hasSecurityFr(reqs) {
  return (reqs?.functional_requirements || [])
    .some(fr => typeof fr?.type === 'string' && /security/i.test(fr.type));
}

/**
 * Acceptance-criterion ids Phase 1 declares (`user_stories[].acceptance_criteria[].id`) that NO
 * test case references via `ac_id`. ONE predicate for two gates (rc.28, WORKPLAN-1215 C1 / D4):
 * `complete 3` blocks on it (the plan is written — fix it there) and `verify-complete` reports
 * the same ids as `untested` in `ac_coverage` (ADR-041). Before, only verify-complete checked,
 * so a gap authored in Phase 3 surfaced three phases later and cascaded (lab 5: eight commands).
 * Returns [] when Phase 1 declares no structured AC ids (nothing to measure — no hollow gate).
 */
export function untestedAcIds(requirements, testCases) {
  const declared = [];
  for (const us of (requirements?.user_stories || []))
    for (const ac of (us?.acceptance_criteria || []))
      if (ac && typeof ac === 'object' && typeof ac.id === 'string' && ac.id.trim()) declared.push(ac.id);
  if (!declared.length) return [];
  const referenced = new Set(
    (Array.isArray(testCases) ? testCases : [])
      .map(tc => (tc && typeof tc.ac_id === 'string') ? tc.ac_id : null)
      .filter(Boolean)
  );
  return declared.filter(id => !referenced.has(id));
}

// ── Phase-5 verify gate (WORKPLAN-1215 A2 / rc.30) ──────────────────────────────
/**
 * The deploy phase attests compliance FROM test results, so it must not be completed or
 * approved over a tree verify has not certified. Before rc.30 the only check lived in
 * `run-phase 5`; `complete 5` accepted the stale 04_TEST_RESULTS.json after a cascade (the
 * cascade deletes `verifyResultsHash`, so the results binding read `no-stamp`, which the
 * validator tolerates) and `approve 5` never read `verifyPassed` at all. The in-place amend
 * route (edit → complete → approve, no run-phase) therefore sealed a deploy phase with no
 * verify — found by the Track A2 panel, all three seats. One predicate, three callers.
 * Returns the refusal message, or null when the gate is satisfied.
 */
export function deployVerifyGate(config, { verb = '', arg = '' } = {}) {
  if (config?.verifyPassed === true) return null;
  return `Phase 5 requires test verification first.\nRun: aitri ${verb}verify-run${arg}  →  aitri ${verb}verify-complete${arg}`;
}

// ── FR delta since a phase's last approval (rc.23 Cause C, shared since rc.30) ──
/**
 * Which FR ids were added / removed / modified (text, priority, AC) between the snapshot
 * taken when `phaseKey` was last approved and the requirements as they are now. One
 * reader for the run-phase re-derivation hint AND the informed re-confirmation at approve
 * (Track A2) — both must name the same ids. `null` when no snapshot exists for the phase
 * (approved before rc.23 / phase 1 itself) or the requirements do not parse.
 */
export function frDeltaSince(config, phaseKey, reqs, computeFrContentHashes) {
  const snap = (config?.frSnapshots || {})[String(phaseKey)];
  if (!Array.isArray(snap) || !reqs) return null;
  const cur     = new Set((reqs.functional_requirements || []).map(fr => fr?.id).filter(Boolean));
  const prev    = new Set(snap);
  const added   = [...cur].filter(id => !prev.has(id));
  const removed = [...prev].filter(id => !cur.has(id));
  const prevHashes = (config.frContentSnapshots || {})[String(phaseKey)];
  const modified = prevHashes && typeof prevHashes === 'object' && typeof computeFrContentHashes === 'function'
    ? Object.entries(computeFrContentHashes(reqs))
        .filter(([id, h]) => prev.has(id) && cur.has(id) && prevHashes[id] && prevHashes[id] !== h)
        .map(([id]) => id)
    : [];
  // `contentKnown` false: an id-only snapshot (pre-rc.23) cannot tell a modified FR from an intact one.
  const contentKnown = !!prevHashes && typeof prevHashes === 'object';
  return { added, removed, modified, contentKnown, any: !!(added.length || removed.length || modified.length) };
}

/** How many times each id appears in an artifact's text — the advisory "02 mentions FR-012 ×3 and is unchanged". */
export function idMentions(text, ids) {
  const out = {};
  const s = String(text || '');
  for (const id of ids || []) {
    const re = new RegExp('(?<![\\w-])' + String(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w-])', 'g');
    out[id] = (s.match(re) || []).length;
  }
  return out;
}


// ── Success criteria (WORKPLAN-1215 C2, rc.33, ADR-100) ────────────────────────────
/**
 * The body of an anchored `## <heading>` section of a markdown artifact — from the heading
 * line to the next `## ` heading (`### ` sub-headings stay inside). Anchored (line start +
 * a word boundary when the heading ends in a word character), never a substring scan
 * (`## Problematic Areas` must not satisfy `Problem`). Fenced code blocks are ignored, so a
 * heading quoted inside ``` is never the section. `null` when absent.
 */
export function markdownSection(md, heading) {
  const text = String(md || '').replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, '');
  const esc  = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tail = /\w$/.test(heading) ? '\\b' : '';
  const re = new RegExp('^##[ \\t]+' + esc + tail + '[^\\n]*\\n([\\s\\S]*?)(?=^##[ \\t]|(?![\\s\\S]))', 'mi');
  const m = text.match(re);
  return m ? m[1] : null;
}

const CRITERION_ITEM_RE = /^ {0,3}(?:\d+[a-z]?[.)]|[-*•])\s+(.*\S)\s*$/;

/**
 * The success criteria a discovery or a seed brief states: the TOP-LEVEL list items
 * (numbered `1.` / `2b.`, or `-` / `*` bullets, indented ≤ 3 spaces) of its
 * `## Success Criteria` section. An item's wrapped continuation lines and its indented
 * sub-bullets are joined into it (a wrapped field criterion cut at the wrap boundary read
 * inverted — adversarial pass, rc.33); checkboxes and markdown emphasis are stripped; each
 * item is clipped to `width` with `…`. Returns `{ items, total }` — `total` counts every
 * item, `items` the first `max`. Shown at `approve discovery` and `approve 1` (lab 1: the
 * discovery weakened the client's criterion and the build declared the rest as debt —
 * neither sentence had reached a human).
 */
export function successCriteria(md, { max = 12, width = 110 } = {}) {
  const body = markdownSection(md, 'Success Criteria');
  if (body === null) return { items: [], total: 0 };
  const raw = [];
  for (const line of body.split('\n')) {
    const m = line.match(CRITERION_ITEM_RE);
    if (m) { raw.push(m[1]); continue; }
    if (!line.trim()) continue;
    if (raw.length && /^\s/.test(line)) {                       // continuation or nested sub-item
      raw[raw.length - 1] += ' ' + line.trim().replace(/^(?:\d+[a-z]?[.)]|[-*•])\s+/, '');
    }
  }
  const clean = (t) => t
    .replace(/^\[[ xX]\]\s*/, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/(?<![\w])[*_](\S[^*_]*?)[*_](?![\w])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  const all = raw.map(clean).filter(Boolean);
  const items = all.slice(0, max).map(t => (t.length > width ? t.slice(0, width - 1) + '…' : t));
  return { items, total: all.length };
}

/** The first `max` success-criteria items (see `successCriteria`). `[]` when the section is absent or has no list items. */
export function successCriteriaItems(md, opts = {}) {
  return successCriteria(md, opts).items;
}
