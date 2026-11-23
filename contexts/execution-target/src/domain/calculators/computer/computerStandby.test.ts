import { describe, expect, it } from "vitest";

import {
  COMPUTER_ACTIVE_RUN_STALE_MS,
  COMPUTER_SNAPSHOT_TTL_MS,
  computerRebuildAfterSnapshotFailure,
  computerStandbyDecisionOf,
  computerWakePlanOf,
  EMPTY_COMPUTER_STATE,
  type ComputerSavedState,
} from "./computerStandby";

const IMAGE = "2026.11.3";
const NOW = 1_800_000_000_000;
const IDLE = 300_000;
const BACKUP = { id: "b1", record: { id: "b1" } };

function saved(overrides: Partial<ComputerSavedState> = {}): ComputerSavedState {
  return {
    ...EMPTY_COMPUTER_STATE,
    standby: true,
    snapshot: { id: "s1", imageVersion: IMAGE, savedAtMs: NOW - 1_000 },
    backup: BACKUP,
    ...overrides,
  };
}

describe("computerWakePlanOf（ADR-0254 §4 唤醒顺序）", () => {
  it("没有电脑 / 从没保存过现场 → fresh（干净镜像，不算重建）", () => {
    expect(computerWakePlanOf(null, { imageVersion: IMAGE, nowMs: NOW })).toEqual({
      kind: "fresh",
    });
    expect(computerWakePlanOf(EMPTY_COMPUTER_STATE, { imageVersion: IMAGE, nowMs: NOW })).toEqual({
      kind: "fresh",
    });
  });

  it("snapshot 30 天内且镜像未变 → 从 snapshot 恢复；恰好 30 天仍算有效", () => {
    expect(computerWakePlanOf(saved(), { imageVersion: IMAGE, nowMs: NOW })).toEqual({
      kind: "snapshot",
      snapshotId: "s1",
    });
    const edge = saved({ snapshot: { id: "s1", imageVersion: IMAGE, savedAtMs: NOW } });
    expect(
      computerWakePlanOf(edge, { imageVersion: IMAGE, nowMs: NOW + COMPUTER_SNAPSHOT_TTL_MS }),
    ).toMatchObject({ kind: "snapshot" });
  });

  it("snapshot 超过 30 天 → 重建 snapshot_expired，带 R2 备份", () => {
    const old = saved({ snapshot: { id: "s1", imageVersion: IMAGE, savedAtMs: NOW } });
    expect(
      computerWakePlanOf(old, { imageVersion: IMAGE, nowMs: NOW + COMPUTER_SNAPSHOT_TTL_MS + 1 }),
    ).toEqual({ kind: "rebuild", reason: "snapshot_expired", backup: BACKUP });
  });

  it("镜像版本变了 → 重建 image_changed（不看 snapshot 年龄）", () => {
    expect(computerWakePlanOf(saved(), { imageVersion: "2026.12.1", nowMs: NOW })).toEqual({
      kind: "rebuild",
      reason: "image_changed",
      backup: BACKUP,
    });
  });

  it("只有备份没有 snapshot（snapshot 写失败过）→ 重建 snapshot_expired", () => {
    expect(
      computerWakePlanOf(saved({ snapshot: null }), { imageVersion: IMAGE, nowMs: NOW }),
    ).toEqual({ kind: "rebuild", reason: "snapshot_expired", backup: BACKUP });
  });

  it("从 snapshot 恢复失败 → 退到重建 snapshot_expired", () => {
    expect(computerRebuildAfterSnapshotFailure(saved())).toEqual({
      kind: "rebuild",
      reason: "snapshot_expired",
      backup: BACKUP,
    });
  });
});

describe("computerStandbyDecisionOf（ADR-0254 §3 入待机）", () => {
  const running = (overrides: Partial<ComputerSavedState> = {}) =>
    saved({ standby: false, lastActivityAtMs: NOW - IDLE, ...overrides });

  it("最后一次调用结束满阈值、无在跑调用、无在用 Run → standby", () => {
    expect(
      computerStandbyDecisionOf(running(), { nowMs: NOW, idleMs: IDLE, callsInFlight: 0 }),
    ).toEqual({ kind: "standby" });
  });

  it("没满阈值 → 到点再看", () => {
    expect(
      computerStandbyDecisionOf(running({ lastActivityAtMs: NOW - 1_000 }), {
        nowMs: NOW,
        idleMs: IDLE,
        callsInFlight: 0,
      }),
    ).toEqual({ kind: "wait", atMs: NOW - 1_000 + IDLE });
  });

  it("有在跑的调用 → 不入待机", () => {
    expect(
      computerStandbyDecisionOf(running(), { nowMs: NOW, idleMs: IDLE, callsInFlight: 1 }),
    ).toEqual({ kind: "wait", atMs: NOW + IDLE });
  });

  it("有在用 Run → 不入待机；在用 Run 超过兜底过期后不再拦", () => {
    const busy = running({ activeRuns: { r1: NOW - 60_000 } });
    expect(computerStandbyDecisionOf(busy, { nowMs: NOW, idleMs: IDLE, callsInFlight: 0 })).toEqual(
      { kind: "wait", atMs: NOW - 60_000 + COMPUTER_ACTIVE_RUN_STALE_MS },
    );
    const stale = running({ activeRuns: { r1: NOW - COMPUTER_ACTIVE_RUN_STALE_MS } });
    expect(
      computerStandbyDecisionOf(stale, { nowMs: NOW, idleMs: IDLE, callsInFlight: 0 }),
    ).toEqual({ kind: "standby" });
  });

  it("已待机 / 没有电脑 → none", () => {
    expect(
      computerStandbyDecisionOf(saved(), { nowMs: NOW, idleMs: IDLE, callsInFlight: 0 }),
    ).toEqual({ kind: "none" });
    expect(computerStandbyDecisionOf(null, { nowMs: NOW, idleMs: IDLE, callsInFlight: 0 })).toEqual(
      { kind: "none" },
    );
  });
});
