import { createVitestConfig } from "@sigla/vitest-config";

// 共享预设（ADR-0051）。本包零 React，`.test.ts` 由预设的 unit project 跑 node（ADR-0316）。
export default createVitestConfig();
