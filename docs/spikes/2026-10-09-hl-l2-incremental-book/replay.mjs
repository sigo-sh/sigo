// 只读取固化的真实行情，不连接网络；这是 Phase 1 原型，不是生产 codec。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { inflateRawSync } from "node:zlib";

import BigNumber from "bignumber.js";

const { inflateSync, strFromU8 } = createRequire(
  new URL("../../../apps/mobile/package.json", import.meta.url),
)("fflate");
const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
const { fixtures } = read(
  "../../../packages/shared-kernel/src/testing/fixtures/l2-incremental/wire-fixtures.json",
);
const routing = read("routing-fixture.json");
const rest = read(
  "../../../packages/shared-kernel/src/testing/fixtures/l2-incremental/differential-rest.json",
);
const canonical = (value, positive = false) => {
  assert.equal(typeof value, "string", "金融值必须是串");
  const number = new BigNumber(value);
  assert(number.isFinite() && (positive ? number.gt(0) : number.gte(0)), "非法金融值");
  return number.toFixed();
};
const pair = (value) => assert(Array.isArray(value) && value.length === 2, "必须恰好两侧");
const normalize = (levels) => {
  pair(levels);
  return levels.map((side) => {
    assert(Array.isArray(side), "侧必须是数组");
    return side.map(({ px, sz }) => ({ px: canonical(px, true), sz: canonical(sz) }));
  });
};
const timestamp = (value) => assert(Number.isSafeInteger(value) && value >= 0, "非法时间戳");
let compressed = 0;
function unwrap(frame) {
  assert(frame !== null && typeof frame === "object", "未知 shape");
  assert.equal(Object.keys(frame).length, 1, "未知 envelope");
  if ("s" in frame || "u" in frame) return frame;
  assert.equal(typeof frame.c, "string", "未知 shape");
  const bytes = Buffer.from(frame.c, "base64");
  const text = strFromU8(inflateSync(bytes));
  // 第二种独立解压器作判官，避免单库自证。
  assert.equal(text, inflateRawSync(bytes).toString("utf8"));
  compressed++;
  return { u: JSON.parse(text) };
}
function apply(previous, wire) {
  const frame = unwrap(wire);
  if ("s" in frame) {
    assert.equal(typeof frame.s.coin, "string");
    timestamp(frame.s.time);
    return { coin: frame.s.coin, time: frame.s.time, levels: normalize(frame.s.levels) };
  }
  assert(previous, "增量前必须有快照");
  const delta = frame.u;
  assert.equal(delta.c, previous.coin, "coin 不匹配");
  timestamp(delta.t);
  assert(delta.t >= previous.time, "时间戳回退");
  if (delta.s !== undefined) canonical(delta.s); // 可选 spread；不拿它生成价格或 step。
  pair(delta.l);
  pair(delta.r);
  const levels = previous.levels.map((old, side) => {
    assert(Array.isArray(delta.r[side]) && Array.isArray(delta.l[side]), "非法侧");
    const removed = new Set(delta.r[side]);
    assert.equal(removed.size, delta.r[side].length, "重复删除索引");
    for (const index of removed)
      assert(Number.isInteger(index) && index >= 0 && index < old.length, "删除索引越界");
    const next = new Map(old.filter((_, index) => !removed.has(index)).map((row) => [row.px, row]));
    for (const { p, s } of delta.l[side])
      next.set(canonical(p, true), { px: canonical(p, true), sz: canonical(s) });
    return [...next.values()].sort(
      (a, b) => new BigNumber(a.px).comparedTo(b.px) * (side === 0 ? -1 : 1),
    );
  });
  return { coin: delta.c, time: delta.t, levels };
}

let restChecks = 0;
let deltaChecks = 0;
const coverage = { insert: 0, replace: 0, remove: 0, tailRemoval: 0 };
for (const test of fixtures) {
  const states = [];
  let previous;
  for (const { frame } of test.frames) {
    // 覆盖计数与 apply 分开，从原帧和旧状态辨别操作。
    const raw =
      frame.u ?? (frame.c ? JSON.parse(inflateRawSync(Buffer.from(frame.c, "base64"))) : undefined);
    if (raw) {
      for (let side = 0; side < 2; side++) {
        for (const level of raw.l[side]) {
          const exists = previous.levels[side].some((old) => new BigNumber(old.px).eq(level.p));
          coverage[exists ? "replace" : "insert"]++;
        }
        coverage.remove += raw.r[side].length;
        if (raw.r[side].includes(previous.levels[side].length - 1)) coverage.tailRemoval++;
      }
      deltaChecks++;
    }
    previous = apply(previous, frame);
    assert.equal(previous.coin, test.coin);
    assert(previous.levels.every((side) => side.length <= 20));
    states.push(previous);
  }
  for (const { response } of rest.filter(
    (entry) => entry.id === test.id && entry.coin === test.coin,
  )) {
    const state = states.find((entry) => entry.time === response.time);
    assert(state, `缺少 REST 同时刻状态 ${test.coin}/${test.id}`);
    assert.deepEqual(state.levels, normalize(response.levels), `REST 差异 ${test.coin}/${test.id}`);
    restChecks++;
  }
}
assert.equal(fixtures.length, 28);
assert.equal(deltaChecks, 1111);
assert.equal(compressed, 39);
assert.equal(restChecks, 624);
assert(Object.values(coverage).every((count) => count > 0));

const snapshot = fixtures[0].frames[0].frame;
const firstDelta = fixtures[0].frames.find(({ frame }) => frame.u).frame;
const state = apply(undefined, snapshot);
const mutate = (edit) => {
  const frame = structuredClone(firstDelta);
  edit(frame.u);
  return frame;
};
const faults = [
  ["首增量", () => apply(undefined, firstDelta), /快照/],
  ["unknown shape", () => apply(state, { x: 1 }), /shape/],
  ["unknown envelope", () => apply(state, { ...firstDelta, x: 1 }), /envelope/],
  [
    "timestamp 回退",
    () =>
      apply(
        state,
        mutate((d) => {
          d.t = state.time - 1;
        }),
      ),
    /回退/,
  ],
  [
    "删除索引越界",
    () =>
      apply(
        state,
        mutate((d) => {
          d.r[0] = [state.levels[0].length];
        }),
      ),
    /越界/,
  ],
  [
    "负索引",
    () =>
      apply(
        state,
        mutate((d) => {
          d.r[0] = [-1];
        }),
      ),
    /越界/,
  ],
  [
    "非整数索引",
    () =>
      apply(
        state,
        mutate((d) => {
          d.r[0] = [0.5];
        }),
      ),
    /越界/,
  ],
  [
    "重复删除",
    () =>
      apply(
        state,
        mutate((d) => {
          d.r[0] = [0, 0];
        }),
      ),
    /重复/,
  ],
  [
    "NaN 价格",
    () =>
      apply(
        state,
        mutate((d) => {
          d.l[0] = [{ p: "abc", s: "1" }];
        }),
      ),
    /金融/,
  ],
  [
    "负数量",
    () =>
      apply(
        state,
        mutate((d) => {
          d.l[0] = [{ p: "1", s: "-1" }];
        }),
      ),
    /金融/,
  ],
  [
    "coin 不符",
    () =>
      apply(
        state,
        mutate((d) => {
          d.c = "BTC";
        }),
      ),
    /coin/,
  ],
];
for (const [, run, expected] of faults) assert.throws(run, expected);
assert.throws(() => apply(state, { c: "not a deflate payload" }));
// reset 后旧 delta 不能接到旧状态，必须从新的 s 恢复。
assert.throws(() => apply(undefined, firstDelta), /快照/);
assert.deepEqual(apply(undefined, snapshot), state);

const sends = routing.filter((entry) => entry.kind === "send");
assert.deepEqual(
  sends.slice(0, 2).map((entry) => entry.payload),
  [
    { type: "l2", c: "ETH", s: 5 },
    { type: "l2", c: "ETH", s: 3 },
  ],
);
const overlap = routing.filter((entry) => entry.data?.channel === "l2" && entry.data.data.u);
assert(overlap.some((entry, index) => overlap[index + 1]?.data.data.u.t === entry.data.data.u.t));
assert(
  overlap.every((entry) => {
    const delta = entry.data.data.u;
    return delta.c === "ETH" && Object.keys(delta).sort().join() === "c,l,r,s,t";
  }),
);
const serialClosed = routing.findIndex(
  (entry) => entry.kind === "close-confirmed" && entry.phase === "serial-fine",
);
const serialOpen = routing.findIndex(
  (entry) => entry.kind === "send" && entry.phase === "serial-coarse",
);
assert(serialClosed >= 0 && serialOpen > serialClosed);
const reconnectOpen = routing.findLastIndex((entry) => entry.kind === "open");
const firstAfterReconnect = routing
  .slice(reconnectOpen + 1)
  .find((entry) => entry.data?.channel === "l2");
assert(firstAfterReconnect.data.data.s);
assert(routing.some((entry) => entry.kind === "subscribe-rejection"));

console.log(
  JSON.stringify(
    {
      cases: fixtures.length,
      deltaChecks,
      compressed,
      restChecks,
      coverage,
      faultChecks: faults.length + 2,
      routing: "passed",
    },
    null,
    2,
  ),
);
