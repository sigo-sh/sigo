import { createVitestConfig } from "@sigla/vitest-config";

// coverage 门（ADR-0051 D3）：迁移 runner 是 DO 能否服务的闸 → 设 ~90% 地板，`vitest run --coverage` 时生效。
export default createVitestConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["src/migrate.ts"],
      thresholds: { lines: 90, functions: 90, statements: 90, branches: 85 },
    },
  },
});
