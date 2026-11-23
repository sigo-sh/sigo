# Asset Branding

资产品牌视觉元数据的 React-free 横向模块（`@sigla/asset-branding`）。它把 Hyperliquid 协议身份映射到经过人工确认的品牌图，但不成为市场、资产或金融状态的权威源。

## 两壳渲染层已分叉（ADR-0123 决策 6）

本包只出 React-free 的身份与 manifest；**图怎么渲染归各壳自己**，两壳自 SIGLA-652 起不再同构：

- **web**（`apps/web/src/platform/asset-branding/`）走 `<img>` + 自建淡入，`loadedAssetLogos.ts`（`Set<string>` 记「本会话已加载过」）是 web 唯一的实现，**不是漏删的孤儿**。
- **mobile** 走 `expo-image`，淡入改用内置 `transition`，故 mobile 侧同名副本已随 SIGLA-652 删除。

## Language

**Asset Logo（资产标识图）**:
基础资产的真实品牌标识，不是交易对整体的图标；perp 与 spot 只有在底层资产身份经确认一致时才可共用。它是可缺省信息，不能仅凭相同 symbol 推定为同一资产。
_Avoid_: 交易对 icon、按 symbol 猜 logo、把同名 HIP-3 / spot 资产静默合并

**Asset Logo Identity（资产标识身份）**:
用于查找 Asset Logo 的稳定协议身份：原生 perp 使用完整 `coin`，HIP-3 使用完整 `dex:coin`，spot 使用 base token 的 `tokenId`；网络是身份的一部分。
_Avoid_: ticker、展示名、spot pair 名、去掉 HIP-3 dex 的 coin

**Generated Asset Avatar（生成资产头像）**:
真实 Asset Logo 缺失、加载失败或资产身份不确定时使用的字母圆盘，不冒充官方品牌标识。
_Avoid_: 破图、随意套用同名币 logo、把生成头像称为真实 logo

**Approved Logo Manifest（已审核标识清单）**:
公开、可缓存的协议身份到内容哈希图片的映射。只有人工审核状态为 `approved` 的记录可以进入；客户端不能根据 symbol 自行补全。
_Avoid_: 直接发布候选库、消费采集表的 `hlMarket`、客户端猜测映射
