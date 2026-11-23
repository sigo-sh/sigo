import { describe, expect, it } from "vitest";

import {
  ApprovalLifecycle,
  type ApprovalExecutor,
  type ApprovalRecord,
  type ApprovalRepositoryPort,
  type ApprovalTransition,
} from "./lifecycle";
import type { ApprovalKindSpecs } from "./settlement";

// 内存仓储 + 可拨时钟：乐观并发按「读到的状态」条件改写，与 DO SQLite 仓储同语义。

type Kind = "funds" | "note";

interface Row extends ApprovalRecord<Kind> {
  readonly intentHash: string;
  readonly decidedBy: string | null;
  readonly result: unknown;
  readonly receiptAnchor: string | null;
}

class MemoryRepository implements ApprovalRepositoryPort<Row> {
  readonly rows = new Map<string, Row>();

  get(id: string): Row | null {
    return this.rows.get(id) ?? null;
  }

  listApproved(): Row[] {
    return [...this.rows.values()].filter((row) => row.status === "approved");
  }

  transition(id: string, expected: Row["status"], next: ApprovalTransition): Row | null {
    const row = this.rows.get(id);
    if (row === undefined || row.status !== expected) return null;
    const updated: Row = {
      ...row,
      status: next.status,
      decidedBy: next.decidedBy ?? row.decidedBy,
      result: next.result === undefined ? row.result : next.result,
      receiptAnchor: next.receiptAnchor ?? row.receiptAnchor,
    };
    this.rows.set(id, updated);
    return updated;
  }
}

const SPECS: ApprovalKindSpecs<Kind, "chat"> = {
  funds: {
    kind: "funds",
    ttlMs: () => 5 * 60_000,
    settleOn: ["mobile"],
    editable: false,
  },
  note: {
    kind: "note",
    ttlMs: () => 60 * 60_000,
    settleOn: ["mobile", "web", "desktop", "telegram"],
    editable: false,
    actions: { live: { settleOn: ["mobile"] } },
  },
};

function harness(executor?: ApprovalExecutor<Row>) {
  let nowMs = Date.parse("2026-11-19T00:00:00.000Z");
  const repository = new MemoryRepository();
  const executed: string[] = [];
  const resolved: Row[] = [];
  let sequence = 0;
  const lifecycle = new ApprovalLifecycle<Row, Kind, "chat">({
    repository,
    specs: SPECS,
    deadlines: { arm: () => Promise.resolve() },
    executorFor: () =>
      executor ??
      (async (approval) => {
        executed.push(approval.id);
        return { ok: true, result: { ok: true } };
      }),
    recovererFor: () => undefined,
    receiptAnchor: async () => "m1",
    failureResult: (reason) => ({ ok: false, error: reason }),
    onResolved: (approval) => resolved.push(approval),
    now: () => new Date(nowMs),
  });
  const open = (kind: Kind, action = "do") =>
    lifecycle.open(
      { scope: "s1", kind, action, intent: { action }, origin: "chat" },
      {
        findPending: (hash) =>
          [...repository.rows.values()].find(
            (row) => row.intentHash === hash && row.status === "pending",
          ) ?? null,
        create: (draft) => {
          sequence += 1;
          const row: Row = {
            id: `a${sequence}`,
            kind,
            action,
            status: "pending",
            deadline: draft.deadline,
            intentHash: draft.intentHash,
            decidedBy: null,
            result: null,
            receiptAnchor: null,
          };
          repository.rows.set(row.id, row);
          return row;
        },
      },
    );
  return {
    lifecycle,
    repository,
    executed,
    resolved,
    open,
    advance: (ms: number) => {
      nowMs += ms;
    },
  };
}

describe("ApprovalLifecycle", () => {
  it("同意图重复建 → 复用待确认的那张", async () => {
    const h = harness();
    const first = await h.open("note");
    const second = await h.open("note");
    expect(second).toEqual({ approval: first.approval, duplicate: true });
  });

  it("种类没声明 → 建即抛", async () => {
    const h = harness();
    await expect(h.open("other" as Kind)).rejects.toThrow('no approval deadline for kind "other"');
  });

  it("重复批准（并发两次点按）只执行一次，另一次 not_pending", async () => {
    const h = harness();
    const { approval } = await h.open("note");
    const results = await Promise.all([
      h.lifecycle.answer(approval.id, true, "web"),
      h.lifecycle.answer(approval.id, true, "mobile"),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, error: "not_pending" }]);
    expect(h.executed).toEqual([approval.id]);
  });

  it("批准与过期抢跑只赢一个：执行中到点不算打断，执行完自己结算", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const h = harness(async () => {
      await gate;
      return { ok: true, result: { ok: true } };
    });
    const { approval } = await h.open("note");
    const answering = h.lifecycle.answer(approval.id, true, "web");
    h.advance(2 * 60 * 60_000);
    expect(await h.lifecycle.expire(approval.id)).toBe(false);
    release();
    expect(await answering).toMatchObject({ ok: true, approval: { status: "executed" } });
    expect(h.resolved.map((row) => row.status)).toEqual(["executed"]);
  });

  it("过期先赢：之后的批准回 not_pending、不执行", async () => {
    const h = harness();
    const { approval } = await h.open("note");
    h.advance(2 * 60 * 60_000);
    expect(await h.lifecycle.expire(approval.id)).toBe(true);
    expect(await h.lifecycle.answer(approval.id, true, "mobile")).toEqual({
      ok: false,
      error: "not_pending",
    });
    expect(h.executed).toEqual([]);
    expect(h.repository.get(approval.id)?.status).toBe("expired");
  });

  it.each(["web", "desktop", "telegram"] as const)(
    "settleOn 不含 %s → surface_not_allowed，卡不动",
    async (surface) => {
      const h = harness();
      const { approval } = await h.open("funds");
      expect(await h.lifecycle.answer(approval.id, true, surface)).toEqual({
        ok: false,
        error: "surface_not_allowed",
      });
      expect(h.repository.get(approval.id)?.status).toBe("pending");
      expect(h.executed).toEqual([]);
    },
  );

  it("动作覆盖收窄结算端；拒绝不限端", async () => {
    const h = harness();
    const live = await h.open("note", "live");
    expect(await h.lifecycle.answer(live.approval.id, true, "web")).toEqual({
      ok: false,
      error: "surface_not_allowed",
    });
    expect(await h.lifecycle.answer(live.approval.id, false, "web")).toMatchObject({
      ok: true,
      approval: { status: "denied", decidedBy: "web" },
    });
  });

  it("不可编辑的种类带修改来 → not_pending；owns 不认 → not_found", async () => {
    const h = harness();
    const { approval } = await h.open("note");
    expect(
      await h.lifecycle.answer(approval.id, true, "mobile", {
        edit: { intent: {}, payload: {} },
      }),
    ).toEqual({ ok: false, error: "not_pending" });
    expect(await h.lifecycle.answer(approval.id, true, "mobile", { owns: () => false })).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  it("执行抛错 → failed + 持有方的 internal 结果", async () => {
    const h = harness(() => Promise.reject(new Error("boom")));
    const { approval } = await h.open("note");
    expect(await h.lifecycle.answer(approval.id, true, "mobile")).toMatchObject({
      ok: true,
      approval: { status: "failed", result: { ok: false, error: "internal" } },
    });
  });
});
