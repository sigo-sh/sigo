// 数量闸的**分档**用例（SIGLA-807 续）：`enabled` 罩错档会把合法金额拦掉。
//
// 数量框单位键有 base coin / quote(USDC) / Margin 三档（现货两档），三档都过闸，精度源
// 按档位切换——base 档 `szDecimals`（协议规则），quote / Margin 档 `quoteLotValidator`
// （固定 2dp，UI 一致性选择，非协议规则）。perps 另有百分比态（框里印 `35%`），闸不罩它。
import { act } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";

import { quoteLotValidator, type LotValidator } from "./sizeLotGate";
import { useSizeInputGate } from "./useSizeInputGate";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// ETH szDecimals=4 ⇒ 数量最多 4 位小数。
const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

/** 渲染闸、敲一次 `typed`，回报 native 档长度上限与 JS 档放行结果。 */
function gate({
  value,
  lotValidator,
  enabled,
  typed,
}: {
  value: string;
  lotValidator: LotValidator;
  enabled: boolean;
  typed: string;
}) {
  const onAccept = vi.fn();
  let maxLength: number | undefined;
  let onChangeText: (raw: string) => void = () => undefined;

  function Probe() {
    const result = useSizeInputGate({ value, lotValidator, enabled, onAccept });
    maxLength = result.maxLength;
    onChangeText = result.onChangeText;
    return null;
  }

  const renderer = createRoot({});
  act(() => renderer.render(<Probe />));
  act(() => onChangeText(typed));
  act(() => renderer.unmount());
  return { maxLength, accepted: onAccept.mock.calls[0]?.[0] as string | undefined };
}

describe("useSizeInputGate 分档", () => {
  it("base coin 档：szDecimals 精度闸", () => {
    const result = gate({
      value: "2300.0005",
      lotValidator: market,
      enabled: true,
      typed: "2300.00055",
    });
    expect(result.maxLength).toBe("2300.0005".length);
    expect(result.accepted).toBeUndefined();
  });

  it("quote(USDC) / Margin 档：quoteLotValidator 固定 2dp 精度闸", () => {
    const result = gate({
      value: "2300.00",
      lotValidator: quoteLotValidator,
      enabled: true,
      typed: "2300.005",
    });
    expect(result.maxLength).toBe("2300.00".length);
    expect(result.accepted).toBeUndefined();
  });

  it("百分比态：enabled=false 时闸整体不罩", () => {
    const result = gate({
      value: "2300.0005",
      lotValidator: market,
      enabled: false,
      typed: "2300.00055",
    });
    expect(result.maxLength).toBeUndefined();
    expect(result.accepted).toBe("2300.00055");
  });

  it("合法输入照常往上抛，并做字符级清洗", () => {
    expect(
      gate({ value: "2300.0005", lotValidator: market, enabled: true, typed: "2300.0006" })
        .accepted,
    ).toBe("2300.0006");
  });

  it("多字符插入夹杂非数字字符整块拒收（SIGLA-1116）；1,000 得 1000", () => {
    for (const enabled of [true, false]) {
      expect(
        gate({ value: "", lotValidator: market, enabled, typed: "0.5abc" }).accepted,
      ).toBeUndefined();
    }
    expect(gate({ value: "", lotValidator: market, enabled: true, typed: "1,000" }).accepted).toBe(
      "1000",
    );
  });
});
