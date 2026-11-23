import { createVitestConfig } from "@sigla/vitest-config";

// 用共享预设（babel lingui-macro 展开 + unit(node) / dom(jsdom) 两 project + setup stub）。见 ADR-0051（vitest config 拉平）。
//
// coverage 门（ADR-0051 D3）：读模型归一化（stringified-JSON 解析 + kind 分流）+ odds calculator
// 是 prediction 的 money-math 核心 → 设 ~90% 地板，`vitest run --coverage` 时生效。
export default createVitestConfig({
  test: {
    coverage: {
      provider: "v8",
      include: [
        "src/domain/calculators/**/*.ts",
        "src/domain/entities/**/*.ts",
        "src/infrastructure/gamma/mapGammaEvent.ts",
      ],
      thresholds: { lines: 90, functions: 90, statements: 90, branches: 85 },
    },
  },
});
