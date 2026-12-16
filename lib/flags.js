/**
 * One CLI flag reader for every command (rc.25, WORKPLAN-1215 D-batch).
 *
 * `--flag value` or `--flag=value`. A space-form value that itself looks like a flag
 * (`--problem "--files"`) is NOT returned as a value: the old per-command parsers took the
 * token after the FIRST occurrence of the flag, so such a value re-routed a later `--files`
 * lookup to the wrong field silently (FB-BACKLOG-AMEND-0909 recorded hazard). Fail closed
 * instead — the caller reports the field missing — and say so on stderr once, because for
 * an OPTIONAL flag (`run-phase --feedback "-- note --"`) silence would mean "the feedback
 * vanished and the phase re-ran as if fresh". The `=` form carries any value verbatim.
 *
 * Four parsers had drifted apart (dispatcher, `feature`, `bug`, `review`); this is the one.
 */
export function makeFlagValue(args, { warn = (m) => process.stderr.write(m) } = {}) {
  const list = Array.isArray(args) ? args : [];
  return (flag) => {
    const eq = list.find(a => typeof a === 'string' && a.startsWith(flag + '='));
    if (eq !== undefined) return eq.slice(flag.length + 1);
    const i = list.indexOf(flag);
    if (i === -1 || i + 1 >= list.length) return null;
    const v = list[i + 1];
    if (typeof v === 'string' && v.startsWith('--')) {
      warn(`[aitri] The value after ${flag} looks like a flag ("${v}") and was NOT taken as its value. ` +
           `To pass it literally use ${flag}=${v}\n`);
      return null;
    }
    return v;
  };
}
