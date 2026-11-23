import { act, useState } from "react";
import BigNumber from "bignumber.js";
import { createRoot } from "test-renderer";
import { describe, expect, it } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";

import type {
  ChaseBoundaryDraft,
  ChaseBoundaryPlatform,
  StoredChaseBoundaryPreference,
} from "./chaseBoundaryDraft";
import { useChaseBoundaryDraft } from "./useChaseBoundaryDraft";

// 会话内承载 + 两位小数键入过滤：与 mobile 壳同一份平台口径，用来验共享状态机本体。
const sessionPlatform: ChaseBoundaryPlatform = {
  usePreferenceState: (_surface, defaultValue) => {
    const [preference, setPreference] = useState<StoredChaseBoundaryPreference>(defaultValue);
    return [preference, (update) => setPreference(update)] as const;
  },
  acceptsInput: (next) => /^\d*(?:\.\d{0,2})?$/.test(next),
};

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

const BBO = { bid: new BigNumber("2000"), ask: new BigNumber("2001") };

function mount(bbo: typeof BBO | undefined) {
  let draft: ChaseBoundaryDraft | undefined;
  function Probe() {
    draft = useChaseBoundaryDraft(
      { surface: "perps-order", market, side: "buy", bbo },
      sessionPlatform,
    );
    return null;
  }
  const root = createRoot();
  act(() => root.render(<Probe />));
  return {
    read: (): ChaseBoundaryDraft => {
      if (draft === undefined) throw new Error("draft not published");
      return draft;
    },
  };
}

describe("useChaseBoundaryDraft", () => {
  it("默认关闭、绝对单位、空值", () => {
    const { read } = mount(BBO);
    expect(read().enabled).toBe(false);
    expect(read().unit).toBe("absolute");
    expect(read().value).toBe("");
  });

  it("平台键入谓词拒收超两位小数与非法字符，保留原值", () => {
    const { read } = mount(BBO);
    act(() => read().setValue("1.23"));
    expect(read().value).toBe("1.23");
    act(() => read().setValue("1.234"));
    expect(read().value).toBe("1.23");
    act(() => read().setValue("1.2e3"));
    expect(read().value).toBe("1.23");
  });

  it("切单位按共享 convertChaseDistance 换算数值", () => {
    const { read } = mount(BBO);
    act(() => read().setValue("20"));
    act(() => read().setUnit("percent"));
    expect(read().unit).toBe("percent");
    // buy 侧参照价 = bid 2000；20 USDC 距离 → 1%
    expect(read().value).toBe("1");
  });

  it("BBO 未就绪时不能换单位，且不改动已填数值", () => {
    const { read } = mount(undefined);
    act(() => read().setValue("20"));
    expect(read().canChangeUnit).toBe(false);
    act(() => read().setUnit("percent"));
    expect(read().unit).toBe("absolute");
    expect(read().value).toBe("20");
  });
});
