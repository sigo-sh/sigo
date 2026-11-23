#!/usr/bin/env node
// vi-mock-path 规则的红绿环（tooling/eslint-rules/vi-mock-path.mjs）。
//
// RuleTester 进程内跑；文件名挂在本仓真实目录下，解析对照真实磁盘：
//   - 绿：相对路径指向现存文件（补扩展名 / `.js` 写法对 `.ts` 源 / 目录 index / RN 平台后缀 / `?query`）、`@/` 别名、
//     包名说明符、动态说明符、非 vi 的 mock
//   - 红：相对路径与 `@/` 指向不存在的模块（SIG-53 复盘的 `../orderFeedbackText` 形状）
// 用法：node scripts/vi-mock-path-fixtures.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";

import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";

import { viMockPath } from "@sigla/eslint-rules/vi-mock-path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rule = viMockPath.rules.resolvable;
const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
});

// scripts/ 下的假测试文件：./check-record 存在（.mjs）
const inScripts = path.join(ROOT, "scripts/__fixture__.test.ts");
// web 下的假测试文件：@/ → apps/web/src/
const inWeb = path.join(ROOT, "apps/web/src/__fixture__.test.ts");
// mobile ui 目录：index.ts 与平台后缀文件
const inMobile = path.join(ROOT, "apps/mobile/src/screens/__fixture__.test.ts");

const missing = (method, specifier) => ({ messageId: "missing", data: { method, specifier } });

tester.run("vi-mock-path/resolvable", rule, {
  valid: [
    { filename: inScripts, code: `vi.mock("./check-record", () => ({}));` },
    { filename: inScripts, code: `vi.mock("./check-record.mjs");` },
    { filename: inScripts, code: `vi.doMock("./check-record?raw");` },
    { filename: inMobile, code: `vi.mock("../ui");` },
    { filename: inWeb, code: `vi.mock("@/routeTree.gen");` },
    { filename: inScripts, code: `vi.mock("@sigla/perps");` },
    { filename: inScripts, code: `vi.mock(\`./\${name}\`);` },
    { filename: inScripts, code: `jest.mock("./does-not-exist");` },
  ],
  invalid: [
    {
      filename: inScripts,
      code: `vi.mock("./orderFeedbackText", () => ({}));`,
      errors: [missing("mock", "./orderFeedbackText")],
    },
    {
      filename: inScripts,
      code: `vi.doMock("../no/such/dir");`,
      errors: [missing("doMock", "../no/such/dir")],
    },
    {
      filename: inWeb,
      code: `vi.mock("@/no-such-module");`,
      errors: [missing("mock", "@/no-such-module")],
    },
    {
      filename: inScripts,
      code: `vi.mock(import("./gone"));`,
      errors: [missing("mock", "./gone")],
    },
  ],
});

console.log("✓ vi-mock-path 红绿环：全符");
