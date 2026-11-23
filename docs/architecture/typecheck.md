# TypeScript 全仓正确性闸

`pnpm typecheck` 是仓库唯一的 TypeScript 正确性入口。它同时保证两件事：

1. `apps/`、`contexts/`、`packages/`、`tooling/` 下的每个 TypeScript 源文件至少被一个 workspace `tsconfig` 覆盖；
2. 每个生产、测试、E2E 与 Storybook 项目都以严格配置独立检查并保持零错误。

## 命令

```bash
pnpm typecheck           # 覆盖审计 + turbo run check-types（全部 workspace，按包远程缓存）
pnpm typecheck:coverage  # 只跑秒级审计：覆盖 + workspace task 一致性（CI gates job）
pnpm typecheck:self-test # 审计算法的内建 fixture
```

执行由 turbo 按包调度（ADR-0308 §3）：每个 workspace 的 `check-types` 统一是 `node ../../scripts/workspace-check-types.mjs`，它自动发现本包目录内的 `tsconfig.json`、`tsconfig.test.json`、`tsconfig.stories.json`（含 `e2e/`、`webview-src/` 等子目录），逐个 `tsc -p <cfg> --noEmit`，不维护易过期的手写项目清单。缓存键 = 包内全部跟踪文件 + 经 `^transit` 链入的上游 workspace 包（`scripts/turbo-cache-audit.mjs check-types` 守）。mobile 的 task 先跑 `scripts/mobile-typed-routes.mjs` 重生成 expo-router 路由声明。

`scripts/typecheck.mjs` 只做秒级审计：除覆盖审计外，还断言每个 tsconfig 所在 workspace 的 `check-types`、每个可 lint 文件所在 workspace 的 `lint` 都走统一 runner（`lint` 只读，不得 `--fix` / `prettier --write`）——按包跑之后，「有文件不归任何 task」就是漏检。

## 新增源码或 workspace

- 生产文件进入该 workspace 的 `tsconfig.json`。
- Vitest 文件进入 `tsconfig.test.json`；优先继承 `@sigla/typescript-config/test.json`。
- E2E、Storybook 或平台工具使用自己的运行时配置，不把互斥的 DOM、Node、Worker 类型混进生产项目。
- 新 workspace 必须拥有至少一个可发现的 tsconfig，`package.json` 的 `check-types` / `lint` 用上面的统一 runner。漏配时审计会逐文件 / 逐包报错。

不再存在 TypeScript baseline、snapshot 或 update 命令。类型错误只有修复一种收口方式；禁止通过更新错误快照放行。
