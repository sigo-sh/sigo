// apps/web 的 babel pass 选项——**唯一来源**，两个消费点：
//   1. `vite.config.mts` 把它交给 `@rolldown/plugin-babel`（真实构建路径）
//   2. `tooling/compiler-coverage/web-shell.mjs` 用同一份选项做静态 React Compiler 覆盖判据
// 抽出来是为了消掉「构建用一份、体检脚本抄一份」的漂移——抄的那份永远可能悄悄过期，
// 而 React Compiler 静默没跑正是本仓踩过的坑（ADR-0133 D6）。
//
// 🔴 本文件刻意是 `.mjs` 而非 `.mts`：`vite.config.mts` 由 vite 的 config 加载器交给 **node 执行**，
// 而本仓 CI 钉 node 20（bare node ≥22.18 才剥类型）。同 `vite.config.mts` 头部 `/manifest` 那条注释的理由。
import { reactCompilerPreset } from "@vitejs/plugin-react";

/** React Compiler 的编译目标（React 19）。 */
export const REACT_COMPILER_TARGET = "19";

/**
 * 一趟 babel：reactCompilerPreset 跑 React Compiler；@lingui 宏把 `<Trans>`/`t` 展开成
 * @lingui/react 运行时调用。include/exclude 走 `@rolldown/plugin-babel` 默认值
 * （`.[jt]sx?`/`.[cm][jt]s` 全收，node_modules 排除）。
 */
export const WEB_BABEL_PASS_OPTIONS = {
  presets: [reactCompilerPreset({ target: REACT_COMPILER_TARGET })],
  plugins: ["@lingui/babel-plugin-lingui-macro"],
};
