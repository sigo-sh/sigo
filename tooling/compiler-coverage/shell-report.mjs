#!/usr/bin/env node
// 单壳报告，JSON 打到 stdout：`node shell-report.mjs <mobile|web>`。
//
// 🔴 两壳**必须各跑一个进程**，不能在同一进程里先后调用：`@lingui/babel-plugin-lingui-macro`
// 把 lingui 配置缓存在模块级变量里（dist/index.cjs 的 `let config`），先跑的那壳会把它的
// `LINGUI_CONFIG` 钉死，后跑的那壳静默用错配置。进程隔离顺带也隔开 expo/metro 与 vite 两套
// 模块级状态。合并入口见 `compiler-coverage.mjs`。
const shell = process.argv[2];
if (shell !== "mobile" && shell !== "web") {
  throw new Error("用法: node shell-report.mjs <mobile|web>");
}
const report =
  shell === "mobile"
    ? (await import("./mobile-shell.mjs")).collectMobileCoverage()
    : await (await import("./web-shell.mjs")).collectWebCoverage();
process.stdout.write(JSON.stringify(report));
