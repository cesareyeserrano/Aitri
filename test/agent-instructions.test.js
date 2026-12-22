/**
 * Load-bearing clauses of `templates/AGENTS.md`.
 *
 * That file is rendered once per project (its layout paths) and written IDENTICALLY to
 * `AGENTS.md` / `CLAUDE.md` / `GEMINI.md` / `.codex/instructions.md`, so it is the one surface
 * where a deleted sentence silently changes how other teams' agents operate — and it is pure
 * prose, which means nothing mechanical defends it. Existing tests only check that the four
 * files EXIST and are identical (`init.test.js`, `layout.test.js`); none pinned their content,
 * so a clause could be dropped in an edit with the whole suite green.
 *
 * Pinned here: the clauses whose absence would make an agent do measurable damage to a real
 * project — not the whole file (that would freeze prose and make every wording improvement a
 * test failure). Each pin names the damage, so a future edit can tell "this rewrite keeps the
 * rule" from "this rewrite lost it".
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { render } from '../lib/prompts/render.js';
import { layoutEmissionVars } from '../lib/state.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const AGENTS = fs.readFileSync(path.join(ROOT, 'templates', 'AGENTS.md'), 'utf8');

describe('templates/AGENTS.md — verification discipline clauses', () => {
  // VERIFY-EXIT-GATE-0928 (rc.21, ADR-095). Field: five seals on a runner exit 1 with zero parsed
  // failures — the agent read the divergence note and sealed anyway, because the rules said the
  // exit code was informational.
  it('states that a non-zero runner exit is a red run even with green parsed TCs, and forbids forcing exit 0', () => {
    assert.match(AGENTS, /a non-zero exit is a red run even when every parsed TC passed/i,
      'the gate must be stated where the agent reads the rules, or it seals on the old belief');
    assert.match(AGENTS, /do not wrap the runner to force exit 0/i,
      'the invisible laundering path must be named as forbidden');
    assert.match(AGENTS, /explained by a threshold coverage gate/i,
      'the one exemption must be stated so the agent does not chase a phantom failure');
  });

  // TEST-CRAFT-0904. Field: one project logged 9 kernel OOM events in 7 days from verify-runs
  // overlapped by hand, and two of its bugs (shared test-DB accounts, a shared planted probe)
  // were CAUSED by two copies of the suite running on one tree — not by the product.
  it('forbids running two verify-runs at once, and says why the failures are not real', () => {
    assert.match(AGENTS, /Never run two `verify-run`s at the same time/i,
      'without this, an agent parallelises verification and manufactures failures');
    assert.match(AGENTS, /dispatches strictly in series/i,
      'the serialization inside one run is the premise — it must be stated, not assumed');
    assert.match(AGENTS, /belong to neither run/i,
      'the key insight: the resulting failures are not attributable to either pipeline');
    assert.match(AGENTS, /same ports, the same test database and the same build output/i,
      'the shared resources must be named — that is what makes the rule checkable');
  });

  // VERIFY-FANOUT-0915 / ADR-093 (rc.18). Without this clause an agent walks every feature
  // after a merge: ~9 min per feature, and in the measured project that was ~16 h of re-runs
  // that caught nothing.
  it('directs re-verification to the ROOT first and forbids walking every feature', () => {
    assert.match(AGENTS, /re-run `verify-run` — at the ROOT first/i,
      'the root run is what covers the sealed features; ordering is the whole point');
    assert.match(AGENTS, /Do not walk every feature/i,
      'the explicit prohibition is what stops the N-rung march');
    assert.match(AGENTS, /covered by root @/,
      'the agent must recognise the state it will see in status/resume');
    assert.match(AGENTS, /only.*for the features the ladder still lists/i,
      'the exception must be bounded to what Aitri still asks for');
  });

  // ADR-085 Addendum 2 (rc.15): the verdict binds to the commit the run STARTED on.
  it('states the verdict binds to the code it certified, and forbids committing mid-run', () => {
    assert.match(AGENTS, /do not commit mid-run/i,
      'a commit during the run would otherwise be stamped as certified though nothing ran on it');
    assert.match(AGENTS, /commit first, then verify/i,
      'a verify over uncommitted code is non-portable — the rule must render');
  });

  // ADR-069: the results file is hash-bound. This is the anti-laundering clause.
  // MULTI-TEAM M4b (rc.26). Study `_multi-team-study-0804.md` R1/R3/R5: parallel branches each
  // carrying `.aitri` state conflict on the root file, the verify verdict is stale at the merge
  // join by definition, and root-scope bug/backlog appends collide on ids.
  it('gives parallel-branch merge guidance: hand-resolve the root .aitri, re-verify at the merged HEAD, feature-scope the appends', () => {
    assert.match(AGENTS, /Parallel branches that each carry `\.aitri` state/i);
    assert.match(AGENTS, /ROOT `\.aitri` MAY conflict — only when both branches ran root-scope state-writing commands/i,
      'R1 was retracted in the study: feature work alone does not touch the root file');
    assert.match(AGENTS, /verify verdict is stale by definition/i, 'the merged HEAD is a commit nobody verified');
    assert.match(AGENTS, /never resolve a `\.aitri` conflict with `--ours`\/`--theirs` blindly/i);
    assert.match(AGENTS, /never with `rehash`, which here is the laundering path/i, 'drift after a merge is a fail-safe, not noise');
    assert.match(AGENTS, /a fresh checkout cannot \(it has no baseline and auto-stamps one at HEAD\)/i, 'R4: reconcile shows the merge diff on one machine only');
    assert.match(AGENTS, /add bugs and backlog items at FEATURE scope/i);
  });

  it('forbids hand-writing or editing the results file', () => {
    assert.match(AGENTS, /do not hand-write or edit that file/i,
      'the one instruction that keeps 04_TEST_RESULTS.json evidence rather than narrative');
  });
});

describe('templates/AGENTS.md — every layout placeholder is one the generator supplies', () => {
  // The template is NOT copied byte-for-byte: `writeAgentFiles` renders it through
  // `render('AGENTS', layoutEmissionVars(config))` so each project reads its OWN paths.
  // `render()` blanks a key it was not given (by design), so a placeholder invented or
  // mistyped here does not fail anything — it ships a sentence with a hole in it to every
  // consumer project, with the whole suite green. That is the defect this pins.
  const LAYOUTS = [
    ['flat layout',           { layoutRoot: '',      artifactsDir: 'spec' },              ['IDEA.md', 'features/<name>/', 'BACKLOG.md']],
    ['contained layout',      { layoutRoot: 'aitri', artifactsDir: 'aitri/product/spec' }, ['aitri/product/IDEA.md', 'aitri/features/<name>/', 'aitri/BACKLOG.md']],
    ['root-level artifacts',  { layoutRoot: '',      artifactsDir: '' },                   ['IDEA.md']],
  ];

  for (const [label, config, expectedPaths] of LAYOUTS) {
    it(`${label}: renders with no placeholder left unresolved`, () => {
      const out = render('AGENTS', layoutEmissionVars(config));
      assert.doesNotMatch(out, /\{\{[A-Z_]+\}\}/,
        `a {{KEY}} survived rendering — layoutEmissionVars does not supply it, so it would reach consumer projects as literal text`);
      for (const p of expectedPaths) {
        assert.ok(out.includes(p),
          `the rendered instructions must name this layout's real path "${p}" — a blanked key leaves the sentence pointing nowhere`);
      }
    });
  }

  it('the rendered file differs per layout — the paths are not hardcoded', () => {
    const flat      = render('AGENTS', layoutEmissionVars({ layoutRoot: '',      artifactsDir: 'spec' }));
    const contained = render('AGENTS', layoutEmissionVars({ layoutRoot: 'aitri', artifactsDir: 'aitri/product/spec' }));
    assert.notEqual(flat, contained,
      'if these match, the layout placeholders stopped being placeholders and every project gets one layout’s paths');
  });
});
