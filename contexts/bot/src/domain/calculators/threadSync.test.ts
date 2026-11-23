import { describe, expect, it } from "vitest";

import {
  formatThreadCursor,
  parseThreadCursor,
  THREAD_PAGE_SIZE,
} from "../value-objects/threadSyncProtocol";
import { planThreadDelta, planThreadSync, type ThreadHead } from "./threadSync";

const thread = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${String(i)}` }));
const ids = (messages: readonly { id: string }[]) => messages.map((m) => m.id);
const head = (version: number, resetVersion = 0): ThreadHead => ({ version, resetVersion });
/** 版本表替身：`changed[v]` = 版本号 v 时 bump 的那条。 */
function versions(changed: Record<number, string>) {
  return (since: number, limit: number) =>
    Object.entries(changed)
      .filter(([v]) => Number(v) > since)
      .map(([, id]) => id)
      .slice(0, limit);
}

describe("线程游标", () => {
  it("往返；id 自身带冒号按最后一个切", () => {
    const cursor = { lastMessageId: "a:b", version: 42 };
    expect(parseThreadCursor(formatThreadCursor(cursor))).toEqual(cursor);
  });

  it.each([null, "", "m1", ":3", "m1:", "m1:-1", "m1:1.5", "m1:01", "m1:x", "m1:9999999999999999"])(
    "坏形状 %j → null（按没有本地副本）",
    (raw) => {
      expect(parseThreadCursor(raw)).toBeNull();
    },
  );
});

describe("planThreadSync（连上那一帧）", () => {
  it("没有游标 → reset 最近 50 条 + hasOlder", () => {
    const plan = planThreadSync({
      messages: thread(120),
      since: null,
      head: head(7),
      archived: false,
      changedSince: versions({}),
    });
    expect(plan.kind).toBe("reset");
    expect(plan.messages).toHaveLength(THREAD_PAGE_SIZE);
    expect(plan.messages[0]?.id).toBe("m70");
    expect(plan).toMatchObject({ hasOlder: true });
  });

  it("线程不足 50 条 → reset 全量、hasOlder=false", () => {
    const plan = planThreadSync({
      messages: thread(3),
      since: null,
      head: head(0),
      archived: false,
      changedSince: versions({}),
    });
    expect(plan).toEqual({ kind: "reset", messages: thread(3), hasOlder: false });
  });

  it("热尾不足 50 条但冷归档非空 → reset 全量热尾 + hasOlder（历史入口不消失，SIGLA-2069）", () => {
    const plan = planThreadSync({
      messages: thread(3),
      archived: true,
      since: null,
      head: head(0),
      changedSince: versions({}),
    });
    expect(plan).toEqual({ kind: "reset", messages: thread(3), hasOlder: true });
  });

  it("游标连续 → delta = 版本大于游标的 + 末条兜底，按线程顺序", () => {
    const plan = planThreadSync({
      messages: thread(10),
      since: { lastMessageId: "m7", version: 5 },
      head: head(8),
      archived: false,
      changedSince: versions({ 3: "m2", 6: "m8", 7: "m4", 8: "m8" }),
    });
    expect(plan.kind).toBe("delta");
    expect(ids(plan.messages)).toEqual(["m4", "m8", "m9"]);
  });

  it("没有变化 → delta 只有末条", () => {
    const plan = planThreadSync({
      messages: thread(4),
      since: { lastMessageId: "m3", version: 2 },
      head: head(2),
      archived: false,
      changedSince: versions({ 2: "m3" }),
    });
    expect(plan).toEqual({ kind: "delta", messages: [{ id: "m3" }] });
  });

  it.each([
    ["lastId 已不在线程里", { lastMessageId: "gone", version: 2 }, head(3)],
    ["版本超前于服务端（别的实例 / 被重置过）", { lastMessageId: "m1", version: 9 }, head(3)],
    ["游标早于线程重置点", { lastMessageId: "m1", version: 1 }, head(3, 2)],
  ])("游标不连续（%s）→ reset", (_label, since, current) => {
    const plan = planThreadSync({
      messages: thread(4),
      since,
      head: current,
      archived: false,
      changedSince: versions({}),
    });
    expect(plan.kind).toBe("reset");
  });

  it("变更超过 50 条 → reset", () => {
    const changed = Object.fromEntries(thread(60).map((m, i) => [i + 1, m.id]));
    const plan = planThreadSync({
      messages: thread(60),
      since: { lastMessageId: "m0", version: 0 },
      head: head(60),
      archived: false,
      changedSince: versions(changed),
    });
    expect(plan.kind).toBe("reset");
  });

  it("空线程 + 游标 → reset 空（游标里的 id 不在）", () => {
    expect(
      planThreadSync({
        messages: [],
        since: { lastMessageId: "m1", version: 0 },
        head: head(0),
        archived: false,
        changedSince: versions({}),
      }),
    ).toEqual({ kind: "reset", messages: [], hasOlder: false });
  });
});

describe("planThreadDelta（其余帧）", () => {
  it("按连接已推到的版本出变更 + 末条", () => {
    const plan = planThreadDelta({
      messages: thread(5),
      cursor: 3,
      head: head(5),
      archived: false,
      changedSince: versions({ 2: "m0", 4: "m1", 5: "m4" }),
    });
    expect(plan).toEqual({ kind: "delta", messages: [{ id: "m1" }, { id: "m4" }] });
  });

  it("空线程 → delta 空", () => {
    expect(
      planThreadDelta({
        messages: [],
        cursor: 0,
        head: head(0),
        archived: false,
        changedSince: versions({}),
      }),
    ).toEqual({ kind: "delta", messages: [] });
  });

  it("还没推过同步帧 / 早于重置点 / 变更超量 → reset", () => {
    const base = {
      messages: thread(3),
      head: head(4, 2),
      archived: false,
      changedSince: versions({}),
    };
    expect(planThreadDelta({ ...base, cursor: null }).kind).toBe("reset");
    expect(planThreadDelta({ ...base, cursor: 1 }).kind).toBe("reset");
    const changed = Object.fromEntries(thread(60).map((m, i) => [i + 1, m.id]));
    expect(
      planThreadDelta({
        messages: thread(60),
        cursor: 0,
        head: head(60),
        archived: false,
        changedSince: versions(changed),
      }).kind,
    ).toBe("reset");
  });
});
