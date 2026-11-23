# design-sync NOTES — @sigla/uikit

本文件是给「下一次 sync 的 agent」的排坑手册。每条 = 症状 → 根因 → 修法。

## 双人双镜像：projectId 按人覆盖（先读这条再定目标）

- **背景**：两人各自的个人 claude.ai 账号互不可见（对方的 project 查询直接 404），没有团队空间，
  所以一人一个 design-system project，都是本仓库 `@sigla/uikit` 的镜像；两个 project 之间永远不互相同步。
- **规则**：`config.json` 的 `projectId` 是默认 pin（leen 的 `982ab3d1-…`）。若存在
  **`.design-sync/config.local.json`**（gitignore，脚本不读、只给 agent 看），其 `projectId` **覆盖**
  `config.json` 的 pin——§1 定目标、settlement 记 pin、`_ds_sync.json` 远端锚点读取都以它为准。
  当前已知：jojo → `e81d9ddc-8b4e-4c5a-acd1-3f42ac1aaf12`（project 名 `Sigla`）。
- **为什么不改 config.json**：`validateConfig` 对键名严格，放不下第二个 ID；改 `projectId` 会让对方下次
  sync 查到 404 被迫重新建项目。因此 `config.json` 里的 pin **永远不提交改动**，本地覆盖走 local 文件。
- **工作流**：仓库代码是唯一权威源。谁 pull 了 `develop` 谁 re-sync 自己的 project（只在
  `src/ui/*` / `stories/*` / `theme.css` 变了时需要）。claude.ai/design 里做的 UI 优化导出后**只往壳里贴**
  （`apps/web/src/` / `packages/widgets/`），uikit 底座要改就手改源码 + story，合并后两人各自 re-sync。

## 仓库结构关键事实（决定整套 config）

- **`.` 主入口只导出 `cn`**：组件全走 `@sigla/uikit/ui/<kebab>` 子路径导出（`src/index.ts` 仅
  `export { cn }`）。这是本次 sync 一系列 config/fork 的总根源。
- **Storybook 靠 vite alias 解析**（`.storybook/main.ts`: `@sigla/uikit` → `../src`），不走
  node_modules。converter 打 bundle 需要 `@sigla/uikit` 可解析 → 在 root node_modules 建了
  symlink `@sigla/uikit → packages/uikit`（见下）。
- **react 挂在 monorepo 根 node_modules**（包级 node_modules 只有 typescript-config）。
  → `--node-modules` 必须传 **root** `<REPO_ROOT>/node_modules`（monorepo 根，不是 packages/uikit/node_modules）。
- 47 个 story 文件，63 个 `src/ui/*` 组件（16 个无 story，默认不同步）。

## [GENERAL] 组件发现：fork source-storybook 返回 `exported`

- **症状**：首跑 `components: 0` + `[TITLE_UNMAPPED] 47 titles don't match a package export`。
- **根因**：package-build 用 `exportedNames(.主入口 .d.ts)` 算 public-export 集（只有 cn），
  storybook 组件在 690 行被 `exported.has(c.name)` 全部丢弃。
- **修法**：fork `.design-sync/overrides/source-storybook.mjs`，让 `resolveStorybook` 返回
  `exported = new Set(storied 组件名)`（line 498 `src.exported ?? exportedSet` 采用它）。
  逐组件 props 提取 (propsBodyFor) 跨整个 .d.ts 树按名解析，不受影响。已在 cfg.libOverrides 声明。

## [GENERAL] bundle 全局：path-form dist extraEntries

- 组件要挂上 `window.SiglaUikit` 才能被 preview/design agent 用。用 `cfg.extraEntries` =
  `./dist/ui/*.js` + `./dist/chart/index.js`（**path-form**，ship 真实编译 dist）。
- **已知噪音（非 bug）**：每个 dist 组件都会触发一条 `[EXPORT_COLLISION] ./dist/ui/X.js exports
  X the main package also exports` —— 这是**误报**：fork 让 `exported` 含这些名字，collision 检查
  拿 extraEntry 名对 `exported` 比就「自撞」。主入口 `dist/index.js` 实际只导 cn，全局 X 仍正确指
  向组件。忽略这 44 条即可。（若哪天真加 icon sibling 包，才需要留意真 collision。）
- self-import `@sigla/uikit/lib/utils` 靠 root node_modules 的 `@sigla/uikit` symlink 解析。

## [GENERAL] CSS：cfg.cssEntry 指向稳定化的 storybook 编译产物

- **症状**：`[CSS_PLACEHOLDER]` / `[CSS_RUNTIME]` no static CSS。
- **根因**：真实完整 CSS（Tailwind v4 全量 + theme token，~150KB）在 storybook build 的
  `sb-reference/assets/<hash>.css`（Storybook 10 叫 `iframe-<hash>.css`，旧版叫 `preview-<hash>.css`）。
  旧版 Storybook 经 JS 注入、iframe.html 无 `<link>`，converter 的 scrape 抓不到；Storybook 10
  已改成 `<link rel="stylesheet">`（2026-09-17 实测），scrape 理论上能抓到，但 `cfg.cssEntry` 仍保留作
  稳定 pin。theme.css（10KB）只有 token 变量、无 utility class，不够。
- **修法**：把 `sb-reference/assets/*.css`（目录里只有这一个）拷成稳定名 `.design-sync/uikit-compiled.css`
  （gitignore），`cfg.cssEntry` 指它。
- **⚠️ Re-sync 风险**：hash 文件名每次 storybook 构建可能变；`uikit-compiled.css` 是**生成物**
  （gitignore，fresh clone 无）。re-sync 必须**先重建 sb-reference，再重拷** `cp
  .design-sync/sb-reference/assets/*.css .design-sync/uikit-compiled.css`，否则 cssEntry
  指向陈旧/缺失文件。（buildCmd 之外的额外手工步，driver 不会自动做。）

## 特殊组件

- **Form&Field**（field.stories，title `BASE COMPONENTS/Form&Field`）：`&` 非法标识符，
  `cfg.titleMap {"Form&Field": "Field"}` 映射到真实导出 Field。
- **Colors**（color.stories）：token 色板展示，无同名组件导出；`cfg.titleMap {"Colors": null}` **已排除**，不进 sync
  （47 个 story 文件 → 46 个组件卡片）。
- **Chart**（chart.stories）：多图表画廊（LineChart/AreaChart/…），无单一 `Chart` 导出；同 Colors，
  靠 fork 保留。全局图表组件经 `./dist/chart/index.js` extraEntry 提供。

## 环境/命令

- 构建 dist：`pnpm -F "@sigla/uikit..." build`（`...` 必带，否则漏 workspace deps）。
- reference storybook：`npx storybook build -c .storybook -o "$(git rev-parse --show-toplevel)/packages/uikit/.design-sync/sb-reference"`。
- converter：`node .ds-sync/package-build.mjs --config .design-sync/config.json --node-modules <ROOT>/node_modules --entry ./dist/index.js --out ./ds-bundle`。
- fresh-clone 额外步：root symlink `@sigla/uikit`、`.design-sync/node_modules → ../.ds-sync/node_modules`（fork 里 esbuild 解析用）、装 .ds-sync 依赖 + chromium、重建 sb-reference + 重拷 compiled css。

## Re-sync 风险 / 已知部分覆盖（fan-out wave 1 folded）

- ~~**[ASSETS_BLOCKED] `static.sigla.exchange`**~~：**已作废**——该域名从未存在（NXDOMAIN），2026-09-17 已把唯一引用处
  `select.stories.tsx` 改成 `app.hyperliquid.xyz/coins/*.svg`。远程资产现只有 Select（HL 币图）与 Avatar（github.com），
  compare/validate 需在有出网的 shell 跑。详见下方 2026-09-17 一节。
- **DropdownMenu [STORY_CAP] 6/8**：默认只抓前 6 story，尾部 2 个（多为额外 shortcut 变体）sibling-trusted 兜底、verified-by-upload。要逐一验证：`compare.mjs --components DropdownMenu --max-stories 8`。
- **Toggle 1 story 未配对（DefaultVariant 矩阵）**：`stories/toggle.stories.tsx` 里 `Default`（单键）与 `DefaultVariant`（`name:"Default"` 全矩阵）显示名撞车 → compare 按显示名配对只留一个，单键 Default 配对+match，矩阵未配对无 grade key。矩阵渲染无缺陷（结构孪生 `OutlineVariant` 完美匹配可证）。根治=改 story 源把 `DefaultVariant.name` 改成 "Default Matrix"（属仓库 stories 源改动，本次 sync 未动）。
- **首轮 fan-out（wave 1，24 组件）零 preview 修复**：全局设置（fork/extraEntries/cssEntry/ThemeRoot provider）验证极稳；无任何 owned preview、无 config skip/cardMode 追加。

## Re-sync 风险（fan-out wave 2 folded）

- **Badge [STORY_CAP] 6/7**：默认抓前 6 story，第 7 个（solid/rounded 变体）sibling-trusted 兜底。逐一验证：`compare.mjs --components Badge --max-stories 7`。
- **LineChart bar/composed 用未 seed `Math.random()`**：`stories/chart.stories.tsx` 模块加载时 `(random-0.45)*1000` 生成柱状数据，两侧每次渲染都不同。story 文件指纹稳定 → 正常 carry-forward 跳过、grade 不动；仅 `--force` 或 spot-check 重抓时柱高会变（**非回归**，构图/颜色/坐标轴一致）。要确定性对比可在 owned `.tsx` 里 pin 值或 seed fixture（本次未动）。
- **全 fan-out（wave 1+2，42 组件）+ solo（4）= 46 组件全部 match、零 owned preview、零 config skip、零真实 cardMode 追加**（GRID_OVERFLOW 的 column/single 在自愈阶段已批量应用）。

## Re-sync 风险（2026-09-17 jojo 全量重验，wave 1 folded）

- **`static.sigla.exchange` 是死域名**（DoH 查 Cloudflare → NXDOMAIN），不是「sandbox 无出网」。唯一引用处
  `stories/select.stories.tsx` 的 `COIN_ICON_URL` 已改成 App 真实源 `https://app.hyperliquid.xyz/coins/<SYMBOL>.svg`
  （6 币实测 200）。上面 wave 1 那条 `[ASSETS_BLOCKED]` 记录作废。
- **fake-ip 代理环境下 NXDOMAIN 会挂死**（DNS 解析成 `198.18.x.x`，连接不失败也不成功）→ validate 的
  `networkidle` 15s 超时报 `page.goto Timeout`。症状出现先查 story 里的远程 host 是否活着，再怀疑组件。
- **validate / compare 必须在有出网的 shell 跑**（Avatar 用 `github.com/shadcn.png`、Select 用 HL 币图）：
  Claude Code 里 Bash 关 sandbox；否则请求挂起、capture 超时。
- **[STORY_CAP] 尾巴（默认 6）**：Button 6/17、Input 6/19、Field 6/20、Badge 6/7、Avatar 6/7（`Group Sizes`）、
  DropdownMenu 6/8、Dialog 6/7。尾部 story sibling-trusted / verified-by-upload。
- **Toaster "All Types" 预览截图被 700px capture viewport 裁掉半个按钮**：compare 的 ds 侧 `fullPage:false`
  900×700，sb 侧 `el.screenshot()` 取元素全高 → 取景差异，非保真问题；可见部分像素一致。不建议为关闭态触发器
  改 `cfg.overrides.Toaster.viewport`。
- **Progress 轨道 `bg-transparent`**（`src/ui/progress.tsx`）→ 未填充部分两侧都不可见，是设计不是缺样式。
- **InputGroup "With Suffix" placeholder 贴左无 padding**：两侧一致，组件行为。
- **看小组件（badge / spinner）的 sheet 太小**：用 root node_modules 的 `sharp` 裁 `raw/` 原图再放大；
  `sips --cropOffset` 会裁出空白。
- **conventions.md 校验漂移已修（4 处）**：`space-y-3` 不在编译 CSS（改 `flex flex-col gap-3`）；`--long`/`--short`
  hex 过期（现 dark `#18ba86`/`#e85760`，light `#27b368`/`#da4949`）；`--primary` 已是中性色（dark 近白、light 近黑），
  不再是 "harbor-teal"。每次 re-sync 按 skill 规矩重跑一遍名称校验。
- **LineChart `[PORTAL?]` 是误报（wave 2 folded）**：Recharts 往 `document.body` 塞 `<span id="recharts_measurement_span">`
  做文字测量，compare 的 portal 探测器只排除 `div[id]` 不排除 `span[id]` → 报 `consider cardMode "single"`。
  **不要照做**：LineChart 是 12 图画廊，`single` 会丢 11 张；保持 `column`。任何 Recharts 组件都会触发同样告警，视为良性。
- **[STORY_CAP] 尾巴补充**：Tabs 6/10（Filter/Third/Trade/WithDisabled）、DatePicker 6/8（Range with Min/Max、Clearable Range）、
  LineChart 6/12（Trend Chart ×3、Ring Chart ×3——这 6 个是 TrendChart/RingChart 独立组件，不是已评级 6 张的变体；
  要单独验证跑 `compare.mjs --components LineChart --max-stories 12`）。
- **DatePicker 全部 story 默认关闭**（无 `defaultOpen`/`play`）→ 两侧只见触发器，popover 内容未被这套 story 覆盖验证。
- **Pagination "Single Page" 两侧都空白**：`total <= 1` 时组件返回 `null`（`src/ui/pagination.tsx`），设计行为，不需要 skip。
- **2026-09-17 全量结果**：solo 4 + fan-out 42 = 46 组件全部 match（每组件主 story 看图、overlay/provider 敏感组件逐 story 看图），
  零 owned preview、零 config skip/cardMode 追加、零 `[GENERAL]` 配置级问题。
