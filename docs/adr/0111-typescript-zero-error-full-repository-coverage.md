---
status: accepted
date: 2026-08-31
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0111: TypeScript 零错误且全仓覆盖

## 状态

Accepted（2026-08-31）。

## 背景

仓库曾用 `typecheck-baseline.json` 冻结存量错误。错误数后来已经归零，但根 `tsconfig.json` 仍只引用 Web 与 UIKit 三个项目，绝大多数 workspace 的测试文件又被生产 tsconfig 显式排除。Vitest 只转译、不做类型检查，因此 `pnpm typecheck`、单测与 CI 可以同时为绿，而测试仍读取已经删除的领域字段。ADR-0084 的 Prediction live sentinel 已记录过这种假绿。

这不是单个测试夹具的问题，而是正确性接口没有覆盖代码库：932 个测试文件以及 E2E 配置、Worker 测试、工具脚本和固定数据夹具均可能静默漂移。保留已经为空的 baseline 还提供了重新接受错误的控制面。

## 决策

### 1. 根命令自动发现项目

`scripts/typecheck.mjs` 是唯一根入口。它发现四桶 workspace 中的 `tsconfig.json`、`tsconfig.test.json` 与 `tsconfig.stories.json`，并以隔离进程、`--noEmit`、最多四路并发执行。根 `tsconfig.json` 不再充当不完整的手写项目清单。

### 2. 覆盖与正确性是同一条闸

脚本使用 TypeScript 自己的配置解析器展开每个项目的 `include`、`exclude` 与继承链，再把结果与四桶中的全部 `.ts/.tsx/.mts/.cts` 文件比较。任何源文件未被任一项目拥有时，命令在编译前失败并列出文件。重叠覆盖允许存在，因为生产与测试项目会共享被测源码。

### 3. 测试拥有独立配置

共享 `@sigla/typescript-config/test.json` 只定义严格测试默认值；每个 workspace 的 `tsconfig.test.json` 继承自己的生产配置和该 preset，因此沿用真实 paths、DOM/Worker 环境和 Published Language。E2E 与 Storybook 保留专用配置，避免把互斥运行时类型揉成一个巨型项目。

### 4. 类型错误必须归零

删除 `typecheck-baseline.mjs`、`typecheck-baseline.json` 及 update/snapshot 命令。pre-push 与 CI 直接运行 `pnpm typecheck`。类型错误不能通过快照更新获得豁免。

## 后果

- 当前 2,879 个 TypeScript 源文件由 47 个项目覆盖，生产、单测、集成测试、E2E、Storybook 与工具配置都进入同一正确性接口。
- 领域 Published Language 改动会在同一提交中指出全部过期夹具，不再等到运行到某条测试才发现。
- 新增 workspace 或把文件放到错误目录会先触发覆盖错误；维护者必须明确它属于哪个运行时项目。
- 根检查比旧的三项目增量构建更重，但项目隔离和四路并发限制了峰值；正确性不再依赖本地 `.tsbuildinfo` 是否新鲜。
- 本 ADR supersede `docs/architecture/adr/0001-typescript-engineering.md` 中 TypeScript baseline 的操作决策；其 strict 配置与历史记录仍有效。
