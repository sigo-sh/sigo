# ESLint → oxlint + tsgolint 迁移（spike，2026-11-17）

起因：升 TypeScript 7 的唯一硬阻碍是 typescript-eslint（peer `typescript <6.1`，且其 parser 本身用 TS 解析 `.ts`，TS 7 下整个 ESLint 对 TS 文件失效）。前置 spike 见 [`../2026-11-17-tsgo-check-types/FINDINGS.md`](../2026-11-17-tsgo-check-types/FINDINGS.md)。
问：把 2028 行的 `eslint.config.mjs` 迁到 oxlint，规则覆盖、召回、误报、耗时、内存各如何。

- 版本：`oxlint@1.94.0`、`oxlint-tsgolint@7.0.2007`（tracks TS 7.0.2）、`oxlint-plugin-eslint@1.94.0`、`@oxlint/migrate@1.94.0`；对照 ESLint 9 + typescript-eslint 8.62（仓库现状）。
- 全部装在仓库外临时目录；配置只在测量时临时拷到仓库根、测完即删，**仓库零改动**（本文件除外）。
- 机器：本地 Apple M2 Pro（12 核）。CI runner 3 核 / 5G，绝对值不可直接搬。
- 资料：[Type-Aware Linting Stable](https://oxc.rs/blog/2026-07-22-type-aware-linting-stable)（tsgolint 覆盖 typescript-eslint 61 条 type-aware 规则中的 59 条）、[JS Plugins Alpha](https://oxc.rs/blog/2026-03-11-oxlint-js-plugins-alpha)、[oxlint-plugin-eslint](https://www.npmjs.com/package/oxlint-plugin-eslint)。

## 结论

**可行，但不能靠 `@oxlint/migrate` 机械转换，得重写配置**：召回已对齐，速度与内存都更好；误报全部来自同一个结构缺口（override 不支持 `ignores`），而本仓架构闸大量依赖它。

| 维度 | 结果 |
|---|---|
| 规则覆盖 | `@oxlint/migrate --type-aware` 转出 **242 条**，跳过 13 条。真缺口只有 `no-restricted-syntax`（9 处配置项，架构闸主力）、`import-x` 三条（`no-extraneous-dependencies` / `no-relative-packages` / `no-useless-path-segments`）、`no-undef`；其余 7 条是 oxlint 判定多余（strict mode / 已由别的规则覆盖）。缺口全部可经 JS 插件补上：`eslint-js/no-restricted-syntax`（`oxlint-plugin-eslint`）、`import-x-js/*`（别名，`import-x` 名被原生保留） |
| 自研 13 个插件 | 迁移工具生成的是不存在的包名（`eslint-plugin-<name>`，原配置是内联对象）；包一层 default-export wrapper 后**全部原样能跑**（ESLint 同构 API） |
| 召回（探针） | 一个故意违规的 web 页面文件（uuid 直引 / 原生 `<button>` / JSX 中文 / className 模板串 / inline hex / 浮空 promise / 无理由 disable）：**两边 11 条命中逐条一致**（规则、行、列；仅 eslint-comments 列号差异） |
| 速度（web `src`） | ESLint 91s / 2.7G → oxlint **10.4s / 2.2G（≈9×）** |
| 速度（全仓 apps+contexts+packages+tooling+scripts，单进程） | **52s / 4.7G**。去掉 JS 插件：18s / 5.0G；关掉 type-aware：52s / 0.64G ⇒ **墙钟大头是 JS 插件**（~35s，主要是全仓跑 `eslint-js/no-restricted-syntax` 的 esquery 选择器），**内存大头是 tsgolint**（全仓一个 program 集合 ~4.4G） |
| 误报（web `src`，ESLint 为 0 error） | oxlint 23960 条，可全部归因，见下表 |

### 误报归因（web `src`）

| 条数 | 来源 | 根因 | 修法 |
|---|---|---|---|
| 22367 | 测试文件里的 type-aware 规则（`no-unsafe-*` 等，值被判为 `error` 类型） | ESLint 配置用 `ignores` 把测试排除在 type-aware 之外；**oxlint override 不支持 `ignores`**（迁移工具已警告），也**不支持 `files` 取反 glob**（实测 `!apps/web/src/routes/**` 无效） | 末尾追加 override：测试 glob 下 type-aware 规则 `off` |
| 1398 | 源码 `restrict-template-expressions` / `no-base-to-string` 各 699，全是 Lingui 对象占位 `` msg({ message: `…${{ chain }}…` }) `` | 仓库用 `installLinguiPlaceholderExemption()` **monkeypatch ESLint 内部 `FileContext`** 吞掉这两条在 Lingui 占位上的报告；oxlint 原生规则无此钩子 | **已解（见下节）**：占位改写成 `${ph({ chain })}`，新规则 `lingui-ph-placeholder/prefer-ph` 强制 + autofix，原生规则不再误报 |
| 99 | `check-file/folder-naming-convention`（`$locale` 目录） | 同上，`ignores: ["apps/web/src/routes/**", …]` 丢失 | 追加 `off` override（单规则项可机械修） |
| 85 | `eslint-js/no-restricted-syntax`（中文闸 / 原生原语 / Dialog 宽度） | 同上，带 `ignores` 的配置项豁免丢失；且 ESLint 里多个配置项**整条覆盖**同一规则，迁成 override 后层叠语义对不上 | **不能机械修**：重构为每个闸一条独立命名规则（本地插件里各自 `create`，按 `files` 挂、豁免用 `off`），顺带让报错可按闸定位 |
| 9 | `react(purity)` 5、fixture 文件 `no-extraneous-dependencies` 3、a11y 1 | 原生 React Compiler 规则实现差异 / fixture 未被视作测试 / `control-has-associated-label` 的 `includeRoles` 选项 oxlint 不认（已剥掉） | 逐条看；`includeRoles` 是保真损失 |

## Lingui 对象占位的解法：`ph()` + 专用规则

不在 linter 里吞报告，改写法：Lingui 5（仓库 5.9.5）的 `@lingui/core/macro` 导出 `ph(def: LabeledExpression): string`。

| 验证 | 结果 |
|---|---|
| 编译产物 | 用仓库的 `@lingui/babel-plugin-lingui-macro`（`apps/web` 的 lingui config）编 `msg` / `t` 两种写法：`${{ chain }}` 与 `${ph({ chain })}` **逐字节相同**（id `fB58qC` / `Kxwgoy`、占位名、values 全同）⇒ catalog / 译文零影响 |
| tsgolint | 对象写法报两条，`ph` 写法 0 条；同文件真 bug `` `${payload}` `` 照报 |
| 新规则 | `tooling/eslint-rules/lingui-ph-placeholder.mjs`（`prefer-ph`）：纯语法、复用 `lingui-placeholder.mjs` 的 Lingui 宏解析；autofix 包 `ph(…)`，按需补 core/macro 导入（`@lingui/react/macro` 不导出 ph）、复用已有别名 / namespace，本地有非 Lingui 的 `ph` 时只报不修。红绿环 `scripts/lingui-ph-placeholder-fixtures.mjs`（根脚本 `lint:lingui-ph-placeholder-fixtures`，CI fixtures job 自动发现） |
| 两个 linter | ESLint RuleTester 全绿；oxlint JS 插件下检测与 `--fix` 产物一致 |
| codemod 规模（dry-run，未写盘） | **390 文件 / 1761 处**（mobile 1052 · web 699 · contexts/bot 10），全部可自动修、一轮修完；所有命中文件已有 core/macro 命名导入，只追加 `, ph`，不新增 import 行 |

已知边界：`const { t } = useLingui()` 解构出来的 `t` 不是 import 绑定，现有豁免与新规则都不认（沿用同一套解析）；仓库目前没有这种写法带对象占位。

已落地（2026-11-17，ESLint 下先做，与 oxlint 迁移解耦）：规则接进 `eslint.config.mjs`（第 25 段）；codemod 改 390 文件 / 1761 处；删 `installLinguiPlaceholderExemption()`（`lingui-placeholder.mjs` 只留 Lingui 宏 AST 判定）；`lingui-placeholder-lint-fixtures.mjs` 的 good 样本改 `ph()` 写法并加「裸对象报 prefer-ph」断言。验证：web / mobile / bot 全量 type-aware lint 绿（无 monkeypatch）、两个红绿环绿、catalog 只有 `#:` 行号漂移（msgid / 译文 0 改动）、web 相关单测 117 文件全绿。

`ph()` 顺带暴露的类型问题：`ph` 要求值是 `string | number`，裸对象写法不约束值类型。5 处传了 `string | null`（web 3 + mobile 2），逻辑上该分支不可能为 null，但 TS 无法跨变量收窄。按语义修，不用 `?? ""` / 非空断言：`useResetTime` 加重载（传 `string` 返回 `string`）；`GroupSendRejection` 把 countdown 计算挪进已收窄 `plan.retry` 的分支；`DepositForm` 照同文件兄弟函数加 `minUsdc !== null` 守卫。

## 其他发现

- 配置文件位置敏感：override 的 `files` glob **相对配置文件目录**解析；配置放仓库外时几乎所有 scoped 规则静默不命中（第一次探针只命中 5/11）。落地时配置必须在仓库根，且闸的红绿环要覆盖「配置挪位置」。
- `no-restricted-imports` 原生实现用 Rust 正则，**不支持 look-around**；仓库有 1 处 `^@sigla/(?!(uikit|widgets)(/|$))`，已改走 `eslint-js/no-restricted-imports`。
- 迁移工具丢弃了 override 级 `settings`（`react` 版本、`import-x/resolver`）。
- JS 插件仍是 **alpha**；本仓架构闸（`no-restricted-syntax` + 13 个自研规则）全部落在 JS 插件层。插件层若静默失效 = 闸形同虚设，CI 必须有「每个闸各一例必红」的红绿环（现有 `scripts/lib/eslint-fixture-linter.mjs` 要改到 oxlint 上）。
- `lingui-placeholder.mjs` 依赖 ESLint 内部模块路径，迁走后应删除。

## 对 CI 的含义（推算，未在 runner 上实测）

- 现状 `lint` job 7m53s（run 44080401255，3 核、按包串行、几乎全 MISS）。
- 全仓单进程 type-aware 峰值 4.7–5.0G **装不进 5G 容器**：要么仍按 workspace 分包跑（web 单包 2.2G 可行），要么换更大的 runner。
- 收益主要来自 type-aware 部分（tsgolint）；JS 插件层是新的墙钟瓶颈，`no-restricted-syntax` 重构成独立规则后可按 `files` 精确挂载、减少全仓选择器遍历。

## 落地形态（建议，未实施）

1. 不用迁移工具产物直接上，按 ESLint 配置的**闸语义**手写 `.oxlintrc.json`：原生规则直迁；每个 `no-restricted-syntax` 闸拆为本地插件里的独立规则；豁免全部改为显式 `off` override。
2. 先落 Lingui `ph()` codemod（见上节，ESLint 下即可做）。
3. 等价性验收：对全仓每个文件比对「ESLint `--print-config` 的生效规则集」与 oxlint 生效规则集，而不是只比报错数；再加每闸一例的必红探针。
4. 与 TS 7 升级同一批落：删 typescript-eslint / ESLint / `lingui-placeholder.mjs`，`typescript` 升 7，`check-types` 直接用 `tsc`（见 tsgo spike）。
5. 这是 ADR-0308 / 各 lint 相关 ADR 级的工具链变更，落地前写新 ADR。

## 未覆盖

- 只对 web 做了误报全量归因；mobile / contexts / packages 未逐条归因（全仓 67415 条，推测同类）。
- 没在 CI runner 上实测。
- 没测 `oxfmt` 替 Prettier、编辑器 / LSP 体验、`--fix` 行为。
- 没核对 tsgolint 缺的 2 条 type-aware 规则是否本仓在用。
