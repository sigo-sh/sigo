import assert from "node:assert/strict";
import { test } from "node:test";

import { frame, info } from "./fixtures.mjs";

test("两个固定市场确实存在，盘口与 BBO 来自相同样本", () => {
  assert.ok(info({ type: "meta" }).universe.some((market) => market.name === "BTC"));
  assert.ok(info({ type: "spotMeta" }).universe.some((market) => market.name === "@1035"));
  for (const coin of ["BTC", "@1035"]) {
    const book = frame({ type: "l2Book", coin }, 1).data;
    assert.equal(book.coin, coin);
    assert.deepEqual(
      frame({ type: "bbo", coin }, 1).data.bbo,
      book.levels.map((levels) => levels[0]),
    );
  }
});
test("缺失输入响亮失败，不默认为成功或静默空数据", () => {
  assert.throws(() => info({ type: "unregistered" }));
  assert.throws(() => frame({ type: "unregistered" }));
});
test("userFills 稀疏事件、重复身份与重连快照沿用既有追加协议", () => {
  const subscription = { type: "userFills", user: "0x" + "1".repeat(40) };
  assert.deepEqual(frame(subscription, 0, true).data.fills, []);
  assert.equal(frame(subscription, 19), null);
  const event = frame(subscription, 20).data;
  assert.equal(event.isSnapshot, false);
  assert.deepEqual(
    event.fills.map((fill) => fill.coin),
    ["BTC", "@1035"],
  );
  assert.deepEqual(frame(subscription, 30).data.fills, event.fills);
  assert.deepEqual(frame(subscription, 61, true).data.fills, event.fills);
  assert.equal(frame(subscription, 61, true).data.isSnapshot, true);
});
test("交易壳常驻读源有回放输入：allDexsAssetCtxs 只发快照且下标对齐 allPerpMetas", () => {
  const snapshot = frame({ type: "allDexsAssetCtxs" }, 0, true).data.ctxs;
  const [universe] = info({ type: "allPerpMetas" }).map((meta) => meta.universe);
  assert.deepEqual(
    snapshot.map(([dex]) => dex),
    [""],
  );
  assert.equal(snapshot[0][1].length, universe.length);
  assert.equal(frame({ type: "allDexsAssetCtxs" }, 1), null);
  for (const type of ["borrowLendUserState", "delegatorSummary", "portfolio", "outcomeTemplates"])
    assert.doesNotThrow(() => info({ type, user: "0x" + "1".repeat(40) }));
});
