import { describe, expect, it } from "vitest";

import type { FillPushIntent } from "../../contract/pushIntents";
import { NOTICE_TTL_MS, NOTICE_WINDOW_MS } from "../../domain/pushKinds";
import { createNodeSqliteStorage } from "./__fixtures__/nodeSqliteStorage";
import { createFillStreamStore } from "./fillWindowStore";

const account = "0x00000000000000000000000000000000000000aa";
const userId = "0b7c6c1e-58a4-4c4a-9d55-2f8a3d0f6a11";
const now = 1_763_467_200_000;
const fill = (eventKey: string, occurredAt: number, coin = "BTC") => ({
  account,
  coin,
  occurredAt,
  eventKey,
});

function setup(enabledAt = now - 60_000) {
  const store = createFillStreamStore(createNodeSqliteStorage());
  store.initialize();
  store.upsertAccount(account, enabledAt);
  const sent: FillPushIntent[] = [];
  const sink = { enqueue: (intent: FillPushIntent) => void sent.push(intent) };
  const owners = new Map([[account, userId]]);
  return { store, sent, sink, owners };
}

describe("fills 合并窗口", () => {
  it("同账户同币种 30 秒内的成交并成一条提醒，occurredAt = 最晚一笔；不同币种分开", () => {
    const { store, sent, sink, owners } = setup();
    store.record([fill("a", now - 1000), fill("b", now - 500)], now);
    store.record([fill("c", now + 10_000)], now + 10_000);
    store.record([fill("d", now, "ETH")], now);
    expect(store.nextWindowDue()).toBe(now + NOTICE_WINDOW_MS);
    store.exportDue(sink, owners, now + NOTICE_WINDOW_MS + 10_000);
    expect(sent).toHaveLength(2);
    const btc = sent.find((intent) => intent.coin === "BTC");
    expect(btc).toMatchObject({
      kind: "fills",
      userId,
      occurredAt: new Date(now + 10_000).toISOString(),
    });
    expect(btc?.expiresAt).toBe(new Date(now + 10_000 + NOTICE_TTL_MS).toISOString());
    expect(store.nextWindowDue()).toBeNull();
  });

  it("同一成交（eventKey）跨快照 / 重连只算一次；窗口到期前不导出", () => {
    const { store, sent, sink, owners } = setup();
    store.record([fill("a", now - 1000)], now);
    store.record([fill("a", now - 1000)], now + 1000);
    store.exportDue(sink, owners, now + NOTICE_WINDOW_MS - 1);
    expect(sent).toHaveLength(0);
    store.exportDue(sink, owners, now + NOTICE_WINDOW_MS);
    expect(sent).toHaveLength(1);
  });

  it("开通之前、已过有效期、来自未来的成交不提醒；没订阅的账户不收", () => {
    const { store, sent, sink, owners } = setup(now - 1000);
    store.record(
      [
        fill("before", now - 2000),
        fill("stale", now - NOTICE_TTL_MS),
        fill("future", now + 10_001),
        { ...fill("other", now), account: "0xbb" },
      ],
      now,
    );
    store.exportDue(sink, owners, now + NOTICE_WINDOW_MS);
    expect(sent).toHaveLength(0);
    expect(store.nextWindowDue()).toBeNull();
  });

  it("窗口导出的意图键由窗口确定性派生（崩溃重放撞同一个 intentId）", () => {
    const { store, sent, sink, owners } = setup();
    store.record([fill("a", now)], now);
    store.exportDue(sink, owners, now + NOTICE_WINDOW_MS);
    expect(sent[0]?.intentId).toMatch(/^fills-[0-9a-f]{32}$/);
  });

  it("意图入 outbox 失败（抛错）= 窗口留着、下一拍重导；成功才删窗口（同一事务）", () => {
    const { store, sent, sink, owners } = setup();
    store.record([fill("a", now)], now);
    const failing = {
      enqueue: () => {
        throw new Error("outbox write failed");
      },
    };
    expect(() => store.exportDue(failing, owners, now + NOTICE_WINDOW_MS)).toThrow();
    expect(store.nextWindowDue()).toBe(now + NOTICE_WINDOW_MS);
    store.exportDue(sink, owners, now + NOTICE_WINDOW_MS);
    expect(sent).toHaveLength(1);
    expect(store.nextWindowDue()).toBeNull();
  });

  it("账户退订：连同窗口与去重键一起删", () => {
    const { store, sent, sink, owners } = setup();
    store.record([fill("a", now)], now);
    store.dropAccount(account);
    expect(store.accounts()).toEqual([]);
    store.exportDue(sink, owners, now + NOTICE_WINDOW_MS);
    expect(sent).toHaveLength(0);
  });
});
