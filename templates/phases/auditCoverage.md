# Requirements Coverage Audit — idea → FR completeness

{{ROLE}}

## Constraints
{{CONSTRAINTS}}

## How to reason
{{REASONING}}

## Project context
- **Directory:** `{{PROJECT_DIR}}`
- **Pipeline state:** {{PIPELINE_STATE}}

{{#IF_SCOPE_NOTE}}
> **Scope:** {{SCOPE_NOTE}}
{{/IF_SCOPE_NOTE}}

{{#IF_DISCOVERY}}
## Approved discovery — the client's intent as the discovery restated it
{{DISCOVERY}}

> The discovery is a RESTATEMENT. Where the original brief below states a success criterion or a need in its own words, **the client's words win**: a discovery that quantified, qualified or scoped a criterion ("visible oscillations" → "one local maximum within 1000 ticks") has already narrowed the intent, and every FR derived from it inherits the narrowing. Name each such weakening explicitly in your findings.
{{/IF_DISCOVERY}}

{{#IF_ORIGINAL_BRIEF}}
## Original brief (absorbed from IDEA at Phase 1)
{{ORIGINAL_BRIEF}}
{{/IF_ORIGINAL_BRIEF}}

{{#IF_IDEA}}
## Raw IDEA / seed
{{IDEA}}
{{/IF_IDEA}}

{{#IF_REQUIREMENTS_SUMMARY}}
## Functional requirements to check coverage against (summary — read the full file)
{{REQUIREMENTS_SUMMARY}}
{{/IF_REQUIREMENTS_SUMMARY}}

## Coverage Audit Protocol
1. Read the FULL artifacts, not just the summaries above: `{{ARTIFACTS_BASE}}/00_DISCOVERY.md` (if present), `{{ARTIFACTS_BASE}}/01_REQUIREMENTS.json` (its `original_brief` and `functional_requirements`), and any seed brief still on disk (`{{IDEA_FILE}}`). The summaries are orientation, not proof.
2. **Success criteria first.** List every success criterion the ORIGINAL brief / seed states (its `## Success Criteria`, or its own success wording), then the discovery's version of each, then the FR(s) that carry it and their priority. Any quantification, qualifier or scope the discovery or the FR added that the client did not state is a finding (narrowed intent), even when the audit later marks the need COVERED.
3. **Re-derive the needs YOURSELF, first — before looking at the agent's map.** Extract every client-expressed need + the explicit out-of-scope boundaries straight from the seed/discovery/brief. Do this independently so your list is not anchored to what the agent already wrote.
4. Trace each need to an FR — COVERED / PARTIAL / UNCOVERED.
5. **Diff your list against the agent-declared coverage map (shown after this protocol, if present).** Only now look at the agent's map — your step-3 derivation must already be done, so it is not anchored to the agent's. This is the highest-value step:
   - **(a) Dropped need** — a need YOU derived that is absent from the coverage map (and from the FRs / no_go_zone). This is the silent scope loss the map exists to surface: report it UNCOVERED.
   - **(b) Wrongly excluded** — a map entry disposed `out_of_scope` that the seed actually requires. Report it as a mis-disposition.
   - **(c) Hollow coverage** — a map entry whose FR id does not actually cover the stated need (the FR is about something else). Report it PARTIAL/UNCOVERED.
   A need the map omits AND you also miss is the residual the map cannot catch — which is why your independent re-derivation in step 3 comes first.
6. Run the skeptical pass — drop genuinely out-of-scope and renamed-but-covered needs.
7. Append surviving gaps to the "Requirements Coverage" section of AUDIT_REPORT.md.
8. Present the Coverage Summary below.

{{#IF_COVERAGE_MAP}}
## Agent-declared coverage map (`disposition ← need`) — for step 5 ONLY
The Phase-1 agent's OWN claim of "every need → where it went". Do NOT read this until your step-3 re-derivation is complete — it is the thing you are auditing, not a source. Diff your independent list against it (step 5).
{{COVERAGE_MAP}}
{{/IF_COVERAGE_MAP}}

## Coverage Summary
After writing AUDIT_REPORT.md, present this to the user:

```
─── Requirements Coverage Audit ────────────────────────────
Project:        {{PROJECT_NAME}}
Needs traced:   [N]
  Covered:      [N]
  Partial:      [N]  ← FR covers part, sub-capability missing
  Uncovered:    [N]  ← client asked, no FR covers it
Top gap: [one sentence — the most important uncovered need, or "none"]
────────────────────────────────────────────────────────────
Next: re-open Phase 1 to add the missing FRs, OR record each as an explicit out-of-scope decision.
```

## Output: append to `{{ARTIFACTS_BASE}}/AUDIT_REPORT.md`
Use exactly this heading:

### Requirements Coverage
Each gap:
  **[GAP-N]** `[UNCOVERED|PARTIAL]` — the client need (quote the source line)
  - Source: `00_DISCOVERY.md` / `original_brief` / "the seed brief" — quote the exact line. Refer to the seed as "the seed brief", not by filename: after approve 1 it is archived and its content lives in `01_REQUIREMENTS.json#original_brief`
  - Status: UNCOVERED (no FR covers it) | PARTIAL (FR-id covers X, missing Y)
  - Action: re-open Phase 1 to add an FR, OR record an explicit out-of-scope decision with a one-line reason

  _(If no gaps: write "Complete — every traced need maps to an FR or an explicit out-of-scope line." and list what you traced, so completeness is evidenced, not assumed.)_

## Human Review — before acting on the findings
  [ ] Every gap quotes the exact source need (not paraphrased)
  [ ] Out-of-scope needs are excluded, not reported as gaps
  [ ] Partial covers name the specific missing sub-capability
  [ ] No invented scope — only needs the client actually expressed
  [ ] Each gap has a clear action — add the FR (re-open Phase 1) or record the out-of-scope decision
