import { createVitestConfig } from "@sigla/vitest-config";

// 共享预设（ADR-0051）：domain 的 `.test.ts` 由预设 unit project 跑 node。
export default createVitestConfig();
