---
status: accepted
---

# 工具链统一到 Oxc 与 TypeScript 7

项目还在早期，迁移成本最低，所以一次性把 lint、格式化、转译、打包和库构建统一到 Oxc / Rolldown，TypeScript 同时升到 7.0（Go 原生编译器）。目标是只留一套源码约定：真实后缀的 import、只用可擦除的 TS 语法、导出写显式类型，让 Node、Vite、Metro、tsdown 和 tsc 都能直接读同一份源码，不留兼容层，也不留第二套工具。

## 决定

- **TypeScript 7.0**：直接升 `typescript@7`，不经过 6.0 过渡。`tsc --noEmit` 只做类型检查，不再产出构建结果。7.0 没有稳定的 JS API，仓库里也没有工具依赖它；以后哪个工具确实需要，只为它单独装 `@typescript/typescript6`。
- **源码约定**（所有 tsconfig）：
  - 开 `erasableSyntaxOnly`：不用 enum、namespace、构造函数参数属性。
  - 开 `allowImportingTsExtensions` + `rewriteRelativeImportExtensions`：相对 import 一律写真实后缀 `.ts` / `.tsx`。mobile 也一样。
  - 发布 `exports` 的包开 `isolatedDeclarations`。
  - mobile 不再继承 `expo/tsconfig.base`，按 base.json 自己写全。
- **Lint 用 oxlint**，删掉 ESLint、typescript-eslint 和 prettier：
  - `correctness`、`suspicious`、`perf` 三类按 error 处理，开 `--type-aware`（tsgolint v7）和 `--deny-warnings`。
  - 原生插件：`typescript`、`react`、`import`、`unicorn`、`oxc`、`node`、`vitest`；web 加 `jsx-a11y`。
  - `sigo/boundaries` 改写成 oxlint JS 插件。React Compiler 相关规则经 `jsPlugins` 加载 `eslint-plugin-react-hooks`。
  - 关闭规则的注释必须写原因。
- **格式化用 oxfmt**：默认风格，开 import 排序和 Tailwind class 排序。`oxfmt --check` 放进 `pnpm check`。首次全仓库格式化单独提交，并写进 `.git-blame-ignore-revs`。
- **Web 用 Vite 8 + `@vitejs/plugin-react` v6**：React Compiler 走 Oxc 原生（`react({ compiler: true })`），不再用 Babel。
- **库构建用 tsdown**：contexts、packages、companion、desktop 都用 tsdown 产出 `dist` 和 `.d.ts`，声明文件由 Oxc 的 isolatedDeclarations 生成。
- **单元测试只用 Vitest**：根目录 `vitest.config.ts` 用 `projects` 收拢 web、mobile、relay、tooling 的测试，去掉 `node --test` 和 tsx。tokens 脚本这类直接跑的 TS 用 Node 24 原生类型擦除执行。端到端验收仍用 Playwright。

## 不迁的部分

- **mobile 打包**：Metro + `babel-preset-expo` + NativeWind babel 没有 Oxc 路线，mobile 的 React Compiler 仍由 Expo 经 Babel 挂载。lint、格式化、类型检查、单元测试照常覆盖 mobile。
- **relay 打包**：Workers 的部署和 D1 迁移绑定在 wrangler 上（见 ADR-0003），继续由 wrangler（esbuild）打包。
- **Playwright**：不属于 Oxc 范畴。

## 回退条件

下面三处用的是 alpha、beta 或实验性组件，回退成本都控制在一处配置：

- Oxc 原生 React Compiler 一旦出现编译结果和 Babel 不一致、且找不到上游修复，web 改成 `@rolldown/plugin-babel` + `babel-plugin-react-compiler`。
- oxlint `jsPlugins` 加载不了或误判：boundaries 降级为 `tooling/` 下独立的 Node 检查脚本，React Compiler 规则暂时缺席，并在票里记为偏差。
- oxfmt 输出不稳定（同一份文件反复格式化结果不同）：暂停 `--check` 门，等上游修复，不退回 prettier。

## 后果

- 约 1050 处相对 import 要改后缀，所有导出函数要补显式返回类型；两处参数属性改成显式字段。
- 下面这些文档引用了旧工具，迁移时必须同步：`docs/agents/react-diagnostics.md`（探针证据要用 oxlint 重跑）、`coding-standards`、`e2e`、`verify-desktop`、`package-desktop` 这几个 skill，以及 `docs/design-system/inventory.md`。
- 落地顺序：
  1. oxfmt 全仓库格式化
  2. TS 7、tsconfig 约定和 import 后缀
  3. oxlint
  4. Vite 8 与 Vitest 收拢
  5. tsdown

  每一步都要通过 `pnpm check`。
