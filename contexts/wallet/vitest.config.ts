import { createVitestConfig } from "@sigla/vitest-config";

// 共享预设（ADR-0051）；`.test.ts` 由预设 unit project 跑 node（ADR-0316）——
// jsdom 的跨 realm Uint8Array 会让 viem 的密码学断言误判。
export default createVitestConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["src/domain/**/*.ts", "src/application/**/*.ts"],
      thresholds: { lines: 90, functions: 90, statements: 90, branches: 85 },
    },
  },
});
