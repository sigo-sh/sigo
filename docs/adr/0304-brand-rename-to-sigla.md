---
status: accepted
date: 2026-11-15
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0304. 品牌改名：产品名定为 Sigla（不考虑历史负担、不写迁移）

Date: 2026-11-15

## Status

Accepted（2026-11-14 大佬拍板改名；执行拆在父 PRD SIGLA-2415 的子票里，本 ADR 只落决策与追溯）。

## Context

产品定位已经从「Hyperliquid 第三方交易前端」转成 **Personal Trading Agent**：跑在 Hyperliquid 上的个人 AI 交易 Agent，钥匙始终在用户手里；聊天是主入口、交易终端是底座（[ADR-0232](./0232-product-positioning-personal-trading-agent-chat-first.md)）。旧品牌名与这个定位对不上：

- **意象**：旧名是航海术语（泊位），要额外解释才能连到 Agent / 自托管；定位里最该被一眼读到的「签名与钥匙在你手里」它完全没表达。
- **联想**：英文常用习语意为「保持距离、远远躲开」，对交易产品是负面暗示。
- **传播**：词尾 `th` 对亚洲用户不友好，口口相传有损耗。
- **占位**：普通名词，搜索结果被船坞 / 卧铺淹没，SERP 上占不住品牌词。

现状（2026-11-15 实测）：13,671 个跟踪文件里 8,854 个含旧名，共约 5.4 万处；311 个路径名含旧名。产品未公开上架、无真实用户，改名窗口就是现在——bundle id 等平台身份一旦上架不可改。

## Decision

### 1. 产品名定为 **Sigla**

造词，取自 sigil / sigillum（印章、签名），直接对应「签名与钥匙始终在你手里」。

规范形态：标题式单词 **`Sigla`**（首字母大写、不带 `Exchange` / `DEX` / `Wallet` 后缀）；全大写场景用 `SIGLA`。品牌资产、SEO 文案、登录弹窗 logo、字体族、应用显示名、系统通知一律以这个形态为准。

### 2. 主域名 `sigla.pro`

- Web：`sigla.pro` / `testnet.sigla.pro`；API：`api.sigla.pro` / `api.testnet.sigla.pro`；其余子域同构平移。
- 旧域名全站 301 到 `sigla.pro` 对应路径，至少保留一年（已发出的链接、书签不失效）。
- npm 包 scope 改为 `@sigla/*`；深链 scheme 改为 `sigla` / `sigla-testnet`；Linear 票号前缀改为 `SIGLA-<n>`（旧票号链接由 Linear 自动跳转）。

### 3. 不考虑历史负担，不写任何迁移

没有真实用户，没有已发布包，App 未上架。因此：

- 本地持久化数据（偏好、收藏、主题、mobile key vault、桌面 safeStorage 钥匙串、userData 目录）直接改名，**不写迁移**。
- 不保留新旧双读、不做兼容层、不写 codemod 之外的过渡逻辑。
- git 历史不重写（提交信息、作者、tag 里的旧名保留原样，读历史时按本 ADR 追溯）。

### 4. 旧名追溯只留一句，全仓其余零出现

基线清零后，全仓唯一允许出现旧名的位置，是本句：

`2026-11-14 前产品名为 Berth`

这句只允许出现在本文件（`docs/adr/0304-brand-rename-to-sigla.md`）一次。看到 git 历史里的旧名时，按本句 + 本 ADR 查到来龙去脉。

### 5. 残留探针：只减不增（ratchet），机器守门

> 本节前三段是 SIGLA-2416 落地时的棘轮设计，已被本节末「修订（2026-11-16）」取代：基线与 `brand:guard:update` 均已删除，现为严格模式。

`pnpm brand:guard` 扫**全部 git 跟踪文件的内容与路径**，大小写不敏感匹配旧名；白名单只有 §4 那一句。落地当天先记录现状基线（`tooling/brand-residual.baseline.json`，按文件记出现次数 + 含旧名的路径清单），此后：

- 任一处新增（新文件、某文件次数变多、新路径名）→ 红；
- 减少 → 绿；跑 `pnpm brand:guard:update` 收紧基线（基线只准变短，`--update` 自身拒绝放宽）；
- 提交后的基线相对 `origin/develop` 变长也红（防止手改 JSON 洗白）。

闸挂在 arch 审计清单（`scripts/arch-audit.mjs`，pre-push 与 CI 的唯一共享清单），由 pre-push 强制执行；fixtures 用红绿环证明「新增一处必红 / 删除一处变绿且基线收紧 / 白名单句必绿」，见 `pnpm brand:guard:fixtures`。（仓库 2026-10-29 起没有质检 CI workflow，只剩 desktop smoke；本闸随 arch:audit 一起恢复 CI 覆盖，不另开 workflow。）

**修订（2026-11-16，SIGLA-2420 codemod 落地）**：基线清零，棘轮改为**严格模式**——删除 `tooling/brand-residual.baseline.json` 与 `--update`，任一处旧名即红。例外全部显式登记、各自指向收口的票，收口时删条目即自动收紧：

- `design/` 整目录（canvas 只读镜像，随 SIGLA-2419 在 canvas 上更名后 design-pull 拉回）；
- `scripts/brand-rename.mjs` 的 `LEGACY_EXEMPTIONS` 保留区，codemod 与探针共用一份：设计系统镜像路径 `ds/<旧名>/` 与 canvas 板里的 DS 全局命名空间（SIGLA-2419），GitHub 仓库路径（SIGLA-2424）。

设计稿镜像的版本闸（`scripts/design-mirror.mjs`）在 SIGLA-2419 之前按改名映射比对镜像与本地构建，镜像只差品牌名不算过期。codemod 本身见 `pnpm brand:rename`（可重复运行，未合并旧分支 rebase 前先跑一遍，用法写在脚本头注释）。

### 6. 执行顺序（父 PRD SIGLA-2415）

1. 本 ADR + 品牌条目 + 残留探针（本票，地基）。
2. 代码层原子改名（codemod：内容 + 路径 + 生成物重跑）。
3. testnet 基础设施切换与验证；4. mainnet 准备与切换；5. mobile / 桌面身份；6. 外部平台控制台清单；7. 设计系统与 canvas。

改名脚本提交在仓库里（`tooling/`），未合并的旧分支 rebase 前跑一遍消化冲突。

## Rejected Alternatives

- **保留旧名，只换 slogan**：定位已换（ADR-0232），旧名的意象 / 习语 / 传播三个问题都在名字本身，换文案解决不了；且越晚改名，bundle id、商店记录、外部账号的沉没成本越高。
- **Positor**：候选之一，大佬否决（语感 / 联想不符合定位）。
- **Kairo**：候选之一，大佬否决。
- **`sigla.co`**：Premium 域名，$2,500/年，为品牌占位付这个价不值——`sigla.pro` 已购（Cloudflare Registrar），`.pro` 与交易 / 专业工具语义也贴合。
- **保留旧域名继续服务、只换产品名**：品牌词与域名分裂，SEO 与口口相传双输；301 的成本远低于长期分裂。
- **买一批防御性域名（`.chat` / `asksigla.com` 等）**：暂不决策，不阻塞改名，另行评估。
- **写新旧双读的兼容层**：无真实用户，兼容层只会让「两套名字」长期共存，正是本 ADR 要消灭的状态。

## Consequences

- 一次性改动面很大：8,800 余个文件、约 5.4 万处、311 个路径（含 Linear 票号、包 scope、环境变量、存储 key、域名、平台身份）。换来的是此后全仓只有一个名字。
- 已发出的旧域名链接靠 301 兜底；本地数据不迁移，测试者需要重新导入 / 恢复（testnet 无真钱，接受）。
- 平台身份（bundle id `pro.sigla.mobile` / `pro.sigla.mobile.testnet`、桌面 appId / productName、签名与公证、推送证书、associated domains、第三方 OAuth 回调）要按新名重新配置并各自真机 QA；签名活路径按仓库现状约束先在 testnet 跑通。
- 残留探针落地后，**新代码一律写 Sigla 形态**；本票之前已经写进仓库的旧名由基线冻结，随 codemod 逐批收紧，最终基线只剩 §4 一句。
- 商标申请、社交账号抢注、新 logo / 视觉识别不在本决策范围（out of scope，另行决定）。
