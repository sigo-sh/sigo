# 目录结构重整迁移 spec（八批）

> 目标态判据见 [ADR-0102](../adr/0102-directory-four-buckets-and-slicing-constitution.md)；决策出处 = [SIGLA-104 地图](https://linear.app/forsigner/issue/SIGLA-104) 七张已结票的 resolution comment。本 spec 只写**执行判据**：批次边界、依赖、每批交付物（含闸与文档）、验证钢印。执行时按 `/to-tickets` 切实现票，一批一票或一批多票均可，但**批为合并单元**——每批独立 PR、全闸绿、develop 随时可发。

## 全局硬约束

- **禁临时 re-export / 新旧双门并存**：每批把所碰目录连 import 重写一次性做完（tsc 驱动）；批界沿目录切、不沿 API 切。
- **每批验证钢印**（缺一不可）：
  1. `git diff -M --stat` 移动全被识别为 rename（新增/删除仅限闸与文档）；
  2. 测试断言零改动（快照/夹具路径重指不算断言改动，逐条列出）；
  3. 涉及带 lingui 文案的移动 ⇒ 两壳 `i18n:extract` 重生 `.po`（`#:` 引用 1718 行会漂移，`i18n:check` 是 `git diff --exit-code`，不重生必红）；
  4. 全仓 `pnpm typecheck` 绿（monorepo 只认这个入口，别裸跑 tsc/vitest）；
  5. 新增/改动的闸先造违规验捕获率（阳性 + 阴性对照），再进 CI——护栏两问：进 CI 了吗？有空集断言吗？
- **文档随批**：批内触及的 CLAUDE.md / CONTEXT-MAP / AGENTS.md / 各包 CONTEXT.md 段落同批更新；全量重核归 B8。
- 三份大 baseline（eslint / typecheck / i18n-english-source）当前零存量——**窗口期内执行**，若执行前有新存量流入，先归零再动批。

## 批次与依赖

```
B1 ∥ B2 ∥ B3 ∥ B4  →  B5(需 B2,B4)
        B6, B7(需 B2)  →  B8(需全部)
```

### B1 桶与包卫生

- 顶层新建 `tooling/`；`git mv` 迁入 `typescript-config`、`vitest-config`、`test-evidence`；根目录 `eslint-rules/` 收编为 workspace 包（`tooling/eslint-rules`，补 package.json）。`scripts/` 留根。
- `@sigla/utils` 解散：4 文件（errorMessage×2 / useDevice）沉 `apps/web`，包删除，web 内 import 改内部相对路径。
- perps `package.json` 删三条幽灵依赖（uikit / widgets / trade-settings）。
- 连带闸/配置：`pnpm-workspace.yaml` 加 `tooling/*`；turbo/根 tsconfig 引用核对；**harness 桶名白名单 4 处**（harness-path-probe TOKEN_RE、arch-headless-purity、lingui 自动发现、i18n-catalog-coverage——SIGLA-106 点名的桶级盲区）全部补 `tooling`，并用捕获率 fixture 验「白名单漏改会被探针抓红」。
- 文档：CLAUDE.md「目录结构」节 + CONTEXT-MAP 包清单改四桶 7 包。

### B2 闸基建（先于一切大移动）

- **薄路由闸 ×2**：mobile `app/**` route 文件 ≤10 行且唯一 default re-export；web `routes/**` 非 lazy 文件只含 server-safe route lifecycle 且无 JSX/顶层执行，`X.lazy.tsx` 只把 imported page component 接到本文件直接声明的 `createLazyFileRoute`（TanStack 生成器不追踪 `Route` re-export）。AST 检，进 eslint-rules 或独立探针。
- **层根 ≤10 闸**：contexts 四层层根直挂文件计数（index/server/testing 门豁免），arch-dir-shape 同型、带 baseline 棘轮（B3 前存量进 baseline，B3/B8 清零）。
- **trading-write-entry-audit 改造**：45 条精确文件路径注册表改为 arch-scopes 派生（scope + 通配），逐文件 count/guards/writes 数字断言保留，闸语义不减；先造「移动一个受审文件」的违规验证新形态咬得动。
- 捕获率 fixtures：以上三件各配阳性 + 阴性对照，进 CI。

### B3 context 切片

- prediction `domain/` 根约 75 平铺文件按战术类型桶收编（`entities/ value-objects/ calculators/`；跨聚合派生入 application 的按 ADR-0009 判）。
- perps `domain/order/`（18 文件）拆归类型桶。
- perps `testing/` 目录改单文件门 `src/testing.ts`（`./testing` export 指向随改）。
- 两壳 `i18n:extract` 重生 `.po`。
- 文档：perps / prediction 的 CONTEXT.md 目录段。

### B4 account 下沉

- `apps/web/src/account` 的 8 个纯 hook（useMasterAddress / useTradingGate / useTradingSigner / useEnableTrading / useEnableTradingExplainer / tradingWriteIntentContext + Provider 等）沉 `contexts/account` headless。
- **useTradingSigner 先核并**：壳内同名包装与 `@sigla/account` 既有实现（CONTEXT-MAP L80）归一成一份，消费方全指内核门。
- 壳内 `account/` 留：24 个 JSX + usePolygonWalletClient（Privy/viem 接线）+ 两份文案 catalog。
- 文案遵循 per-shell catalog 惯例（ADR-0095）：下沉 hook 不带 lingui macro；带文案的部分留壳。

### B5 web trade 收编（依 B2、B4）

- `pages/trade`（182 文件，含 `positions/` 24 平铺）package-by-feature 重排；共享件归属**实测 fan-in 定**（语义直觉命中率≈0 的教训在案），兄弟面禁互引闸倒逼上提。
- audit 注册表已是 scope 派生（B2），移动零注册表成本；数字断言逐条复核。
- eslint-baseline 中 trade 相关条目清零。

### B6 web portfolio 收编（依 B2）

- `portfolio/` 重排 + drawer 残件（`fixtures.tsx` / `format.ts`，在 arch-dir-shape baseline）归位。

### B7 mobile trade 收编（依 B2）

- `screens/trade` 37 文件收编；`screens/` 根散件 BotScreen / OverlayScreen 归域或确认跨域占位。
- arch-dir-shape baseline 的 mobile 条目清零。

### B8 收尾

- 断言：eslint-baseline（121 条存量）、arch-dir-shape baseline 全清零；层根闸 baseline 清零。
- 文档全量重核：prediction 纳宪（9 业务 context 名单）、包清单四桶化、`ls features` 化石清除、`@sigla/shared-kernel/hl-acl` 子路径措辞归一（实际从 `.` 门出）、ADR-0102 状态转 Accepted、补路径追溯表（旧→新，沿 ADR-0053 模式）。
- 复跑全部捕获率 fixtures + 空集探针。

## 风险与回退

- 每批独立 PR ⇒ 回退 = revert 单 PR；禁跨批 shim 保证 revert 后无幽灵门。
- 桶级操作只有**新增**（tooling/），无改名——SIGLA-106 判定的 4 处假绿盲区仅由改名触发，新增走白名单补齐 + fixture 验证。
- `.po` 漂移是每个移动批的固定税，钢印第 3 条兜底；漏交会在 CI `i18n:check` 红，不会静默。
