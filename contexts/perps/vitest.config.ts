import { createVitestConfig } from "@sigla/vitest-config";

// 用共享预设（babel lingui-macro 展开 + unit(node) / dom(jsdom) 两 project + setup stub）。见 .scratch/unit-test-infra/issues/02。
//
// coverage 门（ADR-0051 D3）：领域公式 / 读模型 + 保证金、订单预估与最大下单量。
// include 同时收集未被测试导入的文件，`test:coverage` 与 CI 使用同一范围和阈值。
export default createVitestConfig({
  test: {
    coverage: {
      provider: "v8",
      include: [
        "src/domain/calculators/**/*.ts",
        "src/domain/entities/**/*.ts",
        "src/application/margin/MarginService.ts",
        "src/application/order/ticket/estimateOrderFooter.ts",
        "src/application/order/ticket/maxOrderSize.ts",
      ],
      thresholds: { lines: 90, functions: 90, statements: 90, branches: 85 },
    },
  },
});
