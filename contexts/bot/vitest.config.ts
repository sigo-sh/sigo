import { createVitestConfig } from "@sigla/vitest-config";

// 用共享预设（ADR-0051 vitest config 拉平）。`.test.ts` 由预设 unit project 跑 node（ADR-0316）——
// jsdom 的 ArrayBuffer 与 Node 不同 realm，会让 DO BLOB（ArrayBuffer）的 instanceof 判定失真。
//
// coverage 门（ADR-0051 D3）：触发器 / 条件 zod 不变量与 nextFireAt 是 Routine 调度的正确性核心 → 设 ~90% 地板，
// `vitest run --coverage` 时生效。迁移 runner 的地板随 runner 搬到 `packages/do-sqlite`（SIG-137）。
export default createVitestConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["src/domain/**/*.ts"],
      thresholds: { lines: 90, functions: 90, statements: 90, branches: 85 },
    },
  },
});
