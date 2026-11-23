# @sigla/compiler-coverage

两壳（`apps/mobile` + `apps/web`）的 **React Compiler 覆盖体检**——纯静态，不跑浏览器、不接运行时 DevTools。

```sh
node tooling/compiler-coverage/compiler-coverage.mjs <report.json>
node --test tooling/compiler-coverage/*.test.mjs
```

## 为什么存在

React Compiler 是本仓「**不手动 memo**」这条规范的**全部前提**。它静默没跑（`@vitejs/plugin-react` v6 下实际发生过：v6 不再消费 `babel` 选项，旧写法被无声忽略）= 那条规范反过来变成性能负债。ADR-0133 D6 把这条能力误归给随 agent-browser 退役的运行时 DevTools——它有静态解法，这就是。

## 判据

Babel 过一遍源文件，产物同时满足两条才算 `compiled`：

1. import 了 `react/compiler-runtime`（Compiler 注入的 memo cache 运行时）；
2. 至少一处 `_c…(` 取用（只 import 不取用 = 没有任何组件/hook 被真正优化）。

`memoCacheCalls` 是第 2 条的计数，逐文件进报告。

## 两壳的 Babel 配置解析路径（**不同**，别互相猜）

| | mobile | web |
|---|---|---|
| 配置来源 | `require("expo/config").getConfig()` → Metro `production`/`ios`/`hermes` caller → 磁盘上的 `apps/mobile/babel.config.js` | **没有 babel 配置文件**；选项住 `apps/web/babel-pass.config.mjs` |
| 谁跑 babel | Metro | `@rolldown/plugin-babel`（**不是** `@vitejs/plugin-react` v6，它早已不消费 babel 选项） |
| 开关判据 | Expo config 的 `experiments.reactCompiler` | 读 `vite.config.mts` 的 **AST**：`WEB_BABEL_PASS_OPTIONS` 确实喂给 `babelPlugin(...)`、`babelPass` 确实进了 `plugins` 数组、且 `viteReact()` 没再收 `babel` 选项 |
| 额外门 | — | `@rolldown/plugin-babel` 的 include/exclude（`inBabelPass`）+ `reactCompilerPreset` 自带的 `rolldown.filter.code` 正则（`compilerApplies`）+ `applyToEnvironmentHook`（只对 `consumer === "client"` 生效） |

🔴 开关判据走 **AST 不走正则**：正则扫源码分不清 `// babelPass,`（注释掉的）与真注册，会在唯一那道 D6 守门上给假绿。已验红：注释掉 `babelPass,` → `registersBabelPass:false` → 8 个 web 文件全转 `omitted`；把选项改喂 `viteReact({ babel })` → `leaksToViteReact:true` → 同样全转 `omitted`。

🔴 web 侧的选项**不抄**：`apps/web/babel-pass.config.mjs` 是唯一来源，`vite.config.mts` 与本包 import 同一份对象，杜绝「构建用一份、体检抄一份」的漂移。

⚠️ 但**插件自己的内部实现是抄的**——`DEFAULT_INCLUDE` / `DEFAULT_EXCLUDE` 与 transform hook 的固定项（`babelrc:false` / `configFile:false` / parserOpts / `.jsx|.ts|.tsx` overrides），见 `web-shell.mjs` 头注 ②。这份抄件只对 `ROLLDOWN_BABEL_REPLICATED_RANGE`（当前 `^0.2.3`）成立；`apps/web` 声明的范围一漂出去，测试先红，逼人重读插件 dist 再更新。

🔴 两壳**各跑一个子进程**：`@lingui/babel-plugin-lingui-macro` 把 lingui 配置缓存在模块级变量里，同进程先后跑会让后一壳静默用错配置。见 `shell-report.mjs` 头注。

## 落点（四桶判据）

住 `tooling/` —— **不进运行时产物**，只是开发/CI 期的机器判据。原先寄住在 `tooling/mobile-performance/`，扩到 web 后那个目录名就不准了（它的身份是 mobile 真机性能取证 harness：journey 回放、`TouchProbe.m`、IPA 检查），故独立成包（SIGLA-742）。

## 文件

| 文件 | 干什么 |
|---|---|
| `compiler-coverage.mjs` | CLI 入口：起两个子进程，合并成一份报告 |
| `shell-report.mjs` | 单壳报告，JSON 打 stdout（`mobile` \| `web`） |
| `mobile-shell.mjs` · `web-shell.mjs` | 各壳的配置解析 + 受测文件清单 |
| `shared-workspace-hooks.mjs` | 两壳共享的 perps/spot hook 清单（同一份源文件，两条配置路径各判一次） |
| `classify.mjs` | 两壳共用的编译判据 + 仓库根路径解析 |
| `turbo.json` | `test` 的真实 inputs——受测文件全在包外，不声明的话 turbo 会缓存一次绿然后跳过**正是本闸要抓的那类改动** |
