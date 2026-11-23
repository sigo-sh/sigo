import { createVitestConfig } from "@sigla/vitest-config";

// 共享预设（ADR-0051）。domain / application / 假 DO 的 `.test.ts` 由预设 unit project 跑 node；
// headless hook 测试文件头自带 `@vitest-environment jsdom`（ADR-0316）。
export default createVitestConfig();
