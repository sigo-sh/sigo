import { createVitestConfig } from "@sigla/vitest-config";

// 共享预设（ADR-0051）：`.test.ts` 由预设 unit project 跑 node（ADR-0316，DO BLOB 的 ArrayBuffer realm），`.test.tsx` hook 测试跑 jsdom。
export default createVitestConfig();
