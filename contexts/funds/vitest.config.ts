import { createVitestConfig } from "@sigla/vitest-config";

// 用共享预设（babel lingui-macro 展开 + unit(node) / dom(jsdom) 两 project + setup stub）。见 ADR-0051（vitest config 拉平）。
export default createVitestConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["src/domain/**/*.ts"],
      thresholds: { lines: 90, functions: 90, statements: 90, branches: 85 },
    },
  },
});
