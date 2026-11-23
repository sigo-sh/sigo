// 持仓动作 sheet 的目标守卫（SIGLA-1913）：目标持仓在 sheet 开着时没了 ⇒ 按取消收起，过期仓位不得继续提交。
import { act } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { type VisiblePosition } from "@sigla/perps";
import { PerpMarket, Position } from "@sigla/perps/testing";

import type { SubjectSheet } from "../../../ui";
import {
  isPositionSheetTargetGone,
  usePositionSheetTargetGuard,
  type PositionSheetSubject,
} from "./positionSheetTarget";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const sol = new PerpMarket({
  coin: "SOL",
  assetIndex: 5,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});

function visible(coin: string, marginMode: "cross" | "isolated" = "cross"): VisiblePosition {
  return {
    position: new Position({ coin, signedSize: "1", entryPrice: "100", leverage: 5, marginMode }),
    market: sol,
  } as unknown as VisiblePosition;
}

describe("isPositionSheetTargetGone", () => {
  it("持仓还没加载 / 无主体：不算没了（刚点开那一帧不许自己消失）", () => {
    expect(isPositionSheetTargetGone({ kind: "close", coin: "SOL" }, undefined)).toBe(false);
    expect(isPositionSheetTargetGone(null, [])).toBe(false);
  });

  it("单仓动作：目标 coin 不在持仓里即没了", () => {
    for (const kind of ["close", "reverse", "tpsl"] as const) {
      expect(isPositionSheetTargetGone({ kind, coin: "SOL" }, [visible("SOL")])).toBe(false);
      expect(isPositionSheetTargetGone({ kind, coin: "SOL" }, [visible("BTC")])).toBe(true);
    }
  });

  it("调保证金：逐仓才算在，转全仓即没了", () => {
    const subject = { kind: "margin", coin: "SOL", markPx: "100" } as const;
    expect(isPositionSheetTargetGone(subject, [visible("SOL", "isolated")])).toBe(false);
    expect(isPositionSheetTargetGone(subject, [visible("SOL", "cross")])).toBe(true);
    expect(isPositionSheetTargetGone(subject, [])).toBe(true);
  });

  it("全部平仓：范围内一仓不剩才算没了", () => {
    const subject = { kind: "closeAll", coins: new Set(["SOL", "BTC"]) } as const;
    expect(isPositionSheetTargetGone(subject, [visible("BTC")])).toBe(false);
    expect(isPositionSheetTargetGone(subject, [visible("ETH")])).toBe(true);
  });

  it("杠杆 / 分享 / 批量撤单不绑具体持仓，永不因持仓变化收起", () => {
    expect(isPositionSheetTargetGone({ kind: "leverage", coin: "SOL" }, [])).toBe(false);
    expect(
      isPositionSheetTargetGone(
        { kind: "cancelAllOrders", onlyCoin: undefined, onlyPerps: false },
        [],
      ),
    ).toBe(false);
  });
});

describe("usePositionSheetTargetGuard", () => {
  function sheetWith(subject: PositionSheetSubject | null, cancel: () => void) {
    return {
      controller: { present: vi.fn(), confirm: vi.fn(), cancel },
      subject,
      present: vi.fn(),
    } as unknown as SubjectSheet<PositionSheetSubject, void>;
  }

  function Probe(props: {
    sheet: SubjectSheet<PositionSheetSubject, void>;
    positions: ReadonlyArray<VisiblePosition> | undefined;
  }) {
    usePositionSheetTargetGuard(props.sheet, props.positions);
    return null;
  }

  it("目标在 ⇒ 不动；目标被平掉 ⇒ 取消一次（不是确认）", async () => {
    const cancel = vi.fn();
    const sheet = sheetWith({ kind: "close", coin: "SOL" }, cancel);
    const renderer = createRoot();
    await act(async () => renderer.render(<Probe sheet={sheet} positions={[visible("SOL")]} />));
    expect(cancel).not.toHaveBeenCalled();

    await act(async () => renderer.render(<Probe sheet={sheet} positions={[]} />));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(sheet.controller.confirm).not.toHaveBeenCalled();

    // 同一份「没了」再推一帧不重复取消。
    await act(async () => renderer.render(<Probe sheet={sheet} positions={[]} />));
    expect(cancel).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });
});
