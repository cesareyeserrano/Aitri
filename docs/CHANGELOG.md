# Aitri — Changelog

> Published version history. Format: [version] — date — what shipped.
> **Current scheme: stable semver from `2.0.0`** (promoted 2026-07-13, ADR-078); **the npm-published line starts at `2.0.1`** — the registry already held an abandoned, contract-incompatible `2.0.0` from the original 2026-03 attempt (see [the archive](archive/CHANGELOG-2.0-and-earlier.md)), and npm never permits reusing a published version number. `git`/GitHub Releases are tagged `v2.0.0` (the real stable-promotion point); the installed CLI reports `2.0.1`+ once installed from npm. Install from GitHub main (`npm i -g github:cesareyeserrano/Aitri`) or from the npm registry (`npm i -g aitri`). Contract changes are marked additive/breaking in `docs/integrations/CHANGELOG.md`.
> Older entries are archived per release line in [`docs/archive/`](archive/), verbatim: [2.2.0 canary line](archive/CHANGELOG-2.2.0-rc.md) · [2.1.0 line](archive/CHANGELOG-2.1.md) · [2.0.1, 2.0.0, its alpha/rc channel, the 0.1.x era and the 2026-03 entries](archive/CHANGELOG-2.0-and-earlier.md). When a line is promoted, its rc entries collapse into one stable entry here and move to the archive.

---

## [2.2.0] — 2026-12-22 — stable promotion of the 2.2.0 canary line (rc.1–rc.35)

Owner-called promotion after field validation on a real consumer project (T-Ledger,
2026-12-18: the rc.24–rc.33 routes run end to end on a 33-feature pipeline; the rehearsal's
four finds were fixed at the root in rc.34, the two usability finds in rc.35). No code
change versus `2.2.0-rc.35` — version identity only. Contract changes across the line are all
`— additive` (`docs/integrations/CHANGELOG.md`). What the line shipped (rc entries in
[the archive](archive/CHANGELOG-2.2.0-rc.md)):
- **Verification you can trust** — the verdict is bound to the commit it certified (ADR-085), captured to a file not a pipe (ADR-088), a non-zero runner exit is a red run (ADR-095), TC ids are unique across pipelines (ADR-092), one root run covers the sealed features it ran (ADR-093), reconcile keeps a fresh verdict (ADR-094); root gates see blocking bugs in every scope (ADR-086).
- **Change that stays honest** — approving build seals only the files its report declares (ADR-096); an edited or re-derived artifact shows its diff at approve (ADR-097); the amend route on a sealed project is safe and taught, with measured impact facts on `--resolve` (ADR-098); reconcile judges paths in the pipeline frame.
- **The human sees what they approve** — one-to-three-line `IN SHORT` summary above the y/N, the narrowing sentences (debt, success criteria) printed at the gate (ADR-100), approval history kept past the event cap with its transport (ADR-099).
- **Better specs and briefings** — discovery as a dialogue, argued coverage exclusions, NFR/AC-complete test plans, a compact test-plan projection in every briefing, four test-craft rules, backlog/bug records that can be amended (ADR-090/091), creation order and `features/INDEX.md` (ADR-089), CI run state in `validate` (ADR-087), `/aitri` slash command for Claude Code.

Upgrade: `aitri adopt --upgrade` per project (schema is already canonical — version string
only), then refresh the agent instruction files. A verify seal recorded before rc.21 over a
non-zero runner exit resets at the next `verify-run`.

