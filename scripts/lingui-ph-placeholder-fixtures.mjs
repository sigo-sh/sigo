#!/usr/bin/env node
// lingui-ph-placeholder 规则的红绿环（tooling/eslint-rules/lingui-ph-placeholder.mjs）。
//
// 规则是纯语法规则，用 ESLint RuleTester 进程内跑，不碰 TypeScript Program、不落盘。验：
//   - 红：Lingui message 槽里的单键对象占位（msg / t / defineMessage / 别名 / namespace / choice 宏），且 autofix 产物正确
//     （补到已有 core/macro 命名导入上 / 新起一行 import / 复用已有 ph 别名 / namespace 走 ns.ph）
//   - 绿：已是 ph()、多键对象、变量对象、comment 槽、非 Lingui 的同名 msg、普通模板串
//   - 本地有非 Lingui 的 `ph` 绑定时只报不修
// 用法：node scripts/lingui-ph-placeholder-fixtures.mjs
import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";

import { linguiPhPlaceholder } from "@sigla/eslint-rules/lingui-ph-placeholder";

const rule = linguiPhPlaceholder.rules["prefer-ph"];
const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
});

const err = (key) => ({ messageId: "preferPh", data: { key } });

tester.run("lingui-ph-placeholder/prefer-ph", rule, {
  valid: [
    `import { msg, ph } from "@lingui/core/macro"; msg({ message: \`Hi \${ph({ name })}\` });`,
    // 多键 / 变量对象：macro 不抽，运行时真会 [object Object]——归 type-aware 规则报，不归本规则
    `import { msg } from "@lingui/core/macro"; msg({ message: \`Hi \${{ a, b }}\` });`,
    `import { msg } from "@lingui/core/macro"; const o = { a: 1 }; msg({ message: \`Hi \${o}\` });`,
    // comment 槽不是 message
    `import { msg } from "@lingui/core/macro"; msg({ message: "Hi", comment: \`\${{ name }}\` });`,
    // 本地同名 msg，不是 @lingui 导入
    `const msg = (x: unknown) => x; msg({ message: \`Hi \${{ name }}\` });`,
    // 普通模板串
    "const s = `Hi ${{ name }}`;",
  ],
  invalid: [
    {
      // 补到已有 core/macro 命名导入上；两处占位一轮修完、import 只补一次
      code: `import { msg } from "@lingui/core/macro";\nmsg({ message: \`Deposit \${{ chain }} min \${{ amount: fmt(x) }}\` });`,
      output: `import { msg, ph } from "@lingui/core/macro";\nmsg({ message: \`Deposit \${ph({ chain })} min \${ph({ amount: fmt(x) })}\` });`,
      errors: [err("chain"), err("amount")],
    },
    {
      // 宏来自别的 @lingui/* 入口、文件里没有 core/macro 命名导入 → 新起一行 core/macro import
      code: `import { Trans } from "@lingui/react/macro";\nimport { msg } from "@lingui/macro";\nmsg({ message: \`Hi \${{ name }}\` });`,
      output: `import { Trans } from "@lingui/react/macro";\nimport { msg } from "@lingui/macro";\nimport { ph } from "@lingui/core/macro";\nmsg({ message: \`Hi \${ph({ name })}\` });`,
      errors: [err("name")],
    },
    {
      // 别名 + 已有 ph 别名：复用 P，不再补 import
      code: `import { msg as describe, ph as P } from "@lingui/core/macro";\ndescribe({ message: \`Hi \${{ name }}\` });`,
      output: `import { msg as describe, ph as P } from "@lingui/core/macro";\ndescribe({ message: \`Hi \${P({ name })}\` });`,
      errors: [err("name")],
    },
    {
      // namespace 导入：走 macro.ph
      code: `import * as macro from "@lingui/core/macro";\nmacro.msg({ message: \`Hi \${{ name }}\` });`,
      output: `import * as macro from "@lingui/core/macro";\nmacro.msg({ message: \`Hi \${macro.ph({ name })}\` });`,
      errors: [err("name")],
    },
    {
      // choice 宏的分支槽
      code: `import { plural } from "@lingui/core/macro";\nplural(n, { one: \`\${{ who }} has one\`, other: "#" });`,
      output: `import { plural, ph } from "@lingui/core/macro";\nplural(n, { one: \`\${ph({ who })} has one\`, other: "#" });`,
      errors: [err("who")],
    },
    {
      // 本地另有非 Lingui 的 ph：只报不修
      code: `import { msg } from "@lingui/core/macro";\nconst ph = 1;\nmsg({ message: \`Hi \${{ name }}\` });`,
      output: null,
      errors: [err("name")],
    },
  ],
});

console.log("✓ lingui-ph-placeholder/prefer-ph 红绿环通过");
