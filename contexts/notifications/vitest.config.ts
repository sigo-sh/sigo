import { createVitestConfig } from "@sigla/vitest-config";

// 共享预设（ADR-0051）：domain / application 的 `.test.ts` 由预设 unit project 跑 node（内存仓储 + 假 Expo）。
export default createVitestConfig();
