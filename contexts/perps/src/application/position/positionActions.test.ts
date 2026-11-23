import { describe, expect, it } from "vitest";

import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { Position } from "../../domain/entities/Position";
import {
  resolvePositionAction,
  type PositionActionPolicy,
  type PositionActionTarget,
} from "./positionActions";

// 纯函数只读 target.position.coin，最小桩即可。
const target: PositionActionTarget = {
  position: { coin: "ETH" } as Position,
  market: {} as PerpMarket,
};

function policy(over: Partial<PositionActionPolicy> = {}): PositionActionPolicy {
  return {
    skipMarketClose: false,
    skipReverse: false,
    resolveMark: () => "3000",
    ...over,
  };
}

describe("resolvePositionAction", () => {
  it("market + 免确认 → 直接平仓，mid 取 mark 快照", () => {
    const effect = resolvePositionAction("market", target, policy({ skipMarketClose: true }));
    expect(effect).toEqual({ type: "fireMarketClose", target, mid: "3000" });
  });

  it("market + 需确认 → 开市价平仓弹窗", () => {
    const effect = resolvePositionAction("market", target, policy({ skipMarketClose: false }));
    expect(effect).toEqual({ type: "open", dialog: { kind: "market", target } });
  });

  it("reverse + 免确认 → 直接反向，mid 取 mark 快照", () => {
    const effect = resolvePositionAction("reverse", target, policy({ skipReverse: true }));
    expect(effect).toEqual({ type: "fireReverse", target, mid: "3000" });
  });

  it("reverse + 需确认 → 开反向弹窗", () => {
    const effect = resolvePositionAction("reverse", target, policy({ skipReverse: false }));
    expect(effect).toEqual({ type: "open", dialog: { kind: "reverse", target } });
  });

  it("adjust → 恒开弹窗并锚定开窗时 mark 快照", () => {
    const effect = resolvePositionAction("adjust", target, policy({ resolveMark: () => "2999.5" }));
    expect(effect).toEqual({
      type: "open",
      dialog: { kind: "adjust", target, markPx: "2999.5" },
    });
  });

  it("limit → 恒开限价平仓弹窗（不受 skip 影响）", () => {
    const effect = resolvePositionAction("limit", target, policy({ skipMarketClose: true }));
    expect(effect).toEqual({ type: "open", dialog: { kind: "limit", target } });
  });

  it("trailing → 恒开持仓 Trailing 弹窗（不受两个 skip 开关影响）", () => {
    const effect = resolvePositionAction(
      "trailing",
      target,
      policy({ skipMarketClose: true, skipReverse: true }),
    );
    expect(effect).toEqual({ type: "open", dialog: { kind: "trailing", target } });
  });

  it("tpsl → 恒开 TP/SL 弹窗", () => {
    const effect = resolvePositionAction("tpsl", target, policy());
    expect(effect).toEqual({
      type: "open",
      dialog: { kind: "tpsl", target, defaultMode: undefined },
    });
  });

  it("tpsl + defaultMode → 开 TP/SL 弹窗并带入初始模式", () => {
    const effect = resolvePositionAction("tpsl", target, policy(), { tpslDefaultMode: "fixed" });
    expect(effect).toEqual({
      type: "open",
      dialog: { kind: "tpsl", target, defaultMode: "fixed" },
    });
  });

  it("fixedTpsl → 恒开 fixed TP/SL 管理弹窗", () => {
    const effect = resolvePositionAction("fixedTpsl", target, policy());
    expect(effect).toEqual({
      type: "open",
      dialog: { kind: "fixedTpsl", target },
    });
  });

  it("免确认下 fire 的 mid 缺快照回退 ''（resolveMark 自负）", () => {
    const effect = resolvePositionAction(
      "market",
      target,
      policy({ skipMarketClose: true, resolveMark: () => "" }),
    );
    expect(effect).toEqual({ type: "fireMarketClose", target, mid: "" });
  });
});
