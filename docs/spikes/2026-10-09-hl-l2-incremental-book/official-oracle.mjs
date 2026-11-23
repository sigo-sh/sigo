// 核对固定官网版本的纯差分函数，不引入整份官网 bundle 到产品或仓库。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";

import BigNumber from "bignumber.js";

const evidence = JSON.parse(readFileSync(new URL("source-evidence.json", import.meta.url), "utf8"));
const { fixtures } = JSON.parse(
  readFileSync(
    new URL(
      "../../../packages/shared-kernel/src/testing/fixtures/l2-incremental/wire-fixtures.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const rest = JSON.parse(
  readFileSync(
    new URL(
      "../../../packages/shared-kernel/src/testing/fixtures/l2-incremental/differential-rest.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const bytes = process.argv[2]
  ? readFileSync(process.argv[2])
  : Buffer.from(await (await fetch(evidence.bundleUrl)).arrayBuffer());
assert.equal(
  createHash("sha256").update(bytes).digest("hex"),
  evidence.sha256,
  "官网版本变了，须重新研究；不可静默换 oracle",
);
const source = bytes.toString("utf8");
const start = source.indexOf("function tM(");
const end = source.indexOf("function nM(", start);
assert(start >= 0 && end > start);
const officialApply = Function(`${source.slice(start, end)};return tM;`)();
const normalize = (levels) =>
  levels.map((side) =>
    side.map(({ px, sz }) => ({
      px: new BigNumber(px).toFixed(),
      sz: new BigNumber(sz).toFixed(),
    })),
  );
let checks = 0;
for (const test of fixtures) {
  let previous;
  const states = [];
  for (const { frame } of test.frames) {
    if (frame.s) previous = { time: frame.s.time, levels: normalize(frame.s.levels) };
    else {
      const delta = frame.u ?? JSON.parse(inflateRawSync(Buffer.from(frame.c, "base64")));
      // 官网入口 X3 把金融串转数字。这里只用 canonical 串模拟同价 Map identity，金融值不转 Number。
      previous = {
        time: delta.t,
        levels: previous.levels.map((levels, side) =>
          officialApply({
            levels,
            upserts: delta.l[side].map(({ p, s }) => ({ p: new BigNumber(p).toFixed(), s })),
            removedLevelIndexes: delta.r[side],
            side: side === 0 ? "bids" : "asks",
          }),
        ),
      };
      checks++;
    }
    states.push(previous);
  }
  for (const { response } of rest.filter(
    (entry) => entry.id === test.id && entry.coin === test.coin,
  )) {
    const state = states.find((entry) => entry.time === response.time);
    assert(state);
    assert.deepEqual(normalize(state.levels), normalize(response.levels));
  }
}
assert.equal(checks, 1111);
console.log(
  JSON.stringify({ sourceHash: evidence.sha256, officialDeltaChecks: checks, restChecks: 624 }),
);
