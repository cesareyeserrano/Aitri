/**
 * Module: approve brief
 * Purpose: The 1-3 lines printed right above the `approve` y/N (APPROVE-READ-1218).
 *          The approve screen runs ~80 lines and the diff sits far above the prompt; in the
 *          field the human answered without reading any of it. This says what changed, what
 *          to look at, and what `y` does. Facts only: nothing here gates (ADR-098/ADR-099).
 *          Read-only: imports no writer.
 */

import fs from 'fs';
import { execFileSync } from 'child_process';

const FRAGMENT = 60;
const clip = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t);
const list = (arr, cap = 6) => arr.slice(0, cap).join(', ') + (arr.length > cap ? ` … ${arr.length - cap} more` : '');

// Quoting and markdown emphasis around a fragment; never signs, digits or operators.
const trimQuotes = (t) => t.replace(/^[\s*_`"'«»“”]+|[\s*_`"'«»“”,]+$/g, '');

/** The fragment that differs between two lines, with one word of context before it. */
function changedFragment(before, after, strict) {
  const a = before.trim().split(/(\s+)/);
  const b = after.trim().split(/(\s+)/);
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  // Several lines swapped for as many: position alone does not make two lines counterparts.
  if (strict) {
    const words = (t) => t.filter(w => /[\p{L}\p{N}]/u.test(w)).length;
    if (words(a.slice(0, s)) + words(a.slice(a.length - e)) < Math.min(words(a), words(b)) / 2) return null;
  }
  const from = Math.max(0, s - 2);      // tokens alternate word / whitespace
  let x = a.slice(from, a.length - e).join('').trim();
  let y = b.slice(from, b.length - e).join('').trim();
  if (trimQuotes(x) !== trimQuotes(y)) { x = trimQuotes(x); y = trimQuotes(y); }
  // A long unbroken token (minified JSON, a URL) would clip before the difference: start near it.
  if (Math.max(x.length, y.length) > FRAGMENT) {
    let c = 0;
    while (c < x.length && c < y.length && x[c] === y[c]) c++;
    if (c > 20) { x = '…' + x.slice(c - 20); y = '…' + y.slice(c - 20); }
  }
  return { from: x, to: y };
}

/**
 * Read a unified diff: line counts, and the replaced fragments where a hunk swaps N lines for
 * N lines (the only shape where a line has an unambiguous counterpart). Identical replacements
 * are counted, not repeated.
 */
export function readDiff(diff) {
  let added = 0, removed = 0, inHunk = false;
  const pairs = new Map();
  let minus = [], plus = [];
  const flush = () => {
    if (minus.length && minus.length === plus.length) {
      minus.forEach((m, i) => {
        const f = changedFragment(m, plus[i], minus.length > 1);
        if (!f || f.from === f.to) return;
        const k = JSON.stringify([f.from, f.to]);
        pairs.set(k, { ...f, n: (pairs.get(k)?.n || 0) + 1 });
      });
    }
    minus = []; plus = [];
  };
  for (const l of String(diff || '').split('\n')) {
    if (l.startsWith('@@')) { flush(); inHunk = true; continue; }
    if (l.startsWith('diff --git')) { flush(); inHunk = false; continue; }
    if (!inHunk) continue;
    if (l.startsWith('-')) { if (plus.length) flush(); minus.push(l.slice(1)); removed++; }
    else if (l.startsWith('+')) { plus.push(l.slice(1)); added++; }
    else if (!l.startsWith('\\')) flush();
  }
  flush();
  return { added, removed, replacements: [...pairs.values()] };
}

/** Working-tree diff of one artifact against HEAD, and the committed text it is measured from. */
export function artifactDiff(dir, relArt) {
  const run = (...args) => execFileSync('git', args,
    { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  try {
    const diff = run('diff', '--no-ext-diff', '--no-color', 'HEAD', '--', relArt);
    if (!diff.trim()) return null;
    return { ...readDiff(diff), headText: run('show', `HEAD:./${relArt.split('\\').join('/')}`) };
  } catch { return null; }
}

function changeText(d) {
  if (!d) return 'no diff to show here; read it with --show';
  const shown = d.replacements.slice(0, 2);
  const q = (t) => `"${clip(t, FRAGMENT)}"`;
  const text = shown.map(r => (!r.from ? `added ${q(r.to)}` : !r.to ? `removed ${q(r.from)}` : `${q(r.from)} → ${q(r.to)}`) + (r.n > 1 ? ` ×${r.n}` : ''));
  // Never let the fragments shown pass for the whole change.
  const covered = shown.reduce((n, r) => n + r.n, 0);
  const partial = covered < d.added || covered < d.removed || shown.some(r => r.from.length > FRAGMENT || r.to.length > FRAGMENT);
  return `+${d.added}/−${d.removed} line(s)` +
    (shown.length ? `: ${text.join(' · ')}${partial ? ' · there is more, see the diff above' : ''}` : ', see the diff above');
}

/** What in this artifact deserves a look, by phase. '' when nothing stands out. */
export function attention(phase, raw) {
  let d;
  try { d = JSON.parse(raw); } catch { return ''; }
  if (!d || typeof d !== 'object') return '';
  const objs = (v) => (Array.isArray(v) ? v : []).filter(e => e && typeof e === 'object');
  const out = [];
  if (phase === 1) {
    const prov = d.idea_provenance && typeof d.idea_provenance === 'object' ? d.idea_provenance : {};
    const assumed = Object.keys(prov).filter(k => prov[k] === 'assumed');
    if (assumed.length) out.push(`assumed, not confirmed by you: ${list(assumed)}`);
    const oos = objs(d.coverage_map).filter(e => e.disposition === 'out_of_scope').length;
    if (oos) out.push(`${oos} client need(s) left out of scope`);
  }
  if (phase === 4) {
    const debt = objs(d.technical_debt);
    if (debt.length) out.push(`${debt.length} technical-debt entr${debt.length === 1 ? 'y' : 'ies'} (${list(debt.map(e => e.fr_id || 'no fr_id'))})`);
  }
  if (phase === 5 && d.version_source === 'assumed') out.push(`version ${d.version} is assumed, not confirmed by the team`);
  return out.join(' · ');
}

/**
 * Compose the brief.
 * @param {object} o
 * @param {'first'|'unrecorded'|'changed'|'rederived'|'same'|'already'} o.kind
 * @param {object|null} o.diff            artifactDiff() result
 * @param {boolean} o.headIsApproved      the committed text IS the last approved version
 * @param {string} o.since              the reference point of `changed` (an edit can precede any approval)
 * @param {object|null|undefined} o.delta FR delta since the last approval (frDeltaSince)
 * @param {boolean} o.comparable       `already`: an approved hash exists to compare with
 * @param {string} o.digest               one-line size of the artifact, for a first approval
 * @param {string[]} o.resets             phase keys this approval would reset
 */
export function approvalBrief({ key, artifact, kind, diff = null, headIsApproved = false, since = 'its last approval', delta, comparable = true, digest = '', look = '', resets = [], approvedAt = null, tty = true }) {
  const lines = [];
  if (kind === 'already') {
    lines.push(`${key} is ALREADY APPROVED${approvedAt ? ` (${approvedAt})` : ''}; ${comparable ? `${artifact} matches the approved version on record.` : `no approved version of ${artifact} on record to compare with.`}`);
  } else if (kind === 'same') {
    const d = delta && delta.any
      ? ` Requirements did: ${[['+', delta.added], ['−', delta.removed], ['~', delta.modified]].filter(([, v]) => v.length).map(([s, v]) => `${s} ${list(v)}`).join('  ')}`
      : delta ? ` No FR was added${delta.contentKnown ? ', removed or modified' : ' or removed'} since then.` : '';
    lines.push(`${artifact} has NOT changed since its last approval.${d}`);
  } else if (kind === 'changed' || kind === 'rederived') {
    const basis = diff && !headIsApproved ? ' (measured from the last commit: earlier changes are NOT counted here)' : '';
    lines.push(`${artifact} ${kind === 'rederived' ? 'was re-derived' : 'CHANGED'} since ${since} — ${changeText(diff)}${basis}`);
  } else {
    lines.push(`${kind === 'first' ? 'First approval' : 'Approval'} of ${artifact}${digest ? ` — ${digest}` : ''}${kind === 'unrecorded' ? ' (no approved version on record to compare with)' : ''}`);
  }
  if (look && kind !== 'same' && kind !== 'already') lines.push(`Look at: ${look}`);
  const also = resets.length ? ` and RESETS ${resets.join(', ')}, to be approved again` : '';
  if (tty) lines.push(`y = approves ${key}${also}.  Any other answer saves nothing.`);
  else if (resets.length) lines.push(`This approval also RESETS ${resets.join(', ')}, to be approved again.`);
  return lines;
}

export function readText(p) { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } }
