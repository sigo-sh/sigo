#!/usr/bin/env node
// 两壳 React Compiler 覆盖报告：`node compiler-coverage.mjs <report.json>`。
//
// 纯静态——Babel 过一遍源文件，判产物里有没有 `react/compiler-runtime` + `_c…(` 取用，
// 不跑浏览器、不接运行时 DevTools（ADR-0133 D6 把这条能力误归给 agent-browser，它有静态解法）。
// 为什么值得守：React Compiler 是本仓「不手动 memo」这条规范的**全部前提**，它静默没跑
// （plugin-react v6 下就发生过）= 那条规范反过来变成性能负债。
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const output = process.argv[2];
if (!output) throw new Error("用法: node compiler-coverage.mjs <report.json>");

const shellReport = fileURLToPath(new URL("./shell-report.mjs", import.meta.url));
// 每壳一个子进程——理由见 shell-report.mjs 头注（lingui 宏的模块级配置缓存）。
const shells = ["mobile", "web"].map((shell) =>
  JSON.parse(execFileSync(process.execPath, [shellReport, shell], { encoding: "utf8" })),
);

writeFileSync(
  output,
  JSON.stringify(
    {
      method:
        "两壳各自的真实 Babel 配置路径逐文件转换；判据 = 产物含 react/compiler-runtime 且有 memo cache 取用",
      componentTestPreset:
        "tooling/vitest-config/index.mjs 启用 reactCompilerPreset；不得把这些组件测试耗时当发布包性能",
      shells: Object.fromEntries(shells.map(({ shell, files, ...metadata }) => [shell, metadata])),
      files: shells.flatMap((report) => report.files),
    },
    null,
    2,
  ) + "\n",
);
