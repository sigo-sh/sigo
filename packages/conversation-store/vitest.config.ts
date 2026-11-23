import { createVitestConfig } from "@sigla/vitest-config";

// 共享预设（ADR-0051）。本包零 React、零 DOM 依赖，`.test.ts` 由预设 unit project 跑 node（ADR-0316）。
export default createVitestConfig();
