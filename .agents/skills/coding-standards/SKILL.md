---
name: coding-standards
description: Sigo 的 TypeScript、React 与跨包架构硬规范。写或修改 .ts/.tsx 前必读，尤其是新建组件、拆分组件、提取 hook、写 useEffect/useState、接 React Query、写 zod 校验、新增包入口、使用 contract/server/headless、处理错误或补测试时。用本 skill 判断代码放哪一层、输入如何校验、包边界是否合法、React Compiler 下哪些写法要避免，文件多大该拆，以及界面如何对照设计稿。纯文档、纯配置改动可跳过；纯样式改动只需读「设计稿优先」一节。
---

# Sigo 编码规范

先读 [AGENTS.md](../../../AGENTS.md)、[GLOSSARY.md](../../../GLOSSARY.md) 和[领域模型](../../../docs/domain-model.md)。术语按 GLOSSARY.md，状态归属按领域模型。本 skill 只讲代码约束。

## 质量门

完成一次代码改动前至少执行：

```sh
pnpm format       # oxfmt，就地格式化
pnpm lint
pnpm types:check
pnpm check        # 日常快档，不含 Playwright；改到界面或接入路径时补跑相关 playwright spec
```

`pnpm lint` 是 oxlint（`.oxlintrc.json`：`correctness`、`suspicious`、`perf` 三类按 error，type-aware 与 deny-warnings 全开；原生 `typescript`、`react`、`import`、`unicorn`、`oxc`、`node`、`vitest` 插件，web 加 `jsx-a11y`；JS 插件 `sigo/boundaries`、`sigo/disable-reason`、`sigo/shell-visual-literal`（web/mobile 壳代码不写字面色值和写死的字号，web 另不写 px 值）、设计决策规则 `sigo/blue-in-progress-only`、`sigo/no-unread-dot`、`sigo/no-dim-unfocused-pane`、`sigo/no-emoji-icon`（见下文「设计稿优先」）和 `react-hooks-js` 的 React Compiler 规则）。规则逻辑的单测在 `tooling/tests/boundaries.test.mjs` 与 `tooling/tests/design-decision-rules.test.mjs`，随 `vitest run` 执行。禁用注释写成 `// oxlint-disable-next-line <规则> -- <原因>`，缺原因或已失效的禁用注释都会失败；在配置里关规则也要在上一行写 `// 关闭原因：…`。`pnpm types:check` 是根 `tsc --noEmit` 加全部 workspace。`pnpm check` 还会构建并跑单测，不含 Playwright；`pnpm check:full` 才包含全量 Playwright。

涉及用户操作或终端协议时补跑相关 spec；要真实 core 时按 [验收约定](../../../docs/agents/acceptance.md) 使用隔离环境：

```sh
SIGO_TEST_HC="$(command -v hc)" pnpm test
```

默认夹具跳过真实 core 的用例，报告里必须区分「夹具通过」和「真实 core 通过」。

## 严格 TypeScript

- 继承 `tooling/typescript-config/base.json`。`strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`noUnusedLocals`、`noUnusedParameters`、`verbatimModuleSyntax` 全部开启，不要用局部 `// @ts-ignore` 或关闭选项绕开。
- 外部数据先落到 `unknown`，用 zod schema 收窄。不要 `as SomeType` 把 `JSON.parse`、`fetch().json()`、数据库行或 postMessage 数据直接断言成业务类型。`as const` 只用于字面量，不用于绕过类型。
- `exactOptionalPropertyTypes` 下不要给可选属性赋 `undefined`。按现有写法条件展开：`...(signal && { signal })`。
- `noUncheckedIndexedAccess` 下数组/索引访问可能为 `undefined`，先判空或用 `find`/循环收窄。
- `verbatimModuleSyntax` 下只导入类型时写 `import type`，混合导入把类型放进 `{ type X }`。
- 全仓库（含 `apps/mobile`）的相对导入一律写真实后缀 `.ts` / `.tsx`，不写 `.js`，也不省略后缀；目录入口写全 `./dir/index.ts`。共享 base 开了 `allowImportingTsExtensions` 和 `rewriteRelativeImportExtensions`，构建产物里会改写成 `.js`，Node、Vite、Metro、tsc 读同一份源码。
- 只用可擦除的 TS 语法（`erasableSyntaxOnly`）：不写 `enum`、`namespace`、构造函数参数属性、`import x = require()`。枚举用 `as const` 对象加联合类型，参数属性改成显式字段。
- 导出用具名导出。默认导出只用于框架强制入口：Cloudflare Worker 的 `apps/relay/src/index.ts`、`vite.config.ts`、`tooling/tests/playwright.config.ts` 等。业务模块、组件、hook、schema 一律具名导出。
- 类型从 schema 推导：`type X = z.infer<typeof xSchema>`，不要把同一形状手写两遍。

## 外部输入校验

- 网络请求体、查询字符串、响应 JSON、流式事件、环境变量、localStorage/IndexedDB 读回值、core 线协议都是外部输入，必须校验。
- 线上结构放对应 context 的 `/contract`，用 zod 描述，边界处用 `safeParse`。参考 `contexts/access/src/contract.ts`、`contexts/terminals/src/contract.ts`。
- 服务端入口把非法输入映射为稳定错误码和状态码（`invalid_request`、`session_required`、`invalid_proof`），不要把 zod 错误或内部异常文本返回给客户端。参考 `apps/companion/src/http.ts`。
- 流式数据逐条解析并限制单条大小；截断或超限时失败，不跳过继续。参考 `readTerminalEvents`。
- 外来文档要保留未知字段（`z.looseObject`），不要因为本地 schema 丢掉其他客户端写的数据。参考 `contexts/layout/src/contract.ts`。
- Header、Cookie、端口这类简单标量可以手写判断，但仍要在入口集中处理；不要散落到领域对象里。
- 客户端对服务端响应也做 schema 校验，例如 `use-environment.ts`、`layout-api.ts`。信任边界不因“这是自家服务器”消失。

## 分层与 React-free

四类落点：`apps/` 装配运行，`contexts/` 持有领域约束或投影，`packages/` 提供通用能力，`tooling/` 放质量门和测试。

- context 的 `domain/`、`application/`、`infrastructure/` 与全部 `packages/` 保持 React-free：不能 import `react`、`react-dom`、`react-native`、`@types/react*`、`@tanstack/react-query`，不能出现 JSX 或 hook。`sigo/boundaries` 会拦。
- I/O 放 `infrastructure/`；领域规则放 `domain/`；跨对象编排放 `application/`。不要把 React 状态机或 UI 文案塞进这些层。
- React 渲染只在客户端壳内。`apps/web/src`、`apps/mobile/src` 负责视图和交互；桌面渲染复用 Web 壳，Electron 主进程保持无渲染代码。
- Web 源码三层（ADR-0011）：`src/routes/` 只放路由定义，页面与逻辑按领域放 `src/features/<领域>/`（`workbench`、`desktop`、`environment`、`account`、`settings` 等），`src/ui/` 是通用组件库；`src/` 根目录只留入口（`client.tsx`、`router.tsx`、`routeTree.gen.ts`、`route-states.tsx`、样式）。导航一律经 router（`Link`、`navigate`、`redirect`），组件不读写 `window.location` 和 `history`；整页离开 SPA 或读本站 origin 走 `features/account/page-location.ts`。桌面 bridge 从 router context 读（`useDesktopBridge`），不在模块顶层读 `window`。
- 多个客户端共享的 hook 放 `contexts/<name>/src/headless/`，并在该 context 的 `package.json` 声明入口后才能跨包导入。只在单一壳使用的 hook 留在壳内，例如当前的 `apps/web/src/features/environment/use-environment.ts` 和 `apps/web/src/features/workbench/layout-api.ts`。
- React-free 代码不能反向依赖本 context 的 `src/headless/`；边界测试已覆盖这条规则。

## contract、client 与 server

- `/contract` 只发布线上形状、zod schema、纯函数和类型。不能有 Node/Worker API、I/O、React、可变单例。客户端可以 import。
- `/server` 发布非渲染运行时服务，允许 Node 或 Worker API，仍然 React-free。客户端应用 `apps/web`、`apps/mobile` 不能 import `/server`；Companion、relay、桌面主进程等服务器运行时可以。参考 `contexts/access/src/server.ts` 只做 re-export。
- `/client` 发布设备一侧共用的 React-free 流程：只用 `fetch`、WebSocket、WebCrypto 等 Web、RN、Node 都有的 API，平台差异（存储、哈希实现、签名钥）由调用方以参数或 port 传入。Web、手机、桌面主进程都可以 import；服务器运行时不需要它。现有入口：`@sigo/access/client`（扫码添加设备、grant 承诺与核对码）、`@sigo/accounts/client`（`AccountApi`：账号会话、我的电脑、代签与删号，会话缺失或 401 一律抛 `AccountSessionExpired`）、`@sigo/relay/client`（经中继的端到端加密请求）。两个客户端出现同一段请求或协议逻辑时收进对应 context 的 `/client`，不要各写一份。
- 包入口由 `package.json` 的 `exports` 声明。不要写 `@sigo/terminals/src/...` 或相对跳到别的包；未声明入口会被 `sigo/boundaries` 拒绝。
- 新增线上字段或命令时同时改 schema、服务端解析、客户端调用和测试。不要只改一端。
- 新增跨包入口时同步 `package.json` 的 `exports`，必要时补 `tooling/tests/boundaries.test.mjs` 的用例。

## 设计稿优先

界面改动（含纯样式）按三步走：

1. **查 manifest**：在 [设计稿索引](../../../docs/design/README.md) 和 `docs/design/manifest.json` 找改动对应的画板和状态。没有画板时沿用 `docs/design/principles.md`、`docs/design/decisions/` 和现有组件库，不自创视觉语言。
2. **看图、读规格、查源码**：布局、信息结构、状态、文案和交互以画板为准。三样输入各管一件事：
   - **PNG 管观感**：`pnpm design:render <Board>` 在本地渲染，看 `docs/design/export/<Board>/<状态>.<主题>.png`（不提交，几秒重建）。先看图再动手。
   - **`spec.md` 管清单**：`docs/design/export/<Board>.spec.md` 列出状态轴、文案、共享组件和 token，逐项核对别漏。
   - **源码管精确值**：间距、字号、圆角、token 名、按状态的条件分支，读 `docs/design/<Board>.dc.html` 和它 `<dc-import>` 的共享组件画板（`DeskShell`、`PaneCard`…）。画板是 HTML + inline style，值直接可读；`renderVals()` 里是假数据和按状态切换的逻辑。源码和 PNG 对不上时以源码为准，并报出来（多半是渲染器缺陷）。

   再读相关设计决策。画板没画的交互态（hover、展开后的菜单）沿用决策和组件库，不自创。

3. **只用组件和 token**：视觉值经 `packages/design-tokens` 和 `apps/{web,mobile}/src/ui` 落地。token 或组件与画板不符时按 `design-system` 改源头，不在壳里局部覆盖；画板依赖未实现能力或与领域模型冲突时，做可做部分，偏差记在 manifest 对应条目并带票号。

四条可机检的设计决策由 lint 守门（逻辑在 `tooling/design-decision-rules.mjs`）：蓝色 `status-active*` 只经状态映射表（`statusTone` / `StatusDot` / `statusColor`）取，不写 `blue-*` / `sky-*` / `cyan-*`（0008）；未读只加粗，不由未读条件画圆点或 Dot / Badge（0009）；图标用 SVG，不写 emoji 和 ✓✕ 字形，reaction 这类用户内容放在 `emoji` / `reaction` 命名下（0019）；非焦点卡片不按焦点降不透明度（0023）。

交付前走 `design-review`。

## 动效

依据见 [ADR-0010](../../../docs/adr/0010-motion-system.md)。

- **选型**：
  - hover、颜色、spinner、骨架用 CSS（Tailwind `transition-*` / `animate-*`）。
  - Radix 浮层、sonner、vaul 保持各自的 CSS 动画。
  - 条件渲染的进出场、`layout` / `layoutId`、重排、可打断的位移用 motion。
  - 移动端只用 Reanimated，档位取 `ui/foundation/motionTokens.ts`。
- **入口**：Web 只从 `apps/web/src/ui/motion/index.ts` 取 `m`、`AnimatePresence`、hook 和预设。不直接 import `motion/*`，也不用整包 `motion.*` 组件：`sigo/motion` 会拦，`LazyMotion strict` 运行时也会报错。
- **取值**：
  - 进出场写 `<m.div {...presence.rise} />`，过渡写 `transition={transitions.enter}`。
  - `transition` 里不写时长、缓动、弹簧字面量。缺档位时改 `@sigo/design-tokens` 的 token 源，或在 `presets.ts` 加预设。
  - 位移、缩放幅度保持很小（几 px、0.96 量级）。
- **减少动态效果**：
  - `MotionProvider` 已统一用 `reducedMotion="user"`，CSS 侧由 `ui/styles/reduced-motion.css` 降级，组件里不再各自判断。
  - 只有动效承载信息时才用 `useReducedMotion` 给替代表达。
- **测试**：
  - Vitest 已全局跳过动画，断言直接读终态。
  - Playwright 全局按 `reducedMotion: "reduce"` 跑，桌面夹具对每个窗口同样处理。
  - 要验动画本身时在 spec 里 `page.emulateMedia({ reducedMotion: "no-preference" })`，参考 `tooling/tests/motion.spec.ts`。

## React 与 React Compiler

- 客户端已启用 React Compiler：Web 在 `apps/web/vite.config.ts` 用 `@vitejs/plugin-react` 的 Oxc 原生 Compiler（`react({ compiler: true })`），Expo 在 `apps/mobile/app.json` 打开 `experiments.reactCompiler`。
- 不要手写 `useMemo`、`useCallback`、`React.memo` 做默认优化。只有 profiler 证明瓶颈且 Compiler 无法覆盖时才加，并写明依据。
- 保持组件和 hook 可编译：渲染期纯函数、不改 props/state、不依赖可变外部状态。组件体内的 `try/finally` 和 `for await` 目前会让 Compiler bail out；不依赖组件状态的异步细节下移到模块函数。不要为了编译器删掉必要的 `finally`、清理或错误处理。
- `useEffect` 只用于同步外部系统：订阅、定时器、网络连接、浏览器 API。能从 props/state 算出的值在渲染期算，用户动作在事件处理器里做。
- 每个 effect 自己回收资源：`AbortController`、`clearTimeout`、`removeEventListener`、`observer.disconnect()`、终端 `dispose()`。异步函数在 `await` 后检查 `signal.aborted` 再写 state。
- 服务端状态用 React Query（`useQuery`/`useMutation`），query key 带上环境、core、视图等身份。不要把查询结果复制进 `useState`；本地状态只放 UI 选择、草稿、展开状态。
- 终端输入、布局写入等“结果未知”的请求不要自动重放。UI 显示未确认状态，由用户核对后决定。参见 `terminal-reply.tsx`、`mobile/src/terminal-observer.tsx`。
- 表单和交互要可用键盘和读屏：显式 `label`、`aria-*`、`type="button"`（不是提交按钮时）、焦点管理和输入法组合态。中文候选确认逻辑不能回退。

## 错误处理

- 预期内的领域失败用有类型的错误或判别联合表达，例如 `TerminalUnavailable`、`CoreRpcError`、`"conflict" | "unavailable"`。不要靠解析错误字符串判断类型。
- `catch` 参数按 `unknown` 处理，用 `instanceof` 收窄。只捕获能处理的错误；不能处理的继续抛。
- `catch {}` 只用于清理、取消、可选探测等确实无需上报的路径，并在旁边写明原因。
- HTTP 边界返回稳定错误码；日志和 UI 不泄露 token、grant、设备密钥或 core 内部路径。
- 安全边界失败要 fail closed：签名、proof、来源、会话校验失败立即拒绝，不要降级成匿名访问。
- 并发写入用事务或 CAS。布局写入带 version，冲突返回当前快照；设备撤销在同一事务里删除会话，并中止相关连接。

## 文件规模与拆分

以下是重构信号，不是机械上限；现有 `TerminalObserver` 等文件已超过，改动时优先提取，不做无关重写。

| 信号                | 阈值                  | 处理                                   |
| ------------------- | --------------------- | -------------------------------------- |
| 组件过长            | > 300 行              | 拆子组件或把状态逻辑提取成 hook        |
| 单文件过大          | > 400 行              | 按职责拆文件，contract/server/视图分离 |
| 函数过长            | > 60 行或多层嵌套 > 4 | 提前返回，提取具名函数                 |
| `useState` 过多     | > 5 个                | 合并相关状态或提取 hook                |
| `useEffect` 过多    | > 3 个                | 按副作用来源拆 hook                    |
| Props 过多/透传过深 | > 7 个或 > 2 层       | 合并对象、组合组件或使用 context       |
| 工具函数文件        | > 150 行              | 按领域拆分                             |

拆分时保留公开行为不变。不要为了行数制造只调用一次的浅包装。

## 测试

- 用户可见行为和 HTTP/终端协议用 Playwright，放 `tooling/tests/*.spec.ts`，默认走协议夹具；真实 core 用 `SIGO_TEST_HC`。测试应从公开入口操作，不 mock 内部实现。
- 边界规则、纯函数、schema 辅助逻辑和进程内服务用 Vitest；不要用 `node --test` 或 tsx。直接运行的 TS 脚本用 Node 原生类型擦除（`node script.ts`）。
  - 包自己的测试放包内：`apps/relay`、`apps/companion` 放 `test/**/*.test.ts`，`apps/web`、`apps/mobile` 与源码并排放 `src/**/*.test.{ts,tsx}`。每个包有自己的 `vitest.config.ts`（`name`、`environment`、`include`），并登记在根 `vitest.config.ts` 的 `projects` 里；新增包级测试时两处一起加。
  - 跨包的边界规则与仓库级检查放 `tooling/tests/*.test.mjs`，由根配置里内联的 `tooling` project 收录。
  - 单跑一个包：`pnpm vitest run --project <name>`。包级测试经 `exports` 导入其他 workspace 包的 `dist`，先 `pnpm build`。
- 断言值必须来自独立来源：spec、已知字面量、真实探针读数。不要用和实现相同的算法重算期望值。
- 新行为至少覆盖成功路径和一个失败/冲突路径。涉及终端的改动要说明是否影响 PTY 尺寸、输入字节顺序或接管代次。

## 收尾检查

- 变更没有跨过未声明的包入口，也没有把 React 带进 domain/infrastructure。
- 外部输入有 schema 校验，错误码稳定，未知结果不自动重放。
- 没有新增手动 memo；effect 有清理；异步后检查取消。
- 相关测试已补，`pnpm check` 和相关 Playwright spec 通过（收尾前跑 `pnpm check:full`）；真实 core 未跑时在报告里写明。
- React 诊断工具不是质量门。是否使用、覆盖边界和已知误报见 [react-diagnostics.md](../../../docs/agents/react-diagnostics.md)。
