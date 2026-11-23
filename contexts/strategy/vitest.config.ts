import { createVitestConfig } from "@sigla/vitest-config";

// 共享预设（ADR-0051）。引擎与用例的 `.test.ts` 由预设 unit project 跑 node；headless hook 的用例逐文件声明 jsdom（ADR-0316）。
export default createVitestConfig();
