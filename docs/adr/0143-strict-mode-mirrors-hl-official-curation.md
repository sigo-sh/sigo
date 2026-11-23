---
status: accepted
date: 2026-09-24
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0143: Strict 模式对齐 HL 官方——全局策展开关，覆盖 spot + perp + 搜索

状态：Accepted（2026-09-24，spec [SIGLA-857](https://linear.app/forsigner/issue/SIGLA-857)，本 ADR 落于 [SIGLA-858](https://linear.app/forsigner/issue/SIGLA-858)）。

部分取代 [ADR-0142](./0142-market-selector-package-and-asset-class-facets.md)：

- §3 第 4 步「值为 `crypto` → Crypto」**在 tab 归属上**被取代——HIP-3 的 crypto 类资产不再进 Crypto tab。资产类别推导本身（`derivePerpAssetClass`）不变。
- §4 末条中「删除……按 mainnet / testnet 区别对待 HIP-3 的 strict 逻辑」这一半被取代——Strict 重新按网络区别对待 HIP-3，判据改为官方真实判据（见决策 2）。同一条里删除手抄 DEX 名单的部分继续有效。

ADR-0142 的其余条文不变，包括「可发现 Perp Dex」规则。配套规格：[`docs/specs/2026-09-24-market-selector-asset-class-ia-spec.md`](../specs/2026-09-24-market-selector-asset-class-ia-spec.md) §1、§4、§7、§8。

## 背景

ADR-0142 落地后，选择器的「Strict / All」开关只在 Spot tab 露出，也只过滤 spot。All tab 里的 HIP-3 builder 市场、Crypto tab 里的 HIP-3 crypto 资产，都没法用 Strict 收起；全局搜索也不看开关。

ADR-0142 删掉 HIP-3 strict 逻辑，依据的是一个过期理解：「官方在 testnet 排除 HIP-3、mainnet 保留」。2026-09-24 对官方两网前端 bundle 反编译并实测（SIGLA-857 Further Notes，ego-browser 带登录态），确认官方行为如下：

1. **一个全局开关。** 单一 localStorage 值，跨 tab 共享，默认 Strict。开关在官方的 All / Perps / Spot / HIP-3 tab 露出。
2. **perp 判据。** 官方 bundle 里的原式是 `isHip3 && chain === "Mainnet" && !meta.universe[i].isDelisted`，另有一个两网皆空的 allowlist。含义：
   - 主 DEX 永续恒可见；
   - HIP-3 仅在 mainnet 且未下架时可见；
   - testnet 上 Strict 隐藏全部 HIP-3。这是官方代码里硬编码的网络差异，不是两网数据不同。
3. **mainnet 计数对得上。** Strict 隐藏 44 个 HIP-3，与 API 里 `isDelisted: true` 按 dex 的计数（mkts 20 / xyz 15 / para 7 / io 2）逐一吻合。
4. **spot 判据。** base token 是否在官方前端硬编码白名单内（**Strict Market**，SIGLA-422 起的现有语义）。
5. **作用范围。** 搜索遵守 Strict；Favorites 不受 Strict 约束；官方 Crypto tab 没有 HIP-3；官方 Tradfi tab（官方原拼写）全是 HIP-3，也不受 Strict 约束。

HL 官方文档没有描述 Strict，它是官方前端的产品行为，不是协议规则，所以判官是官方前端 bundle，不是 gitbook。判据用到的协议字段都有文档：`isDelisted` 来自 perp meta 的 `universe`（[doc](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-perpetuals-metadata-universe-and-margin-tables)）；HIP-3 dex 的定义见 [HIP-3](https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-3-builder-deployed-perpetuals)。

## 决策

### 1. Strict 是全局的「策展模式」，不是 Spot 的过滤器

- 一个布尔、一个持久化值，默认开。
- 在 **All** 与 **Spot** 两个 tab 露出开关（Sigla 6-tab IA 下与官方 All / Perps / Spot / HIP-3 对应的位置）。Crypto / TradFi / Outcome / Favorites 不露开关，也不受它约束。
- 开时隐藏非策展市场：All tab 隐藏不是 **Strict Market** 的 spot 和不是 **Strict 可见永续市场** 的 perp；Spot tab 只隐藏前者。
- 全局搜索遵守 Strict：范围 = Perps + Spot + Outcome 经 Strict 过滤（口径同 All tab，Outcome 不受影响）。Strict 下搜不到就是空结果，不加提示文案，与官方一致。

### 2. perp 一半由 perps domain 谓词「Strict 可见永续市场」判定

- 输入 `PerpMarket` + network：主 DEX 恒 true；HIP-3 ⇔ network 为 mainnet 且 `!isDelisted`。
- 谓词经 `@sigla/perps` 的 `.` 门发布。壳与选择器包都不得自行拼这条规则。
- 谓词里保留 `!isDelisted`，完整镜像官方原式，不依赖 repository 层已丢弃下架 HIP-3 这一上游巧合。
- 官方那个两网皆空的 allowlist 不镜像：它当前是空集，镜像只会多一份需要对账却永远为空的名单。哪天官方往里填了值，再按新 ADR 处理。
- spot 一半沿用 `SpotMarket.isStrict`（**Strict Market**），语义不变。

### 3. 选择器包仍不认识市场事实

ADR-0142 §2 的依赖方向不变：`@sigla/market-selector` 不 import 任何 context。

- perp facet 新增两个布尔：「是否 HIP-3」和「Strict 下是否可见」。两壳适配器用决策 2 的谓词填写，network 取当前网络。
- 包内只读这两个布尔，不认识 dex、network、delisted 的含义。
- tab 归属：
  - `all`：perp 在 Strict 开时须 Strict 可见；spot 在 Strict 开时须 `isStrict`；
  - `crypto`：非 HIP-3 且 assetClass 为 `crypto`（子类计数同口径）；
  - `tradfi` / `outcome` / `favorites`：不看 Strict；
  - `spot`：不变。
- 「是否显示 Strict 开关」谓词去掉 spot 前缀，`all` 与 `spot` 返回 true。

### 4. Crypto tab 只含主 DEX 永续

HIP-3 的 crypto 类资产（如 `para:BTCD`）退出 Crypto tab，只进 All 和搜索，与官方 Crypto 同口径。它们在 perps domain 的资产类别仍是 `crypto`。「资产类别是什么」与「进哪个 tab」是两根轴，本条只改后者。

### 5. 偏好字段原地改名，不写迁移

- `spotStrict` 原地改名为 `strict`。key 仍为 `sigla.market-selector.v1`，`version` 不变。
- 旧存量读不到 `strict` 时，走 schema 既有的「个别字段非法 → 回默认」路径，回到默认的 Strict 开。
- 对外 setter 与选择器 API 同步去掉 spot 前缀；两壳开关的 testid / testID 同步去掉 spot 前缀。

## 有意保留的偏离

以下两条与官方不一致，是有意保留的：

1. **「可发现 Perp Dex」规则不变**（ADR-0142 §4）。crypto 资产仍计入可发现门槛。这条规则的职责是让 asset ctx 只对有界的 dex 集合拉取，守 REST 聚合权重 1200/min 的预算（[doc](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits)，SIGLA-364）。Strict 对齐的是「显示什么」，不能拿「拉什么」去换。代价：
   - mainnet 上与官方零差异，4 个有 live 资产的 dex 全部可发现；
   - testnet 上挡掉 202 个未分类的测试 dex，只在 All 模式下与官方不同（官方 All 模式会列出它们）。
2. **下架 HIP-3 不发布。** repository 层继续丢弃下架的 HIP-3 市场。官方在 All 模式下会显示它们；Sigla 在 All 模式下看不到。放出来需要先给下架市场补齐交易页 / 下单面板的状态处理，而这块主 DEX 下架市场也同样缺（SIGLA-857 Out of Scope，另开票）。

## 被否决的方案

- **按 tab 分别记 Strict。** 官方是单一值跨 tab 共享。分别记会出现「Spot 切了 All，回 All tab 又是 Strict」的错位。
- **把 HIP-3 全部当非策展**（Strict 下 mainnet 也隐藏全部 HIP-3）。与官方 mainnet 行为相反，会把 xyz 股票、para 指数这类正常交易的市场藏掉。
- **给 testnet 另造放宽规则**（如 testnet 只藏下架 HIP-3）。官方 testnet 的判据硬编码为隐藏全部 HIP-3。自造放宽等于在 testnet 上与官方分叉，而 testnet 正是拿来对拍官方的环境。
- **Strict 约束 TradFi。** TradFi 全由 HIP-3 提供，testnet Strict 下会变成空 tab。官方 Tradfi 也不受 Strict 约束。
- **写 `spotStrict` → `strict` 迁移。** 唯一代价是切过 All 的老用户回到 Strict 一次，损失很小。迁移代码要留一个版本周期再删，维护成本高于收益（SIGLA-857 用户故事 18）。

## 后果

- web 交易对选择器、mobile picker sheet、mobile Markets 屏、mobile 首页行情预览四个消费点同时生效。共享包改签名后，两壳必须同一 PR 落地。
- perps 的 `.` 门新增一个 domain 谓词。`contexts/perps/CONTEXT.md` 新增术语 **Strict 可见永续市场**；`packages/market-selector/CONTEXT.md` 新增 **Strict 模式**，并改写「Selector Facets」「一级 tab / 子类」「全局搜索态」「偏好」；`contexts/spot/CONTEXT.md` 的 **Strict Market** 与之互链。
- spot 白名单要按官方当前 bundle 刷新（文件头引用的 `series-7xZtsa7N` 已过期），并提供可重复运行的提取对账脚本（SIGLA-859）。这个脚本不进 CI。
- 官方判据漂移（例如 allowlist 被填上值、网络差异被取消）时，需要重新反编译 bundle 并修订本 ADR，而不是在实现里打补丁。
