# React 诊断评估（HERD-29）

结论：**暂不接入 react-doctor，不改 `pnpm check`。** 当前收益不足以抵消误报、存量 error 和额外依赖；保留手工试用方式，并在 React 覆盖面或工具精度变化时重评。

## 实测环境

- 仓库：Herdbeat；本评估在 HERD-29 的隔离 worktree 中执行，具体路径随机器和 worktree 变化，不写入文档
- 基线：`16fb56b`（`feat/herd-23-project-skills`）
- React Doctor：`0.9.23`，通过 `pnpm dlx` 临时运行，未写入依赖或 lockfile
- React：Web 19.2，Mobile 19.2.3；两端均已启用 React Compiler
- 执行：`pnpm dlx react-doctor@latest --no-telemetry --yes`，另跑 `--json` 取数量

```sh
pnpm dlx react-doctor@latest --no-telemetry --yes
pnpm dlx react-doctor@latest --no-telemetry --json --yes > /tmp/herd29-doctor.json
```

结果：扫描 `@herdbeat/web`、`@herdbeat/mobile` 共 24 个文件，约 2.8–3.7 秒；26 条诊断（8 error、18 warning），涉及 8 个文件。命令退出码为 1。

| 规则                                      | 数量      | 判断                                                                |
| ----------------------------------------- | --------- | ------------------------------------------------------------------- |
| `react-hooks-js/todo`（Compiler bailout） | 7 error   | 真实限制：6 处 `try/finally`、1 处 `for await`                      |
| `effect-needs-cleanup`                    | 1 error   | 误报：定时器在 effect 的 cleanup 中 `clearTimeout`                  |
| `no-high-complexity-react-function`       | 5 warning | 真实可维护性信号，范围过宽                                          |
| `no-giant-component`                      | 2 warning | 真实：端侧 `TerminalObserver` 超过 300 行                           |
| `no-set-state-after-await-in-effect`      | 3 warning | 误报：写入前都检查了 `signal.aborted`                               |
| `no-loading-flag-reset-outside-finally`   | 2 warning | 1 真（`terminal-reply.tsx` 无 `finally`），1 误报（已在 `finally`） |
| `async-await-in-loop`                     | 1 warning | 误报：按字节顺序串行写入终端                                        |
| `async-defer-await`                       | 1 warning | 真实但低价值：守卫可提前                                            |
| `rerender-lazy-ref-init`                  | 1 warning | 真实但低价值：`useRef(Promise.resolve())` 每次渲染新建 Promise      |
| `button-has-type`                         | 1 warning | 误报：该按钮就是表单提交按钮                                        |
| `click-events-have-key-events`            | 1 warning | 误报：终端容器的捕获式点击不是可聚焦动作                            |
| `only-export-components`                  | 1 warning | 真实但属于 HMR 风格问题，非行为缺陷                                 |

至少 8/26 条与仓库现有且正确的模式冲突；真实高价值的新信号主要是 Compiler bailout，但它要求改动多处移动端异步代码。

## 代表性验证

2026-11-24 用两个临时文件模拟典型改动，只跑现有 lint 的对应规则，验证后删除，不提交。HERD-57 换成 oxlint 后用同样的探针重跑过，结果见下表第二行：

| 临时改动                                                                                                                                   | 结果                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `apps/web/src/__herd29-probe.tsx` 在 `if` 内调用 `useState`；`apps/web/src/__herd29-boundary.ts` 从客户端 import `@herdbeat/access/server` | `pnpm exec eslint <两个临时文件>` 报 2 个 error：`react-hooks/rules-of-hooks` 和 `herdbeat/boundaries`，退出码 1 |
| 同上，文件名 `__herd57-*`（HERD-57，oxlint 1.95.0）                                                                                        | `pnpm exec oxlint <两个临时文件>` 报 2 个 error：`react(hooks)` 和 `herdbeat(boundaries)`，退出码 1              |

这两类代表性改动都由 `pnpm check` 的 lint 阶段拦截，不需要 react-doctor 才能发现；临时文件已删除。干净树上 `pnpm check` 通过：lint、类型、构建和 Playwright 共 9 passed / 2 skipped，跳过的是未设置 `HERDBEAT_TEST_HC` / `HERDBEAT_TEST_DESKTOP` 的真实 core 与桌面用例。

## 与 `pnpm check` 的覆盖对比

`pnpm check` 当前覆盖：

- `oxlint`（type-aware、deny-warnings）：`correctness`/`suspicious`/`perf` 三类、原生 React hooks 规则、`apps/{web,mobile}` 经 JS 插件加载的 `eslint-plugin-react-hooks` Compiler 规则、`herdbeat/boundaries`。
- Vitest 的 `tooling` project（`tooling/tests/boundaries.test.mjs`）：跨包入口、React-free 分层、客户端不能 import `/server`。
- `tsc --noEmit` 加全部 workspace 的 `types:check`：严格 TypeScript。
- `turbo run build`：各端构建。
- Playwright 协议夹具：配对、查看、接管、布局、通知、中继等真实行为。

react-doctor 当前覆盖、而质量门没有覆盖的：

- React Compiler 静默 bailout（`react-hooks-js/todo`）。现有 `react-hooks/unsupported-syntax` 没有报出这些 `try/finally`/`for await`。
- 组件复杂度、超大组件、部分异步状态启发式。
- 少量可访问性和 HMR 风格规则。
- 依赖供应链检查（默认开启）。

react-doctor 不覆盖、也不应替代质量门的：

- 类型错误、包边界、React-free 约束、构建失败。
- Companion/core 线协议、终端字节顺序、PTY 尺寸、接管代次、布局 CAS、真实浏览器行为。
- 移动端原生视图、键盘、读屏和真机旋转。
- 本次只扫描到两个 React 应用；`contexts/`、`packages/`、`apps/companion` 的非 React 代码不在其项目选择内。

## 不接入的依据

1. **存量 error 会让门禁直接变红。** 未改代码已有 8 个 error；要么重构移动端 Compiler bailout 和 effect，要么用 baseline/关闭规则。前者超出本次范围，后者削弱工具价值。
2. **误报集中在仓库的有意模式。** 取消后不写 state、串行写终端、effect 内定时器清理、表单提交按钮都被报。编码规范要求这些模式，接入后需要长期维护例外。
3. **新增依赖和维护面。** 临时运行已拉取约 191 个包；若写入 devDependency，还要处理 lockfile、版本升级、规则改名、遥测与供应链扫描策略。当前 React 代码面较小，收益不成比例。
4. **Compiler bailout 是真实问题，但适合单独治理。** 7 条都来自移动端的 `try/finally` 和 `for await`，不是普通业务 bug。应作为性能专项评估，而不是在编码规范票里接一个阻塞门。

## 保留的手工试用

只在明确要排查 React 性能/结构问题时运行，且固定版本、关闭遥测：

```sh
pnpm dlx react-doctor@0.9.23 --no-telemetry --yes
```

从单个应用目录看规则解释时在该目录执行，例如：

```sh
cd apps/mobile
pnpm dlx react-doctor@0.9.23 why src/terminal-observer.tsx:194 --no-telemetry
```

结果只作为线索：先核对是否为仓库有意模式，再决定是否改代码。不要把分数或诊断数量写进验收结论。

## 重评条件

满足任一条件时重新评估：

- 修复移动端 Compiler bailout，或 React Compiler 支持组件体内的 `try/finally` 与 `for await`。
- React 客户端代码明显增多，现有 React Hooks/类型门禁出现漏检。
- react-doctor 能稳定区分取消守卫、串行 I/O、effect cleanup 等模式，误报显著下降。
- 团队愿意接受固定版本、关闭遥测、使用 baseline 的非阻塞 CI 增量检查。
