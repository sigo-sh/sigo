---
status: accepted
date: 2026-08-16
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0099: 仓位分享卡是**对外发布物**，不是应用 UI 的延伸

- 状态：Accepted
- 日期：2026-08-16
- 决策者：founder / web shell
- 关联 grill：本次 grill-with-docs 会话（"我想做仓位分享功能，类似官方，完全复刻"）
- 关联：[ADR-0049](./0049-pure-headless-kernel-jsx-in-shells.md)（JSX 回壳——卡面组件落 `apps/web`，快照选择器落 `contexts/perps`）、[ADR-0061](./0061-mockup-restoration-contract-tokens-over-pixels.md)（还原契约：token 优先于像素、缺件走扩展不写死 hex——本决策给出「恒定色也必须是 token」的具体解法）、[ADR-0095](./0095-web-copy-catalog-consolidated-into-shell.md)（文案落壳——本决策给出一个**刻意的例外面**：卡面串不进 catalog）、[ADR-0094](./0094-locale-single-declarative-registry.md)（17 个 locale，是「卡面不翻译」的代价面）、[ADR-0051](./0051-test-layering-unit-integration-e2e-and-shared-test-kit.md)（分层：导出链路只有 e2e 覆盖）

## 背景

HL 官方在持仓表 PnL 单元格给了一个分享入口，弹出一张可存图 / 可发推的战绩卡。要求是「完全复刻」。

复刻过程中撞上三件本仓与 HL 不同构的事，逼出一条更根本的判据：

1. **我们没有 referral 系统。** HL 卡面底部与右栏各印一次 `app.hyperliquid.xyz/join/<code>`。本仓靠 **builder code 赚 builder fee**，不是 HL referral 的分销方；全仓零 referral 代码、无 `/join` 路由。照抄这一块等于凭空造一个不存在的产品面。
2. **我们有主题切换，HL 没有。** 本仓 light/dark 双主题；HL 那张卡是恒定深色。若卡面吃语义 token，light 模式用户截出来的图会是一张白卡。
3. **我们有 17 个 locale，HL 只有英文。** 卡面 `Entry Price` / `Mark Price` / `LONG 20X` 若进 catalog，17 种语言会去撞同一套固定宽度排版。

三件事表面无关，实际同源：**这张卡离开本站之后才开始它真正的生命**。它的读者不是当前用户，是推特时间线上的陌生人。用「应用 UI 该怎么做」的默认反射（吃主题、吃 locale、复用现有 token）去做它，每一条都会得出错误答案。

## 决策

**把分享卡建模成「发布物（outbound artifact）」而非「持仓表的另一种渲染」。凡是与「谁在看」有关的轴，一律按站外读者定，不按当前用户定。**

1. **卡面恒定深色，不吃主题。** 视觉在任何人的时间线里必须长一个样；且 light 模式截出的白卡在推特上极难看。实现上**不写死 hex**（ADR-0061 探针会拦，且写死等于放弃可维护性）：在 uikit 全局层新增一组**不随主题翻转**的 `--share-card-*` token（含固定版涨绿 / 跌红），卡面只吃这组 token。「恒定」是 token 的性质，不是绕过 token 的借口。

2. **卡面恒定英文，不吃 locale。** 卡面串**不进 lingui catalog**，直接以英文字面量落在卡组件里。这是 ADR-0095「谁渲染这段文案，文案就归谁的壳」之外的一个**刻意例外面**——判据不是「谁渲染」而是「谁阅读」，而卡面的读者不是本站用户。围绕卡的弹窗控件（按钮、输入框、提示文字）是普通应用 UI，**照常走 i18n**。这条边界必须画在「卡内 / 卡外」，不能糊。

3. **卡面数字是打开弹窗那一刻的冻结快照。** 弹窗开着期间 mark price 继续推送，卡面不跟随。理由有二：用户在弹窗里改文案、选完再存图，若 ROE 一直跳，他存下来的图不是他看过的图；且「分享某一刻的战绩」本身就是快照语义。快照 = 与 `pnlCellDisplay` 同构的纯展示选择器（`contexts/perps/src/application/position/`），ROE 一律取 `PositionMarginView.returnOnEquity`，**不新建 entity、不新建 calculator**。

4. **卡面字段窄口径，且这是隐私决策不是排版决策。** 印：币标 / 币名 / `LONG 20X` 徽章 / 大号 ROE% / 入场价 / 标记价 / 品牌位。**不印 size、不印 $PnL、不印名义价值、不印保证金、不印账户权益。** HL 的字段表本身就是这么选的——ROE% 是无量纲的，晒得出战绩晒不出身家。将来任何「顺手加个 size 更直观」的提议都要按这条驳回。

5. **对「完全复刻」的两处刻意偏离，记录在此以免被后人当 bug 修：**
   - **删掉 referral 整块**，卡底只留品牌位。referral 是独立产品（发码 + 归因 + 结算 + 与 builder fee 分账），塞进分享票是范围爆炸。将来真做出 referral，把品牌位换成带码链接即可，卡面结构不用动。
   - **不做 overlay 贴纸格**。HL 给了 10 个 NFT 头像可叠到卡面；我们无对应素材库。**做一个空的贴纸格比不做更糟**——它会长期占着版面并暗示一个不存在的能力。

6. **出图在客户端，不建服务端 OG 端点。** 用 `html-to-image`（`apps/web` 早有此依赖、此前零引用）对真实 DOM 截图。放弃服务端渲染 PNG 的方案，代价明确：**推特抓不到卡片预览，用户点「Share on X」只带走文案 + 链接，图片需自己存了手动附加**（HL 同限制，X 的 web intent 本就挂不了本地图）。收益是不必为一个可被任意构造参数的公开画图端点做鉴权、缓存与防刷，也不必让 `apps/server` 去取 mark price。真要预览卡，单开票另议。
   - 两个实现约束一并钉死：① 币标来自 `assets.sigla.pro`，实测返 `access-control-allow-origin: *`，故可被内联，不会截出白块——**这条 CORS 头是本方案的隐含依赖，改 CDN 配置时会连带打断分享出图**；② `apps/web` 有 33 个 TTF（Sigla Sans 三个 face 各 ~310KB），`html-to-image` 默认会扫全站 `@font-face` 全量内联，必须 `skipFonts: true` + 自备只含卡面那**一个** face 的 `fontEmbedCSS`，并走动态 `import()` 只在开弹窗时下载。

## 后果

- **正向**：分享卡与应用 UI 之间有了一条可援引的判据线，「卡面要不要跟着 X 变」这类问题不必每次重新吵；隐私口径（不印资金体量）有了明文出处；`html-to-image` 这个僵尸依赖被激活而非再添新依赖。
- **代价一**：卡面是全站唯一不吃主题、不吃 locale 的渲染面，**两道机器闸（i18n 可见文案、主题 token）在这里会失去约束力**，只能靠本 ADR + code review 守。相应地，「恒定深色」只能用 e2e 截图验，unit / integration 层证不了。
- **代价二**：`html-to-image` 在 jsdom 跑不起来，**导出链路只有 e2e 覆盖**。快照选择器与 X intent URL 构造是纯函数、有 unit 兜底；中间那段「DOM → PNG」没有低层网。
- **代价三**：中文用户看到自己的分享卡是英文。这是排版风险（17 语言 × 固定宽度大号数字）与受众错配两头权衡后的取舍，**不是遗漏**。
- **不变**：隐私模式（`hidePnl`）打开时分享入口继续隐藏——持仓表现有行为，本决策不动它。

## Addendum（2026-10-12）

「背景」第 1 点「我们没有 referral 系统、全仓零 referral 代码」记录时为真，**自 [ADR-0172](./0172-referrals-context-and-read-model.md) 起不再为真**——`contexts/referrals` 已落地（SIGLA-1364），读模型与 `/referrals` 只读页已发布。本条历史记录不改写，仅在此注明：该背景陈述是 2026-08-16 时点的现状描述，不是对 referral 的否决。

「决策」第 5 点「删掉 referral 整块，卡底只留品牌位……将来真做出 referral，把品牌位换成带码链接即可，卡面结构不用动」仍然是当前裁决——换链接是 `/join/<code>` 深链票（SIGLA-1389）范围内的事，本 Addendum 不提前执行它。
