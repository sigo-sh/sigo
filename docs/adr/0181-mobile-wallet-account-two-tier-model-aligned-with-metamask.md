---
status: accepted
date: 2026-10-19
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0182-mobile-built-in-wallet-only-flat-accounts-and-hidden-derived
  - 0212-mobile-cloud-backup-password-min-length-9
  - 0213-mobile-private-key-export-copy-to-clipboard
codified_in: []
---

# 0181. mobile 钱包 / 账户两层模型：对齐 MetaMask 与设计稿

Date: 2026-10-19

## Status

Accepted（grilling 会话定稿，实现票待拆）。

**部分 superseded by [ADR-0182](0182-mobile-built-in-wallet-only-flat-accounts-and-hidden-derived.md)**（决策 1、2、7）与 **[ADR-0183](0183-mobile-cloud-backup-app-level-asymmetric-sealing.md)**（决策 4 的格式、迁移、多选恢复、钱包名进明文头），2026-10-20。决策 3、5、6 不变。决策 4 的密码长度下限 superseded by [ADR-0212](0212-mobile-cloud-backup-password-min-length-9.md)（12 → 9，zxcvbn ≥ 3 不变），2026-10-30。决策 5「无剪贴板复制」对单账户私钥导出 superseded by [ADR-0213](0213-mobile-private-key-export-copy-to-clipboard.md)（助记词仍不可复制），2026-10-30。

交互判官 = 设计稿 `docs/design-system/Sigla/src/`（`wallet-accounts.jsx` / `wallet-flows.jsx` / `wallet-backup.jsx` / `screen-account-detail.jsx` / `screen-reset-wallet.jsx`），概念判官 = MetaMask（「wallet = 由同一密钥来源管辖的一组账户」，[support.metamask.io](https://support.metamask.io/configure/accounts/multichain-accounts/)）。设计稿与既有安全条文冲突处，**安全条文胜出**（决策 5）。

Supersede（均为部分）：

- [ADR-0173](0173-mobile-saved-accounts-and-switching.md) 决策 1「上限 10 条」→ 决策 6；「列表空 = 未登录、删除活跃账户即登出」→ 决策 3。
- SIGLA-1522「未登录登录 sheet 以社交登录为主」→ 决策 7。
- SIGLA-1486 云备份「每钱包各设密码」→ 决策 4。

延续：ADR-0177（原生密钥金库、六元账户来源）· ADR-0178（原生确认面）· ADR-0045（角色纯度）· 单账户上下文不变量（只换活跃指针，不多账户同时在线）。

## 背景

现状把「钱包」一词只留给 wallet context 的本地钱包，账户切换 sheet 平铺全部已保存账户，「Create a new wallet」与「派生下一个账户」分处两个入口（后者藏在账户详情深处）。用户想「再要一个地址」时多半点到新建，结果手里多出若干粒要各自备份的助记词。MetaMask 与设计稿都用「钱包 → 账户」两层把这件事说清楚。

## 决策

### 1. 只有助记词成「钱包」

用户可见的**钱包** = 一粒助记词及其派生账户，有名字（默认「Wallet N」，N 只增不减），组内「添加账户」= 派生下一个索引、一点即建、自动命名「Account N」、立即切过去。导入私钥 / 社交 / 外部 / 关联桌面 / 观察**不成组**，同列「Other accounts」并标来源类型。web 不建模钱包。

**否决**：每种来源各成一个钱包（我们最初的提案）——设计稿明确只给助记词成组；导入私钥合进一个「Imported」组——备份与删除按私钥计，合组后组头状态说不清。

### 2. 派生账户只随钱包整组删除

设计稿与 MetaMask mobile 一致：派生账户不可单独移除，「Remove wallet」删助记词连同全部派生账户。存量里已被移出列表的派生地址，「添加账户」按最小未占用索引回填。

### 3. 最后一个账户不可移除；新增「重置钱包」

移除会让列表变空时拒绝（「先添加另一个账户」）。回到首次使用的唯一出口是**重置钱包**：逐项列出本机钱包 / 账户的可找回性、未备份项就地备份或导出 → 勾选知情 → 一次 user presence → 清本机全部钱包、账户与设置，**不删云备份**。mobile「登出」不再存在。

### 4. 云备份共用一个备份密码

设计稿的「第二个钱包只需输入同一密码 / 改密码全部重封 / 忘记即重置 / 一个密码恢复全部」。信封格式不变（每钱包独立文件、独立信封），只是同一密码；校验 = 试开一个已有备份，密码不落盘。策略**不随设计稿降到 6 位**，维持 ≥ 12 字符 + zxcvbn ≥ 3（Argon2id 挡不住弱密码离线爆破）。迁移：首次设定共用密码时本机全部已云备份钱包重新封装；云端独有、共用密码打不开的旧文件在恢复清单上标「使用不同的密码」并可单独输入。恢复改多选、默认全选。

钱包名进**明文头**（恢复清单要在输密码前列出，设计稿如此），代价是能读 iCloud 的人看得到钱包名——地址本就在明文头，名字是自起标签，接受。备份元数据升 v2；名字长度统一 24（设计稿），存量超长名不截断。

**否决**：每钱包各设密码（现状）——恢复要逐个输、首次使用「恢复 N 个钱包」无从实现。

### 5. 设计稿让位于安全条文的三处

- **新建不以勾选代替备份**：设计稿「看词 + 勾选即完成」。保留原生安全 view、手抄后抽查 3 位、未备份不展示收款地址；完成后进「手抄校验 / iCloud」二选一，可跳过但收款受阻、组头挂「Not backed up」（按 `isBackedUp`，不只看 iCloud）。
- **无剪贴板复制**：设计稿在新建 / 导出放「Copy（60 s 后清除）」。剪贴板对其他 App、第三方键盘、Universal Clipboard 可读，不加。
- **删除前抽查不豁免**：设计稿删除钱包 / 导入私钥只有确认 sheet。保留 SIGLA-1485「10 分钟内刚过手抄抽查 + 一次 user presence」——云备份可能已删或密码已忘，过去时的备份状态不是删除依据。

### 6. 上限：总数 50、每钱包 10

ADR-0173 的 10 条总上限无成本依据，分组后极易撞线。总数放到 50（配搜索框），每粒助记词派生上限 10 不变。

### 7. 首次使用以本地钱包为主

本机无账户时弹「Set up your wallet」：新建 / 导入助记词 / 云恢复（发现云备份则「恢复 N 个钱包」排第一）；社交与外部钱包经次级「其他方式」进添加钱包。

## 不做

- 列表显示各账户余额（设计稿不显示；也免于在单账户上下文里开跨账户读）。
- 导入助记词后扫链发现账户（MetaMask 也只在 backup-and-sync 时按 ETH 余额恢复）；云恢复已按元数据索引全量恢复。
- 账户级通知开关（设计稿有，归通知功能另开票）。
- web 多钱包 / 多账户。
