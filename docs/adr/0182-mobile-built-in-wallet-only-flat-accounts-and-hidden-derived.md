---
status: accepted
date: 2026-10-20
supersedes: []
amends:
  - 0173-mobile-saved-accounts-and-switching
  - 0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing
  - 0181-mobile-wallet-account-two-tier-model-aligned-with-metamask
superseded_by: []
amended_by: []
codified_in: []
---

# 0182. mobile 只支持内置钱包：砍掉社交 / 外部 / 关联桌面，账户平铺 + 派生账户只隐藏

Date: 2026-10-20

## Status

Accepted（grilling 会话定稿；spec [SIGLA-1540](https://linear.app/forsigner/issue/SIGLA-1540)，实现票待拆）。

交互判官 = 设计稿 `docs/design-system/Sigla/src/`（`accounts.jsx` / `wallet-flows.jsx` / `backup.jsx` / `screen-account-detail.jsx` / `screen-reset-wallet.jsx`）。设计稿与安全条文冲突处，安全条文胜出（沿用 [ADR-0181](0181-mobile-wallet-account-two-tier-model-aligned-with-metamask.md) 决策 5）。

Supersede（均为部分）：

- [ADR-0177](0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing.md) 决策 4 的来源 × 签名身份表、决策 6 的「`AccountSource` 六元」→ mobile 二元（决策 1，SIGLA-2077 修订）。
- [ADR-0181](0181-mobile-wallet-account-two-tier-model-aligned-with-metamask.md) 决策 1「只有助记词成钱包、默认 Wallet N、切换 sheet 按钱包分组 + Other accounts、组内一点即建」→ 决策 2 / 3；决策 2「已移出列表的派生地址按最小未占用索引回填」→ 决策 4；决策 7「社交与外部经其他方式进入」→ 决策 1。
- [ADR-0173](0173-mobile-saved-accounts-and-switching.md)：已保存账户的 schema v1 读兼容与 `sigla:last-identity` 迁移路径删除（决策 5）。

延续：ADR-0177 原生密钥金库与统一 agent 代签 · ADR-0178 原生确认面 · ADR-0181 决策 3（最后一个账户不可移除 + 重置钱包）/ 决策 5（让位安全条文三处）/ 决策 6（总数 50、每粒助记词 10）。

## 背景

新版设计稿把 mobile 收成纯自托管钱包：Add account 只有新建账户 / 新建或导入助记词 / 导入私钥 / 云恢复 / 观察，没有社交登录、外部钱包、关联桌面；切换页平铺；派生账户只能 Hide。核查（2026-10-20）：mobile 上没有任何功能只能靠这三种来源完成——通知走 SIWE + deviceProof，`apps/server` 唯一要 Privy token 的 `/api/builder/sign` 只给 prediction 用、mobile 不调用；web 不用 `AccountSource` / 已保存账户。mobile 尚无存量用户。

## 决策

### 1. mobile 账户来源收成三元：`localSeed` · `importedKey` · `watch`

彻底删除 `social`、`external`、`linkedDesktop`，不是只藏入口：

- 领域：`AccountSource` 联合、能力表、`masterAbsence`、`accountSwitcher` 的 embedded / external / linkedDesktop 分支、`masterSignerProvider` 的 social / external 适配器位、`EmbeddedSessionLibrary` / `ExternalWalletConnector` 两个 port。
- 壳：Privy provider 与 AppKit provider、Connect 组入口与屏、需重新登录、主钱包离线、master 确认门与 master 批次（只服务 Privy / 外部钱包）、`onDesktop` 提示。本地账户的 provider 树不得再挂在 Privy 之下（现状 `privyConfig === null` 会让内置钱包也不可用）。
- 依赖：`@privy-io/*`、`@reown/*`、`@walletconnect/react-native-compat`、`expo-apple-authentication`、`expo-web-browser`、`react-native-passkeys`、`@ethersproject/shims`、`fast-text-encoding` 及其 `app.json` 插件、metro 特例、准入登记。
- 保留（web 在用）：web 侧桌面关联授权 `authorizeLinkedDevice`、`AuthSession` 的 `privyUserId` / `loginIntent`。原生金库里给待关联 agent 的槽位随 mobile 关联流程一并删除。

**否决**：只改壳（注入 noop session library、隐藏入口）——留下整套不可达的签名路径、原生依赖与 Privy 耦合，攻击面与审计面都不收窄。

### 2. 「钱包」= 本机整套内置钱包；「助记词」= 一粒助记词及其派生账户

设计稿里「Reset wallet」指整台设备的内置钱包，组名是「Recovery phrase N」。术语随之对调：用户可见的组叫**助记词**（默认「Recovery phrase N」，N 只增不减），**钱包**指本机全部助记词 + 导入私钥 + 观察地址的总和（重置与云备份开关的对象）。wallet context 的「本地钱包」实体名不变。

### 3. 账户切换页平铺，入口统一为 Add account

切换页 = 平铺列表 + 搜索，行上标来源类型，无组头、无 Manage。分组只出现在 Backup & recovery。「新建账户」页名字预填「Account N」可改、有多粒助记词时选归属。助记词管理（改名 / 显示 / 手抄 / 取消隐藏 / 删除）收进 Backup & recovery → 助记词详情；`WalletManageSheet` 与单钱包云备份详情页删除。备份风险改由首页 `BackupHomeNotice` 与 Backup & recovery 内的风险标注提示。

### 4. 派生账户只能隐藏

隐藏 = 已保存账户上的展示状态：不进切换页，key / 备份 / 资金不动，在助记词详情取消隐藏；至少留一个可见账户；隐藏活跃账户落到最近使用的另一个可见账户。新建账户永远派生下一个新索引，不回填已隐藏索引（回填会让「新建」悄悄复活一个用户藏起来的地址）。资产汇总只算可见账户；重置清单与云备份照常包含。隐藏状态进云备份（ADR-0183）。

### 5. 不做迁移、不留兼容层

无存量用户：删掉三种来源的解码分支即可，残留的 agent key 由重置钱包或卸载重装（InstallGuard）清除；已保存账户 v1 schema 与 `sigla:last-identity` 读兼容一并删除。

## Consequences

- 词汇表 `contexts/account/CONTEXT.md` 的社交账户、关联桌面账户、主钱包离线、master 动作确认门、master 批次、账户来源六元表，随各自的删除 PR 同步改写。
- 重置钱包清单的「可重新添加」项只剩观察账户。
- 设计稿缺的安全门（新建后的备份选择、无复制、删除前抽查、收款硬门）照 ADR-0181 决策 5 保留，需反馈设计改稿。
- 账户级通知开关不在本 ADR，另开票。

## 修订（2026-11-07，SIGLA-2077 · 设置重构 v2）

**决策 1 改为二元：mobile 账户来源只有 `localSeed` · `importedKey`，观察账户（`watch`）整条删除。**

- 理由：设置重构 v2 把账户页收成「账户 = 本机持有 key 的钱包」，Access 统一 key 列表按归属分派撤销；观察账户没有 key、没有 master、没有 agent，要给它单开只读说明窗、只读读身份、只读分支、备份条目与一堆 `readOnly` 判断，却不被任何交易 / Bot / 通知能力使用。新稿 `mobile-wallet-add` 已无入口。
- 删除范围：`AccountSource` 的 `watch` 分支与 `readOnly` 谓词、交易写意图门的 `ReadOnly` kind、`accountSwitcher.addWatch`、观察地址输入校验、Watch address 路由与屏、只读说明窗 / 只读提示条、Bot / Profile / Pairing / Receive 的观察账户分支、重置清单的「可重新添加」项、云备份元数据里的观察地址（账户层不再封装，恢复时旧备份里的观察条目直接忽略）。
- 迁移：按决策 5，**不迁移**——本机已存的 `watch` 记录在读取已保存账户时直接丢弃，不报错。
- 决策 2 里「钱包」的定义去掉观察地址；Consequences 中「重置清单的『可重新添加』项只剩观察账户」一并作废（该项消失）。
- 同批的 Add account 收口（Create account 默认派生进现有助记词、Import 合一条、Restore from iCloud 仅在有本机缺的已备份钱包时出现）属 [SIGLA-2077](https://linear.app/forsigner/issue/SIGLA-2077) 的页面改动，不改本 ADR 其余决策。
- 遗留：wallet context 与原生密钥金库（Rust / Swift / Kotlin）的云备份仍保留 `watch` 条目通道（接口与明文头种类），账户层只是不再产生、不再消费；删除需重编原生并过备份向量测试，另票处理。

