/**
 * Module: lib/pipelines-observed
 * Purpose: what a ROOT `verify-run` saw of every other pipeline of the project
 * (VERIFY-FANOUT-0915, ADR-093).
 *
 * A feature's runner is normally the project's whole suite, and so is the root's: one root
 * `verify-run` already EXECUTES every feature's tests. It parses every TC id the suite
 * printed into one map, looks up only its own plan ids (lib/commands/verify.js) and throws
 * the rest away — so the project is then asked for one `feature verify-run` per feature to
 * re-execute the identical suite. This module records what the run saw of each sibling so
 * the snapshot can drop that rung when the evidence is already in hand.
 *
 * It is a RECORD OF AN OBSERVATION, not a verdict and not a seal: it credits nothing, writes
 * to no other pipeline's state, waives no gate, and is rebuilt from scratch by every run.
 * Deliberately conservative — every ambiguity resolves to "not observed", because the cost of
 * a false "covered" is the false-fresh class ADR-085 closed:
 *   - `seen` counts a `pass` and nothing else. A test turned into `.skip`/`todo`/xfail reaches
 *     the map as `skip` in some parsers and is simply absent in others; counting presence
 *     would make a deleted assertion read as evidence, and would do it per stack.
 *   - Exact id match only — no case-insensitive fallback. That fallback exists for a pipeline
 *     crediting its OWN plan (where a second sanity check bounds it); across pipelines it is
 *     one more way to link a result to the wrong TC.
 *   - A TC the sibling's own results accept as manually verified is neither `planned` nor
 *     `missing`: no runner can print it, and its evidence is the sibling's own record.
 *   - An id another pipeline also plans is counted, so the consumer can refuse to conclude
 *     anything about that sibling (ADR-092: a colliding id may be another pipeline's test).
 */

import { projectPipelines, planTCs } from './tc-collisions.js';
import { loadConfig, readArtifact } from './state.js';
import path from 'node:path';

const MAX_LISTED_IDS = 20;   // a capped identity list; the counts carry the routing

/** Ids the pipeline's own 04_TEST_RESULTS.json accepts as manually verified. */
function manuallyVerifiedIds(pipelineDir) {
  try {
    const cfg = loadConfig(pipelineDir);
    const raw = readArtifact(pipelineDir, '04_TEST_RESULTS.json', cfg.artifactsDir || '');
    if (!raw) return new Set();
    const d = JSON.parse(String(raw).replace(/^﻿/, ''));
    return new Set(
      (Array.isArray(d.results) ? d.results : [])
        // `status === 'pass'` too: a TC marked verified-by-hand but NOT passing is still
        // owed evidence. Excluding it from `planned` would quietly drop it from the count
        // a consumer uses to decide the sibling needs nothing more.
        .filter(r => r && r.verified_manually && r.status === 'pass' && typeof r.tc_id === 'string')
        .map(r => r.tc_id)
    );
  } catch {
    return new Set();
  }
}

/**
 * Build the observation record for a root-scope run.
 *
 * @param {string} dir       project root (root scope only — a feature run records nothing)
 * @param {Map<string, {status: string}>} detected  ids parsed from THIS run's output
 * @returns {object|null} `{ [featureName]: { planned, seen, missing, failed, collisions, failed_ids?, missing_ids? } }`,
 *   or null when the project has no sibling pipeline with an automated plan.
 */
export function buildPipelinesObserved(dir, detected) {
  const pipelines = projectPipelines(dir, null);
  if (pipelines.length <= 1) return null;

  // One pass over every plan: the id→pipeline-count map answers "does another pipeline plan
  // this id" in O(1) per id. Asking crossPipelineTCCollisions per sibling would re-read and
  // re-parse all N plans N times (N=300 → 90k parses) for the same answer.
  const plans = new Map();                 // label → [{id, automation}]
  const idPipelineCounts = new Map();      // lowercase id → number of pipelines planning it
  for (const p of pipelines) {
    const tcs = planTCs(p.dir);
    plans.set(p.label, tcs);
    for (const id of new Set(tcs.map(tc => tc.id.toLowerCase()))) {
      idPipelineCounts.set(id, (idPipelineCounts.get(id) || 0) + 1);
    }
  }

  const out = {};
  for (const p of pipelines) {
    if (p.label === 'root') continue;
    const name = path.basename(p.dir);
    const manual = manuallyVerifiedIds(p.dir);
    // Automated, and not already carried by the sibling's own manual-verification record.
    const automated = (plans.get(p.label) || [])
      .filter(tc => tc.automation !== 'manual' && !manual.has(tc.id));
    if (!automated.length) continue;       // nothing a runner could have printed

    const missingIds = [];
    const failedIds  = [];
    let seen = 0, collisions = 0;
    for (const tc of automated) {
      if ((idPipelineCounts.get(tc.id.toLowerCase()) || 0) > 1) collisions++;
      const entry = detected.get(tc.id);   // exact match only, deliberately
      if (entry && entry.status === 'pass') { seen++; continue; }
      if (entry && entry.status === 'fail') { failedIds.push(tc.id); continue; }
      missingIds.push(tc.id);              // absent, skipped, or any non-pass status
    }

    out[name] = {
      planned: automated.length,
      seen,
      missing: missingIds.length,
      failed:  failedIds.length,
      collisions,
      ...(failedIds.length  ? { failed_ids:  failedIds.slice(0, MAX_LISTED_IDS) }  : {}),
      ...(missingIds.length ? { missing_ids: missingIds.slice(0, MAX_LISTED_IDS) } : {}),
    };
  }
  return Object.keys(out).length ? out : null;
}
