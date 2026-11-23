import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

import BigNumber from "bignumber.js";

const path = process.argv[2];
const probe = JSON.parse(readFileSync(path));
const canonical = (levels) =>
  JSON.stringify(
    levels.map((side) =>
      side.map((l) => ({
        px: new BigNumber(l.px).toFixed(1),
        sz: new BigNumber(l.sz).toFixed(4, BigNumber.ROUND_FLOOR),
      })),
    ),
  );
const med = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
const matches = probe.rest.map((r) => {
  const expected = canonical(r.levels);
  const found = probe.views.filter(
    (v) => canonical(v.levels) === expected && v.at >= r.sent - 1500 && v.at <= r.received + 1500,
  );
  const after = found.find((v) => v.at >= r.received);
  const before = found.findLast((v) => v.at < r.received);
  const nearest = after ?? before;
  return {
    time: r.time,
    request: r.sent,
    response: r.received,
    matched: !!nearest,
    lagMs: nearest ? Math.max(0, nearest.at - r.received) : undefined,
  };
});
const times = probe.frames.map((f) => f.t ?? f.at);
const intervals = times.slice(1).map((t, i) => t - times[i]);
const summary = {
  durationMs: probe.ended - probe.started,
  viewSamples: probe.views.length,
  restSamples: probe.rest.length,
  matches: matches.filter((m) => m.matched).length,
  medianLagMs: med(matches.flatMap((m) => (m.matched ? [m.lagMs] : []))),
  medianIntervalMs: med(intervals),
  matchesDetails: matches,
  wire: probe.wire,
};
writeFileSync(path.replace(".json", ".summary.json"), JSON.stringify(summary, null, 2));
console.log({ ...summary, matchesDetails: undefined, wire: undefined });
assert.ok(summary.durationMs >= 20000);
assert.ok(summary.matches === summary.restSamples);
assert.ok(summary.medianLagMs <= 1000);
assert.ok(summary.medianIntervalMs <= 600);
