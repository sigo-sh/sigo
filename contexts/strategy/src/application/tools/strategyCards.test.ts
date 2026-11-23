import { describe, expect, it } from "vitest";

import { STRATEGY_DEPLOYMENT_FAILURE_CODES, STRATEGY_INTERVALS } from "@sigla/agent-tooling";

import { TIMEFRAMES } from "../../server";
import { STRATEGY_TOOL_ERROR_CODES, StrategyBacktestCardSchema } from "./strategyTools";

// agent-tooling 自持的周期表（零依赖，SIGLA-1876）必须与 strategy 的 `TIMEFRAMES` 同步：strategy 加了周期而这里没跟，回测卡的出口
// 校验会在服务端直接抛错（Run 里记成 tool 出错）。
describe("STRATEGY_INTERVALS", () => {
  it("与 strategy 的 TIMEFRAMES 逐项相同", () => {
    expect(STRATEGY_INTERVALS).toEqual(TIMEFRAMES);
  });

  it("卡上认的失败码（零依赖那份）都是 tool 真会回的错误码", () => {
    for (const code of STRATEGY_DEPLOYMENT_FAILURE_CODES) {
      expect(STRATEGY_TOOL_ERROR_CODES).toContain(code);
    }
  });

  it("回测卡出口校验接受每一档周期", () => {
    expect(StrategyBacktestCardSchema.shape.interval.options).toEqual([...TIMEFRAMES]);
  });
});
