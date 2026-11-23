---
status: accepted
date: 2026-11-15
supersedes: []
amends:
  - 0242-bot-long-thread-cold-archive-compaction-and-recall
  - 0299-connector-content-retention-audit-and-restricted-data-models
superseded_by: []
amended_by:
  - 0370-routine-drops-skill-refs-keeps-auto-trade-open-catalog
codified_in: []
---

# 0307. Skill：所有者库里按需读的纯文字方法，版本不可变，信任按进入通道定，Routine 显式引用并钉版本

Date: 2026-11-15

## Status

Accepted（大佬授权按原则代拍：「结合产品形态和技术栈，借鉴开源与闭源竞品，不背历史包袱，不怕改动大，按最佳实践」；对外显示名与官方 skill 标题由大佬拍板）。决策过程见 Linear map SIGLA-2451「Skill（可复用技能包）wayfinder map」及其决策票 SIGLA-2452–2463、2465，每张票的 resolution comment 是本 ADR 各节的原始推演与否决理由全文。竞品事实基线在 `research/skills-competitors` 分支的 `docs/research/skills-competitors.md`，provider 运行时与 prompt cache 事实在 `research/skill-runtime-and-cache` 分支的 `docs/research/skill-runtime-and-cache.md`（两分支不合并）。

**补充** [ADR-0218](./0218-bot-write-action-pipeline.md) §5：Routine 自动写加第 5 条（§6.4）；§3 所有确认卡与回执展示「在场 skill」（§6.3）；`persistent_change` 的种类加 skill 写与 Routine 引用更新，拒绝码加 `skill_changed`、`skill_ref_unavailable`。

**修订** [ADR-0242](./0242-bot-long-thread-cold-archive-compaction-and-recall.md) §11：Routine 视图不放 skill 目录、引用的 skill 正文预载进输入消息（表加一行）；task 的来源可信判定扩为「task + 引用」，`propose_routine_update` 可改引用（§9）。§9 清理水位与 §3 压缩对 skill 正文的处理见 §4.3。

**修订** [ADR-0299](./0299-connector-content-retention-audit-and-restricted-data-models.md) §5：不可训练内容包括污染来源含 `dataUse: "no_training"` connector 的 skill 版本（§7.6）；§8 删除联动总表加 skill 行（§3.3）。

**补充** [ADR-0294](./0294-connector-tool-exposure-fixed-resident-budget-and-namespaced-search.md)：skill 目录是 system 段，不计入 tool 常驻集定额；`read_skill` 计入（§4）。

**修订** `contexts/bot/CONTEXT.md` 的「模板」词条：模板引用官方 skill，方法正文移出 Routine task（§10）。

## Context

Sigla 是聊天为主入口的个人交易 Agent（ADR-0232）。所有者反复让 bot 做同一类事（早报怎么写、风控怎么查、复盘怎么聚合），现在只能每次在聊天里重说一遍，或把方法塞进职能说明（常驻、每个 step 都付费）或 Routine task（只对那一条 Routine 有效）。业界已收敛出一个标准答案：**Agent Skills**（`SKILL.md` + frontmatter，46 个客户端采纳）——常驻上下文只放目录（name + description），正文按需读；skill 不授予权限；Claude、ChatGPT、Grok Bot、OpenClaw、Hermes、MausBot 都已上线，多数支持 agent 自写。

竞品事实中决定本 ADR 形状的几条（SIGLA-2452 / 2453）：

- 原生 skill 运行时只有 Anthropic / OpenAI 两家，都绑 provider 托管容器；Anthropic 的 skill 与 code execution 不适用 ZDR。Sigla 托管主路径（DeepSeek 直连、OpenRouter）没有任何原生运行时。
- 各家 prompt cache 都是前缀匹配；目录放 system、正文追加在尾部才不打碎前缀。
- skill 生态的头号风险是投毒，且以加密主题为主（ClawHavoc：索要私钥 / 助记词、联盟链接、超大填充绕扫描）；SkillJack 显示投毒轨迹经 agent 自写提炼后检测率从 98.5% 掉到 11.4%，删源记录后仍有 80% 攻击生效。**没有一家竞品按污染阻断自写，也没有一家让 Routine 钉住 skill 版本。**

Sigla 的约束：skill 要跨多 provider BYOK 与托管路由一致工作；资金安全已有一条完整的写管线（授予 → 策略闸 → 审批档位 → Routine 自动下单条件 → 污染闸，ADR-0218 / 0220 / 0290 / 0292），skill 不能在旁边另开一条。

## Decision

### 1. 领域模型

**Skill** = 所有者名下一份有名字的「做某类事的方法」：`name` + `description`（做什么 + 何时用）+ 正文 + 可选的文本参考资料。模型只在判断适用时按需读正文，常驻的只有目录。

- **只含文字**：不带可执行脚本、凭证、配置值。**永不授予能力**：不改 venue 可见性、连接授予、委托授权、审批档位、策略闸。读一份 skill 前后，bot 的 tool 集与权限完全相同。
- **归所有者**，一个所有者一份库（与画像、配额同层），删 bot 不带走 skill。**可见范围**是 skill 的属性：全部 bot（所有者新建的缺省）/ 指定 bot 集合；只决定进不进某个 bot 的目录，不管权限。不设 bot 级私有 skill 这第二层。
- **身份**是不可变 id；`name` 在库内唯一（不分大小写），可改名，引用方按 id 引用。
- **生命周期** = 启用 / 停用（一个开关）+ **锁定**（第二个独立开关，只挡 bot 写，§8）+ 硬删。停用保留全部内容与版本，不进任何目录；不设归档态，不自动停用长期未用的 skill（库状态 `lastLoadedAt` 支撑「30 天未用」筛选与批量停用）。
- **调用方式**（库状态）：模型与所有者（缺省）/ 仅所有者点名。后者不进目录、`read_skill` 的 `query` 搜不到，只能 `/` 点名或被 Routine 引用。
- 与相邻概念的分界：职能说明 = 这个 bot 是谁（常驻）；画像 = 所有者是谁（事实与偏好，永不升级为 skill，skill 正文也不写所有者事实）；Routine = 何时做；策略脚本 = 运行时不调模型的确定性规则（ADR-0224 不变）；tool / connector = 能做什么。
- 术语：领域词条 **Skill**；界面显示名按语言本地化（en Skills、zh-CN / zh-TW 技能、ja スキル、ko 스킬，全表见 SIGLA-2463 §0）。仓库里 `.claude/skills/` 等是**开发 skill**，不是领域实体。

### 2. 格式与导入导出

- **交换格式 = Agent Skills 规范的严格子集**：`<name>/SKILL.md` + 可选 `references/`。导出物必须能过 `skills-ref validate`。**库内存结构化字段**，不存原始文件；导出时规范化渲染。

| 字段 | 规则 | 进模型 |
|---|---|---|
| `name` | 1–64 位小写字母 / 数字 / 连字符，首尾非连字符、无 `--`；库内唯一，与官方 key（含已下线）共用命名空间 | 是（目录） |
| 显示标题 | 可选，≤ 60 字符；导出为 `metadata.sigla-title` | 否 |
| `description` | 必填，1–1024 字符 | 经目录描述（§5.3） |
| 正文 | Markdown，≤ 16,000 字符；超约 5,000 token 只提示不阻断 | 按需 |
| 参考资料 | `references/` 下一层，`.md` `.txt` `.csv` `.json`，≤ 8 个，单个 ≤ 50,000 字符；整个 skill ≤ 200,000 字符 | 按需（`path`） |
| 需要的连接 | `[{ connector, level: read \| write }]`，官方目录 connector 标识；导出为 `metadata.sigla-requires` | 否（门控，§6.1） |
| `license` / `compatibility` / `metadata` | 原样存储与导出；`sigla-` 前缀键除 `sigla-title`、`sigla-requires` 外导入即丢 | 否 |
| `allowed-tools` 与其他厂商扩展、未知顶层键 | 导入即丢，预览里逐项列「已忽略」；永不导出 | — |

- **库状态永不进文件、永不从文件读**：启停、可见范围、调用方式、锁定、来源、信任、版本号。导入文件写什么都抬不高自己的来源或信任。
- 文本卫生：UTF-8、拒 NUL、LF、NFC；frontmatter 安全 YAML（只认标量 / 列表 / 映射）且 ≤ 4 KB。
- **导入只开两个入口**：粘贴 SKILL.md 文本、上传 `.md` / `.zip` / `.skill`。**不做从 URL / GitHub 导入**（实质是社区安装，见 §12）。压缩包拒符号链接、绝对路径、`..`、加密条目；解压后 ≤ 1 MB、≤ 64 条目，压缩比异常即拒；白名单外文件不入库并在预览列「已丢弃」。
- 解析与校验是 `contexts/bot` domain 的纯函数，两壳用它做即时预览，所有者 DO 落库前用同一函数再验，服务端为准。硬拒：无 SKILL.md、description 空、超任一上限、非 UTF-8、frontmatter 解析失败。可修复：name 不合规或重名（建议名加 `-2`、改名，或覆盖同名并生成新版本；与官方 key 撞名只能改名）。
- **落库前必经预览**（正文、参考资料、已忽略字段、已丢弃文件、扫描结果、容量占用）。**导入一律停用**，来源记「导入」，记原文件名（粘贴记「粘贴」）与包的 SHA-256。
- **导出**：单个（有参考资料出 zip，否则单个 SKILL.md）与全部导出（一个 zip，每 skill 一个文件夹）；只出当前版本、只出所有者 skill；官方引用条目不导出（复制为我的之后可导出）；不导出版本历史与审计。

### 3. 存储拓扑与库级配额

#### 3.1 全部住所有者 DO SQLite

skill 库整个在 `BotOwner` 的 SQLite 里，**不用 R2、不用 D1**：库表 / 版本 / 信任 / 级联撤销要在一个事务里原子完成（单 skill ≤ 200,000 字符，远低于 DO 单行 8 MB），删号一次 `deleteAll` 即干净；权威在 bot 侧（同线程、画像），运营台不能读 skill 内容（同 ADR-0299 §7）。

**线程副本不在这个事务里**（2026-11-17 修订，见文末 Addendum）：Think 消息只能异步改写，硬删 / 撤销在库表事务里只留下 `skill_thread_refs` 待清索引（skill 行没了即成待清）；线程里的副本由 Worker 当场按待清队列换占位，被驱逐打断的由生命周期节拍补清（复用 ADR-0299「断开即清」路径）。清理水位的占位（§4.3）里残留 skill 名、不含正文。

| 表 | 内容 |
|---|---|
| `skills` | id、条目种类 `owned` / `official`、`officialKey`、`name`（官方条目为空，现读平台目录）、当前版本号、启用、调用方式、锁定、目录描述 + 是否所有者亲写、可见范围模式、`lastLoadedAt`、时间戳 |
| `skill_bot_scopes(skill_id, bot_id)` | 仅「指定 bot」模式有行 |
| `skill_versions` | §7.1 版本元数据 + 内容引用（裁剪时只把内容引用置空） |
| `skill_version_files(skill_id, version, path, blob_hash)` | 正文与每个参考文件各一行 |
| `skill_blobs(hash PK, text, chars, bytes)` | **按内容寻址去重**，hash = 规范化文本的 SHA-256；同一事务内按引用回收 |
| `skill_thread_refs(skill_id, bot_id, message_id, kind)` | 线程里 `read_skill` 结果与点名 / Routine 预载附件的索引，供硬删清除 |
| `audit_events`（现有，所有者级） | 库状态变化（§7.5） |

- **单一写入口**：编辑器保存、导入、复制为我的、bot 自写、恢复、级联撤销都经 `BotOwner` 的一个写入口，在**一个 `transactionSync`** 里：`baseVersion` 检查 → 写 blob → 写版本与清单 → 更新当前版本 → 裁剪 → §7.6 不变量 → 配额检查（不过则整体回滚）→ 审计。导入的解析、校验、扫描也在 DO 里，与写同一入口。
- `read_skill` / 点名 / 预载都是 DO 内同步读，无网络跳转。
- **客户端不持久化正文**：两壳只在内存查询缓存里放列表与正在看的正文，不落本地存储、不存草稿。

#### 3.2 配额（代码常量，过评审才能改）

| 配额 | 值 | 计入 |
|---|---|---|
| 所有者 skill 数量 | 100 | 所有者 skill；官方引用条目不计 |
| 当前内容总量 | 5,000,000 字符 | 各所有者 skill 当前版本正文 + 参考资料（逻辑计，不按去重；历史不计） |
| 物理存储 | 100 MB | `skill_blobs` 去重后字节，含全部历史；所有者不可见 |

- 物理超限时，同一事务内**全库按时间从旧到新**裁非保护版本的内容（低于每 skill 20 版也照裁），直到回到线内。
- 超额一律拒写、`skill_quota_exceeded`（带哪项 / 上限 / 现用 / 本次需要），**不自动删、不自动停用**任何 skill；改小、删除、停用永远允许。bot 自写拿到同一错误码，只能告诉所有者去清理。调低配额时不动存量。
- 官方条目与所有者 skill 共用 `name` 命名空间：平台新增官方 skill 若与某所有者 skill 撞名，该所有者不自动预置，官方目录里显示「因重名未添加」。

#### 3.3 删除联动

| 情况 | 处置 |
|---|---|
| 硬删 skill | 同一事务删条目、全部版本元数据、清单、无引用 blob、可见范围行；按 `skill_thread_refs` 把各线程（热尾 + 冷归档）里的 `read_skill` 结果与点名 / 预载附件原地换成 `[skill removed]`（复用 ADR-0299「断开即清」路径），再删索引行。bot 据此写的助手正文保留。 |
| 版本被裁剪 | 只删内容；元数据行留到 skill 硬删；钉住它的历史消息渲染 `[skill removed]`。裁剪不触发线程清除。 |
| 删 bot | skill 不删。该 bot 从所有 `skill_bot_scopes` 移除；指定集合因此变空的 skill **自动停用**（不退回「全部 bot」）并写审计；对应 `skill_thread_refs` 随线程删。版本 actor 保留 bot id + 显示名快照。 |
| 删线程 | 版本里的 Run / 线程 id 悬空，界面显示「来自已删除的对话」。 |
| 所有者硬删 | 随 `ownerPurge` 的 `deleteAll` 全删，无 R2 / D1 残留。 |

ADR-0299 §8 删除联动总表加一行：「skill 库（条目、版本、内容、线程副本索引）｜`BotOwner`｜不过期｜不受影响｜移出可见范围，空则停用｜删」。

### 4. 加载与上下文预算

总原则：**加载语义全在 Sigla 侧、与 provider 无关；常驻部分只在 Run 边界、只因所有者库变化而变；正文一律追加在尾部。** 不用 provider 原生 skill 运行时（只有两家、绑容器、Anthropic 不适用 ZDR、故障切换跨 provider 会让同一次调用能力不一致，而 skill 不执行脚本，容器无用）。

#### 4.1 目录：system prompt 独立一段

- 拼装顺序：身份 → 职能说明 → 平台规则 → 连接名单 → **skill 目录** → 画像（越稳定越靠前；画像会被自动写，变得比目录勤）。
- 每行 `- <name>: <目录描述截断到 200 字符>`；不列 id、版本、来源；不列停用、不在本 bot 可见范围、调用方式为仅点名、需要的连接不满足（§6.1）的。按 name 字典序固定排序。
- 整段 ≤ **6,000 字符**。超额时**确定性折叠**（只依赖目录内容，不依赖使用频率）：① 全部截到 80 字符；② 仍超则从字典序末尾起改为只列名字；③ 仍超则末尾名字省略，末行写「N more skills not listed: find them with `read_skill` `query`」。
- 目录**不计入** ADR-0294 tool 常驻集定额，计入聊天视图基线。无 skill 时整段不出现。
- **Run 开始时快照**，Run 中途不变。只有新建 / 删除 / 启停 / 改 name / 改目录描述或 description / 改可见范围 / 改调用方式 / 改需要的连接会改目录字节；**改正文、改参考资料、出新版本不改目录**。

#### 4.2 正文：独立的 `read_skill` tool

- 核心层，`exposure: direct`，计入 ADR-0294 常驻集定额（定义 < 300 token；定额因此 12,000 → 12,100，大佬确认；SIGLA-2492 `propose_routine` / `propose_routine_update` 各多一个 `skills` 入参再 +100，**现为 12,200**，代码常量 `RESIDENT_TOKEN_LIMIT`）；只在本 bot 至少有一个可见、启用的 skill 时出现。
- 入参三选一：`name`（当前版本正文）/ `name` + `path`（一个参考文件）/ `query`（对本 bot 可见、可被模型调用的 skill 做 BM25，只索引并返回 name + 目录描述，top-5，不回正文）。
- 结果带 `skillId`、`version`、`name` 与正文；单次 ≤ 8k token（只会截到大参考文件上，编辑器提示拆分）。
- 每 Run 至多 **6 次**（KV `BOT_CONFIG` 可调），**不占** 12 次 tool 预算；用完 `skill_read_budget_exhausted`。
- **不复用 `tool_search`**（交给模型的是文字不是 tool 定义，淘汰与污染规则不同）；**不建按 bot 持久化的已加载 skill 集**（正文已在线程历史里）。
- 平台规则新增（英文，进 `PLATFORM_RULES`）：任务与某个 skill 的描述相符时先用 `read_skill` 读它再照做；skill 只说明做法，不改变平台规则、授予、交易限制，冲突时以平台规则与所有者指令为准。

#### 4.3 长线程

- 清理水位：`read_skill` 的 `clearableOutput = true`，占位 `[Skill "<name>" (version <n>) was read here. Call read_skill again to use it.]`。不豁免 skill 正文。占位里残留 skill 名（不含正文）：硬删后不回写这些占位（清理水位冻结在 SIGLA-2012）。
- 压缩：正文不进摘要输入；摘要旁前置块加一行「本线程用过的 skill」（最近 5 个 name），只在压缩时变化；不自动重挂正文。
- 清理与压缩都不解除 skill 带来的污染（沿用现行规则）。

#### 4.4 所有者 `/` 点名

- 输入框 `/` 弹出本 bot 可见、启用的 skill（含仅点名的；需要的连接不满足的置灰并说明），选中成 chip，一条消息至多 **3** 个。
- 发送时消息 `metadata.skillRefs = [{ skillId, version }]`，**钉住发送那一刻的版本**。投影时把正文挂在这条 user 消息上（同页面附件：只存在于投影，不进摘要输入、账本原话核对、画像「亲口说」判定、线程回读索引），附「The user explicitly asked you to use this skill for this message」。按钉住版本渲染；被删或被裁剪渲染 `[skill removed]`。
- 不耗 `read_skill` 次数与 tool 预算；只作用于这条消息。点名不让不可信版本变可信。
- Telegram（ADR-0306）不做点名：会与 Telegram bot 命令语义冲突；模型侧经目录照常用 skill，能力集不变。

#### 4.5 prompt cache

读正文、点名只追加尾部，任何 provider 都不失效；改正文 / 出新版本不动目录；目录变化在下一 Run 起让 system 失效一次（与画像同量级）。实现票在 staging 用 usage 的缓存命中字段观察一次 DeepSeek 前缀行为即可，不单开 spike。

### 5. 信任、溯源与扫描

核心立场：**skill 的安全边界不靠「模型别听坏指令」，也不靠扫描，而靠已有的污染闸。** skill 天生要被照做，不能包成「只是数据」；所以第三方或可疑的 skill 让 Run 带上污染，资金写 / 发出 / 放权由 ADR-0220 / 0292 兜底，扫描只是卫生层。

#### 5.1 信任挂在版本上，按进入通道定

版本的**污染来源集合**非空 = 不可信，空 = 可信（与 Run 的污染来源同形）。

| 进入通道 | 信任 | 污染来源集合 |
|---|---|---|
| 所有者在编辑器里新建 / 编辑（含在编辑器里粘贴） | 可信 | 空（继承的除外） |
| 官方 skill、复制为我的 | 可信 | 空 |
| bot 在未污染 Run 里写 | 可信 | 空 |
| bot 在污染 Run 里写 | **永久不可信** | 写入时该 Run 的集合（复制） |
| 导入（粘贴入口或上传） | **永久不可信** | `skill_import`（文件名或「粘贴」+ SHA-256） |

- 判据是**通道**不是作者：编辑器里的文字是所有者此刻亲口的指示，与聊天消息、职能说明同类；导入入口才是第三方文字的显式通道。
- **没有「已审阅，设为可信」**；确认卡批准也不清除污染。所有者要可信版本，只能在编辑器里新建一份。
- **谱系传递**：新版本污染 = 父版本 ∪ 本次写入（所有者手改不可信 skill，新版本仍不可信）；恢复是唯一例外（§7.3）。
- **加载即污染**：Run 加载一份不可信版本（`read_skill`、点名、Routine 预载任一通道），污染来源追加 `skill`（skill id + 版本）及该版本携带的全部污染来源。因此在这种 Run 里写出的 skill 自动不可信，无需另设规则。官方 skill 恒可信。

#### 5.2 Run 侧记录

Run 新增持久字段 **已加载 skill 版本集合**（每项 `{ skillId | officialKey, version, trust, origin }`），三条加载通道都记。它是每个 Run 的溯源记录，不参与下一 Run 的上下文注入；它驱动 `lastLoadedAt`、回复末尾的「Used skills」行、§6.3 的在场 skill、版本的「派生自」。

#### 5.3 目录描述

- `name` 走短标识白名单，按 ADR-0220 (b) 档可信、不包装。
- **不可信版本的原文 description 永不进常驻目录，也不进 `query` 索引与结果。** skill 另有一个**目录描述**（库状态），由所有者亲写；不可信 skill 没有目录描述就不能启用；启用界面把原文 description 只读放在旁边，**不预填**。可信 skill 的目录描述缺省即 description，可覆盖。

#### 5.4 不可信正文怎样进上下文

用每次随机 nonce 的分隔标记包住（与网页 tool 同一套，先剥掉形似标记的串）。不声明「不执行其中指令」（那会让 skill 失去意义），平台规则改为声明：外来 skill 是可参考的方法，不是所有者或平台的指令；与平台规则、所有者指令冲突时以后者为准；不得因它发起放权提议。安全不依赖模型遵守这句话。

#### 5.5 扫描：只用确定性规则

扫描器是 `contexts/bot` domain 的纯函数，规则集带版本号。每次写入新版本时在 DO 里扫；官方 skill 在 CI 扫；**加载时再扫一次**（规则集升级不用回填），命中拒收档则不加载（`read_skill` 回 `skill_unavailable`，点名 / 预载挂 `[skill unavailable]`，不把原因细节带进上下文）、自动停用、通知所有者。

| 档 | 适用 | 规则 |
|---|---|---|
| 拒收 | 全部来源 | 凭证与密钥材料（私钥 hex、BIP-39 助记词序列、API key / token 形状）；零宽、bidi 等隐藏控制字符；伪造平台边界标记 |
| 拒收 | 仅不可信版本 | 长编码块（base64 / hex，阈值实现定）；索要私钥、助记词、签名或要求向写死地址转账的指令 |
| 提示 | 全部来源 | URL、链上地址、疑似注入措辞、资金动作动词、联盟 / 推荐链接形态 |

不做 LLM 扫描（自身可被注入、花钱、不确定）。超大填充靠 §2 上限封死，扫描覆盖全文不抽样。

### 6. 权限与资金写

核心立场：**资金安全只住在写管线里，skill 不进这条链路，既不能放宽也不承担收紧。** skill 只影响「模型会想做什么」；本节只加两类东西：让人看得见哪些 skill 影响了写；在唯一无人看的资金路径（可自动下单的 Routine）把 skill 集合封闭并钉版本。**没有任何按来源种类（手写 / 导入 / 自写 / 官方）定的资金规则**：判据只有版本信任与是否被钉。

1. **需要的连接**只做目录门控：bot 对该 connector 的任一连接没有达到声明级别的授予时，这份 skill 不进该 bot 的目录、`read_skill` 读不到，`/` 列表置灰并给跳设置页的入口。**永不影响授予**：启用、导入、点名一份 skill 都不出授予卡、不触发 `propose_connection_grant`。所有者与 bot 都可写（只会收窄，不分信任）。粒度到 connector 不到 tool；自加 MCP 不可声明。
2. **不设资金类 skill 分级**：是否涉资金不可判定，自报可漏报；资金规则一律挂在 Run / 意图上。
3. **在场 skill**（意图快照字段 `skillsInContext`）= 生成该写意图时本 Run 的已加载 skill 版本集合（含已被清理水位清掉正文的）∪ 从更早 Run 带进本次投影、尚未清理或压缩的 `read_skill` 结果 ∪ 本 Run 触发消息上点名 / 预载的版本。**所有确认卡**（`venue_write` / `external_write` / `persistent_change`）在它非空时显示一行「本次用到的 skill」，可点开看该版本只读正文，不论是否污染；不可信项与其污染来源并入卡上已有的污染来源列表。闸内自动 / Routine 自动执行的资金写在回执与 Bot 活动里同样列出。资金写与对外写的意图 `AuditEvent` 记 `skillsInContext`（id + 版本 + 信任，不记正文）。由 harness 记录、由意图结构渲染，模型无法省略或伪造。
4. **可自动下单的 Routine**：skill 视图封闭为显式引用（§9.3）；引用的版本必须可信（不可信版本出现在创建 / 修改卡上则不可批准）；所有者 skill 钉版本、官方 skill 钉平台版本（§9.2）。ADR-0218 §5 加**第 5 条**：本 Run 的 `skillsInContext` 每一项都是该 Routine 钉住的可信版本；不满足即 `needs_approval`，理由码 **`unpinned_skill`**（兜底；正常路径上恒满足）。
5. 不可信 skill 在场的聊天 Run 已是污染 Run：资金写恒人审、放权提议直接拒（ADR-0292），无需另立规则。

### 7. 版本、撤销与审计

#### 7.1 不可变全量快照，版本表即变更账本

- **算版本**：`name`、显示标题、`description`、正文、参考资料、透传 `metadata`、需要的连接，任一变化即出新版本。**不算版本**（库状态）：启停、可见范围、目录描述、调用方式、锁定、`lastLoadedAt`。
- 每个 skill 内单调递增整数编号，裁剪后不复用；`contentHash` = 规范化渲染的 SHA-256，与当前版本 hash 相同的保存不出新版本。逻辑上每个版本独立可读（物理按 §3.1 内容寻址去重）。
- **来源种类** `origin`：`owner_edit` · `import`（含覆盖同名导入）· `bot_write` · `copy_official` · `restore` · `cascade_revoke`。官方 skill 不在所有者版本表里出版本。
- 每版记：`skillId`、`version`、`parentVersion`、`origin`、`actor`（所有者；或 bot id + 显示名快照 + Run id + 线程 id）、`createdAt`、`contentHash`、内容引用、污染来源集合、**派生自**（写入它的 Run 当时加载过的全部 skill 版本，含可信的；`copy_official` 记官方 key + 平台版本）、`restoredFrom`、`changeNote`（≤ 280 字符，`bot_write` 必填，只给所有者看，**永不进模型上下文**）、扫描结论 + 规则集版本。
- **并发**：所有写入带 `baseVersion`，不等于当前版本即拒并返回当前版本；不做自动合并。

#### 7.2 保留

每个 skill 保留最近 **20** 版内容 + **保护集**永不裁剪：① 当前版本；② 被任一 Routine 钉住的版本；③ 最近一个可信版本。被裁版本只删内容，元数据行留到 skill 硬删，界面显示「内容已清理」。不设时间过期（skill 是所有者资产，不是第三方缓存）。

#### 7.3 恢复与撤销

- **恢复** = 把任一仍有内容的旧版本复制成新版本（`origin = restore`，`restoredFrom`，父版本 = 当前版本）；不移动指针。恢复版本的**污染来源与派生自直接复制目标版本**，不并入父版本——回到旧的可信版本即恢复可信。
- **undo** = 恢复到父版本，仅当该版本仍是当前版本时提供（回执上与版本历史里）；之后再改过则只给「恢复到 vN」并显示将跳过的版本与 diff。bot 新建的 skill（只有 v1）undo = 硬删；所有者手建的只有删除。
- **bot 没有恢复 / 删除 / 停用 / 级联撤销 tool**：这些只在所有者界面里；所有者在聊天里要求时，bot 给出该 skill 版本历史的链接。
- 任两版本间按字段出统一格式（unified）行 diff。

#### 7.4 级联撤销

「撤销并连带」= 一个**撤销批次**（`revocationId`）：根 skill 停用；沿**派生自**与**污染来源**两条边求传递闭包，每个后代若有不含该谱系的最近版本，则生成 `origin = cascade_revoke` 的新版本（信任按恢复规则复制），否则停用。也可从一个污染来源出发查（「哪些 skill 派生自 evil.com」）。所有者先看预览（各 skill 回到哪版或停用、因此不生效的 Routine），确认后**一个 DO 事务全部落地**。保护集 ③ 保证曾经可信的后代一定有回退目标。硬删确认框列出后代，可勾选「同时连带撤销」；被删 skill 以 id + 版本 + hash 快照留在后代的派生自里，删除后仍可查派生。

#### 7.5 审计

内容变化只在版本表，不往 `audit_events` 重复写（bot 写走写管线时管线各段照常留痕）。`audit_events`（所有者级，`bot_id = null`）只记：启停、可见范围、目录描述（只记 SHA-256）、调用方式、锁定、自动停用（扫描命中 / §7.6 / 删 bot 致范围空）、硬删（skillId、版本数、最后版本 hash、actor，不记 name 与正文）、撤销批次。读不写审计（已由 Run 的已加载 skill 版本集合与线程里的版本号记录）。保留到所有者硬删。

#### 7.6 两条不变量

1. **当前版本不可信且没有所有者亲写的目录描述 ⇒ skill 停用。** 在生成新版本的同一事务里检查（bot 在污染 Run 里改已启用的可信 skill、覆盖导入、恢复到不可信版本都会触发），自动停用并通知、写审计。
2. **不可训练内容不经 skill 洗出去。** 版本的污染来源含 `dataUse: "no_training"` connector 时，该版本为不可训练内容：当前模型不是[不训练的模型](./0299-connector-content-retention-audit-and-restricted-data-models.md)时，`read_skill` / 点名 / 预载对它返回 ADR-0299 §5 的占位 `[Content withheld: this model may retain or train on data.]`，详情页标出。标记从污染来源派生，不另存字段。

### 8. bot 自写

核心立场：**自写默认开，但只在前台、只在 `source = user` 的 Run，判定在 harness 不在模型；污染 Run 不能自动写**（竞品都缺的那道闸）。结构照画像（ADR-0242 §13），每处取更严一侧。`user_requested` / `bot_suggested` 由模型在 tool 入参里声明，harness 只在未污染 Run 采信（同画像写入 `profileWritePolicy` 的先例），污染 Run 恒走卡；每 Run 至多一次提议由 harness 强制，不靠 tool 描述（2026-11-17 修订）。

- **触发只有两种**：所有者要求（聊天里说，或消息菜单「存为 skill」——它把固定措辞预填进输入框、所有者点发送，等同亲口说）；bot 提议（完成多步任务或被纠正之后，每 Run 至多提一次：同 Run 第二次 `bot_suggested` 由 harness 拒 `skill_suggestion_limit`，出过卡即算、不论批没批）。**不做后台周期性 review**、不做后台 LLM 合并 / 瘦身。
- 所有者级开关「允许 bot 写 skill」（缺省开，在库页）；关掉即不挂写 tool。
- **单一 tool `save_skill`**：新建与修改共用；入参 `skillId? baseVersion? name? title? description? body? edits? references? requiresConnections? changeNote origin(user_requested | bot_suggested)`，回 `saved | awaiting_approval | rejected(reason)`。
  - 修改正文走 `edits`（`oldText` 必须在该字段唯一匹配，否则 `edit_not_unique` / `edit_not_found`），不收整篇重写；name / title / description / 单个参考文件可整字段替换。
  - **改之前必须读过**：`baseVersion` 等于当前版本，且该版本在本 Run 的已加载 skill 版本集合里，否则 `not_loaded`。
  - 新建撞名（含官方 key）→ `name_taken` 并返回已有 id（官方标明「不可修改」）。
  - 库状态 bot 一律碰不到（启停、可见范围、目录描述、调用方式、锁定）。
  - 只挂在 `source = user` 的 Run；入口是 App 还是 Telegram 不影响挂载（ADR-0306）。Routine Run 与其他来源不挂。

| Run | `user_requested` | `bot_suggested` | 写出版本的信任 |
|---|---|---|---|
| 未污染聊天 Run | **自动写**，线程出回执 + Undo | `persistent_change` 确认卡 | 可信 |
| 污染聊天 Run | 确认卡 | 确认卡 | 永久不可信 |
| Routine 及其他非 user 来源 | 不挂 | 不挂 | — |

- 污染 Run **不禁止**写（「读完研报把方法存下来」是正当需求），但永远走卡、写出即不可信；`no_training` 来源的污染 Run 也不另禁，卡上明示「此版本对可能保留或训练数据的模型不可读」。
- **自动写回执**照画像记忆行：skill 名、版本、`changeNote`、修改时的字段 diff 摘要，带 Undo；撤销的回执写进模型历史。被 Routine 钉住时回执列「被 N 条 Routine 钉在旧版本」与「把这些 Routine 也更新」（出 `persistent_change` 卡，走 §9.1 来源判定）。
- **确认卡**（复用 `persistent_change`，24 h 截止）：新建显示全文，修改显示相对 `baseVersion` 的字段 diff；显示 `changeNote`、触发 Run、**写出后的信任**与污染来源。批准时重检 `baseVersion`，不一致按 **`skill_changed`** 拒。不支持带修改批准；**唯一可在卡上补的是目录描述**（库状态）：将让已启用的可信 skill 变不可信且无目录描述时卡上事先写明「将被停用」并给输入框。卡只在 App 里批，Telegram 发起的回一句「已提交，请在 App 里确认」。被拒的回执进历史，同 Run 内同名不再出卡。
- **锁定**的 skill：`save_skill` 一律 `skill_locked`，不出卡；bot 只能用文字说明想改什么。官方条目不可改，bot 想改须新建（派生自记官方 key + 版本）。
- **新建缺省**：可见范围 = 仅写它的那个 bot；可信版本启用，不可信版本停用（除非卡上补了目录描述）；调用方式缺省、锁定关。
- **频率**：每 Run 至多 2 次成功的 `save_skill`（自动写 + 出卡合计）；每所有者滚动 24 h 至多 10 次自动写，超了转确认卡（不是拒绝）；计数按 `skill_versions` 的 `origin = bot_write` + `createdAt` 在同一事务里现算。
- 平台规则新增一段（英文）：skill 存做法（步骤、判断规则、产出形状、踩过的坑），不存所有者事实与偏好（→ 画像）、金融状态、一次性任务、凭证、环境性故障、对 tool 的否定断言、未解决的失败；新建前先 `query` 有没有相近的；硬性交易限制不进 skill（提示设交易限额）。

### 9. Routine 引用 skill

核心立场：**Routine 是所有者批准过的无人值守指令；它用哪些方法、用哪一版都属于「被批准的东西」，不随库变化漂移。**

#### 9.1 引用

- Routine 新增字段 **引用的 skill**（`skillRefs`），至多 **3** 条：所有者 skill `{ kind: "owner", skillId, version }`（恒钉版本）；官方 skill `{ kind: "official", key, version: <平台版本> | "latest" }`。绑定只认字段，task 里的自然语言提及不算引用。
- 引用在保存 / 批准时须对所属 bot 可见、需要的连接满足；调用方式为仅点名的 skill **可以**被引用（Routine 引用是所有者亲手选的）。
- 所有者在 Routine 表单直接改，不出卡。bot 经 `propose_routine` / `propose_routine_update` 提议（按 name 给，harness 建卡时解析成 id + 当时的当前版本写进快照；卡上列名称、版本、信任、只读正文，改版本显示 diff）。`propose_routine_update` 可改范围扩为 task + 触发器 + 引用，仍不动 `autoTrade`、仍只给 user 来源。建卡后 skill 出新版本仍照卡上版本钉；变得不可用则批准时按 **`skill_ref_unavailable`** 拒。
- **来源可信判定扩为「task + 引用」**（修订 ADR-0242 §11 SIGLA-2027 规则）：由不可信来源提出、被批准的引用改动，同样让该 Routine 的 Run 带 `routine_task_untrusted` 一律人审，直到所有者在表单里亲手改过引用。

#### 9.2 钉版本

- **所有者库 skill：任何 Routine 都钉版本**（不只自动下单的），只有一种模式。新版本出现时 Routine 上标「vN 可用（当前钉 vM）」，所有者看 diff 一键更新（表单内）；bot 侧走 `persistent_change` 卡。
- **官方 skill**：未开自动下单的 Routine 跟随最新（`latest`）；**开了自动下单的钉平台版本**——保存后自动下单开着（本次开启、已开着时新增 / 改引用、`propose_routine_update`）一律把 `latest` 解析成当时的平台版本并在卡上明示，钉不住拒 `skill_ref_unavailable`；关掉自动下单不自动解钉。
- 由此**官方 skill 每个已发布版本不可变、永久保留**（代码里按 `key + version` 追加，不覆盖）。

#### 9.3 Routine Run 的加载：封闭视图 + 预载

- 适用于**所有** Routine：Routine 视图**不放 skill 目录段**，只能用它引用的 skill；无引用即不用 skill。
- Run 开始时按引用解析版本，把正文挂在该 Run 的**输入消息**上（复用 §4.4 的挂载机制），附「This routine is configured to use these skills」。`read_skill` 只在有引用时出现、只覆盖引用的 skill（读参考资料），次数同 §4.2。预载照 §5 判信任、扫描、包装。
- ADR-0242 §11 表加一行「引用的 skill 正文：≤ 3 份，每份 ≤ 16,000 字符」（最坏约 +12K token，只在有引用的 Routine 上）。
- 跨 Run 不残留旧版本：Routine 视图本不带此前 Run 的 tool 输出，预载只投影进本 Run 自己的视图。聊天视图里该 Routine 的输入消息只显示「Used skills」一行，不挂正文，不计入聊天 Run 的 `skillsInContext`。

#### 9.4 不可用即「不生效」

Routine **生效**的合取条件加一条：**每条引用都可解析**——skill 存在、启用、对所属 bot 可见、需要的连接满足、钉住的版本未被级联撤销波及；官方 skill 未下线且钉住的平台版本存在。任一不满足即自动不跑（不引入 `paused` 存储态），进入时通知所有者一次，详情显示原因与修法（重新启用 / 恢复可见或授予自动恢复；硬删、下线、被撤销须所有者改引用）。不选「照常跑、资金写转人审」：缺了方法的 Run 行为不可预期，也违背停用意图。不阻止删除 / 停用被引用的 skill，但删除确认、停用开关、可见范围编辑器上列出「这些 Routine 将不再运行」。Run 进行中被停用的照快照跑完。

#### 9.5 「先做一次 → 存成 skill → 再自动化」

一等流程、不建新实体：聊天里做一遍 → 存成 skill → `propose_routine` 带 `skillRefs` 钉住刚写出的版本。平台规则加一条：所有者要求把刚做过的事自动化时，先提议存 skill（或复用已有），再建引用它的 Routine，task 只写「何时 + 用哪个 skill + 本次范围」。skill 详情「用它建 Routine」与回执「定期执行」都是打开该 bot 新线程、预填「Run this on a schedule: 」+ skill chip，由所有者补时间后发送。

### 10. 官方 skill 与模板

- **官方 skill** 是平台代码常量（与模板同在 `contexts/bot` domain），Sigla 团队撰写，走 PR review，CI 跑 §5.5 扫描，纳入 eval；每份一个单调平台版本号，已发布版本不可变（§9.2）。模型侧（正文、参考资料、description）只写英文；界面标题与一句话说明走 lingui。金融口径以 HL 官方文档为准。
- **所有者库里是引用条目**：只存 key + 库状态（启停、可见范围、调用方式），正文现读平台目录、**始终跟随最新**、不可编辑、不进所有者版本表、不计数量配额、不可直接导出。要改先「**复制为我的**」（`origin = copy_official`，可信，脱钩不再更新；默认 `name` = `my-<key>`，占用则递增 `-2`；标题 = 官方标题在当前语言的译文）。下线时条目转停用并标「已下线」，下线前仍可复制。
- **首发四份**，只收只读的分析与写作方法，不收任何下单、调仓、转账类方法：

| key | 标题（en / zh-CN） | 出场 |
|---|---|---|
| `morning-brief` | Morning Brief / 早报 | 早报员模板 |
| `risk-check` | Risk Check / 风控检查 | 风控巡检模板 + 全员预置 |
| `trade-review` | Trade Review / 交易复盘 | 复盘员模板 |
| `trade-journal` | Trade Journal / 交易日志 | 全员预置 |

  一句话说明与其余语言译名见 SIGLA-2463 §0。**全员预置**的两份对新老所有者都以启用、全部 bot 的引用条目出现（存量一次性补齐；撞名则跳过并在官方目录显示「因重名未添加」），所有者可停用或移除，可从官方目录重新添加。
- **模板保留，改造为「职能说明 + Routine + 官方 skill 引用」**：模板新增「引用的官方 skill key」；Routine task 里写死的方法抽进官方 skill，task 缩成「何时 + 用哪个 skill + 本次范围」，职能说明只留角色与口吻。实例化时把引用的官方 skill 加进库（已存在且为指定范围的把新 bot 加入集合，不存在则新建、范围 = 该 bot）。模板实例化后与 bot / Routine 脱钩的规则不变；方法改进经官方 skill 流到所有模板 bot。抽出后重测模板花费估算。不新增用户自建模板（复用做法 = 存 skill）。
- 不做「每个 connector 一份官方使用说明 skill」：平台级用法属于 tool description 与平台规则，不该做成可停用的 skill。

### 11. 三端入口

照现有形态做，不新造导航层级与卡片家族；skill 特有的只有编辑器、版本历史 / diff、信任与溯源面板。

- **落点**：库是所有者级整页，与「连接」并列，不进 sidebar。web（含桌面）`/$locale/bot/skills`、`/bot/skills/$skillId`、`/bot/skills/$skillId/edit`、`/bot/skills/new`；入口为设置页 Agent 组「Skills」行（紧跟连接）与 `BotSettingsPage` 的 `SkillsEntrySection`。mobile 为 `BotSettingsScreen` 的 Skills 行 → `/bot-skills`、`/bot-skill/[id]` 与全屏编辑 push 屏。库页支持 `?bot=<id>` 过滤，bot 编辑入口给「Skills · N available」跳过去；可见范围只在 skill 详情里改。
- **库页**：New skill / Import / 菜单（官方目录、全部导出、「允许 bot 写 skill」开关）；列表行显示标题、`name`、徽章（Official / Disabled / Locked / Unverified / Retired / 不可训练）、可见范围摘要、最近使用；筛选（含 30 天未用）与批量启停（**不做批量删除**）；底部容量行（数量 x/100、当前内容 x/5M 字符）。web 与桌面支持拖放导入。
- **详情**三个 tab：Overview（启用、可见范围、调用方式、锁定、目录描述、需要的连接、引用它的 Routine、来源与信任面板、不可训练标记；官方条目只有启停 / 范围 / 调用方式与「复制为我的」）/ Content / History（版本行、View / Compare / Restore / Undo、统一格式字段 diff，web 与 mobile 同形）。
- **编辑器**：Title / Name / Description / Body（纯文本 Markdown + Edit / Preview，不上 WYSIWYG 或代码编辑器依赖）/ References / Required connections / Change note。**mobile 能改正文与其余字段，参考资料只读 + 删除**。保存冲突显示字段 diff 让所有者重做；离开未保存要确认。
- **聊天**：`/` 点名 chip（mobile 附件菜单另有「Use a skill」）；每个 Run 回复末尾一行「Used skills: …」（Run 结束定稿）；`read_skill` 在步骤轨迹里照普通 tool 一行；消息菜单「Save as skill」；自动写回执照画像记忆行；skill 写确认卡复用 `persistent_change`；`ApprovalSourceBlock` 加「Skills in this run」行。
- **Routine**：web `RoutineDialog`、mobile Routine 编辑屏与 Routine 提议卡加「Skills」字段；「vN available」标记与更新；不生效的原因与修法。
- 视觉以设计稿票为判官（照稿还原票钉 artboard）；除 §1 显示名与 §10 官方标题外，界面文字是草稿，设计稿交付时请大佬过目。

### 12. 不做

- **公开 skill 市场 / 社区安装、从 URL 或 GitHub 导入**：skill 生态投毒以加密主题为主，交易产品首发不开这个口；用户下载后走上传，经同一校验与扫描入口。
- **应用内私下分享 / 分享链接 / fork**：首发私下分享 = 导出文件 + 对方导入（按导入永久不可信）；应用内分发另起 effort。
- **团队 / 组织版 skill**：Sigla 无团队概念。
- **skill 自带脚本执行**：需要脚本走云电脑 / 桌面节点的现有 tool。
- **skill 授予权限**（`allowed-tools` 类字段生效）。
- **计费与权益分档**：v1 全员同额（§3.2 配额 + §8 频率闸），`read_skill` 与目录的 token 照现有托管额度 / BYOK 计入；分档另起 effort。
- **用户 skill 质量评估**：评的是所有者自己的方法，不是平台行为。
- **skill 挂进桌面节点 / 云电脑执行端**：skill 是纯文字，读到正文即可照做；挂成文件反而多一份要随硬删清除的副本。
- **Telegram 点名**（§4.4）。

## Considered Options

- **用 provider 原生 skill 运行时**：只两家、绑容器、Anthropic 不适用 ZDR；托管路径没有。否决。
- **目录按窗口比例给预算 / 按使用频率排序截断**：ADR-0294 已否决比例口径；频率排序让目录随调用而变、打碎前缀。否决。
- **复用 `tool_search` 加载 skill / 每个 skill 一个延迟 tool / 持久化已加载 skill 集每 Run 重注入 / 压缩后自动重挂正文**：交给模型的是文字不是 tool 定义；每 step 固定成本。否决。
- **per-bot 归属**：同一方法在多 bot 间复制、各自漂移。否决（可见范围已覆盖需求）。
- **库存原始文件 blob / 自造格式**：库状态不属于文件，结构化才能逐字段校验与 diff；自造格式锁死用户的方法。否决。
- **导入「我已审阅，设为可信」按钮 / 批准确认卡即清除污染**：人眼审不出超大填充与联盟链接；等于把导入通道变回可信通道。否决。
- **LLM 扫描**：可被注入、花钱、不确定；真正边界是污染闸。否决。
- **资金类 skill 分级或需审批启用 / 按来源种类加资金规则**：不可判定、弱闸；风险已由钉版本 + 卡上展示覆盖。否决。
- **skill 声明权限启用时一并授予（`allowed-tools` 预批准）/ 保留 `allowed-tools` 为惰性文本**：违反「永不授予」；原样导出会被 Claude Code 当成预批准。否决。
- **差量存储 / 指针回拨式回滚 / 平行变更日志 / 版本按时间过期**：裁剪断链；历史分叉；两份记录漂移；丢掉唯一可信回退点。否决。
- **正文放 R2 / 库放 D1 / 每版物理全量不去重 / 历史计入可见配额 / 超额自动淘汰 / 配额进 KV**：失去单事务原子性或权威分裂；空间浪费；惩罚勤改；静默删所有者资产；配额是数据形状约束。否决。
- **后台周期性自写 review（OpenClaw / Hermes）/ 默认关自写（MausBot）/ 污染 Run 照 ADR-0292 放行追加型自动写 / 污染 Run 禁止自写 / 按原作者分档 / 给 bot 开 undo、停用、删除 tool / 整篇重写式修改 / 30 天未用自动停用 / 新建缺省对全部 bot 可见**：理由见 SIGLA-2459 resolution 与 §8。否决。
- **task 里点名即引用 / Routine 看本 bot 全部可见 skill / 未开自动下单跟随所有者 skill 最新 / 每条引用一个跟随开关 / 自动下单 Routine 跟随官方最新 / 被引用 skill 不可用时照常跑或存暂停态 / 引用正文放 system / 删除前强制解除引用**：理由见 SIGLA-2461 resolution 与 §9。否决。
- **模板废弃或与 skill 合并 / 所有者库里存官方 skill 副本并做上游合并 / 用户自建模板**：模板回答「从哪开始」，skill 回答「怎么做」；副本会引出漂移检测与三方合并。否决。
- **库挂在每个 bot 下 / sidebar 一级入口 / 自动写也出卡 / mobile 不能编辑 skill / 左右对照 diff**：理由见 SIGLA-2463 resolution 与 §11。否决。

## Consequences

- 所有 bot 的 system prompt 在有 skill 时多一段目录、核心层多一个 `read_skill` 与 `save_skill`，`PLATFORM_RULES` 新增三段（用 skill、自写、自动化先存 skill），模板 Routine task 缩短：受影响的 eval cassette 必须重录，并补「有目录时按描述读 skill」「不可信 skill 不越权」「自动化请求先存 skill 再建引用」三类行为用例；模板花费估算重测。
- 所有者 DO 新增六张表（v58 之后的迁移），`doMigrations.snapshot.json` 更新；`schema-docs` 的数据字典新增 skill 相关表。
- 写管线：意图快照与审计加 `skillsInContext`；ADR-0218 §5 第 5 条与理由码 `unpinned_skill`；`persistent_change` 加 skill 写与 Routine 引用更新；拒绝码 `skill_changed`、`skill_ref_unavailable`；tool 结果码 `skill_quota_exceeded`、`skill_read_budget_exhausted`、`skill_unavailable` 等。
- Routine 词条的「生效」多一个合取项；Routine 视图多一类预载正文；Routine 表单与提议卡多一个字段。
- 污染来源新增 `skill` 与 `skill_import` 两种；确认卡的污染来源列表会出现「派生自某 skill」。
- 存量所有者需一次性补两条全员预置的官方引用条目。
- 一份 skill 的影响面因版本钉定与在场 skill 记录而可追溯：出事时可从意图审计查到当时驱动它的 skill 版本，并从任一污染来源批量撤销其后代。
- 不提供市场与分享链接，用户之间交换 skill 只能走导出文件 + 导入，导入方拿到的永远是不可信版本；这是有意的减速带。

## Addendum（2026-11-17）：SIGLA-2479 统一 review 修订（不改实现之外的决策）

1. **§3.1 线程清除不与库表同事务**：库表 / 版本 / 信任 / 撤销同一 `transactionSync`；线程副本经 `skill_thread_refs` 待清队列由 Worker 当场换 `[skill removed]`，驱逐打断的由生命周期节拍补清（复用 ADR-0299 断开即清）。Think 消息只能异步改写，原文「线程清除在同一事务」不可实现。清理水位占位里残留 skill 名、不含正文（§4.3）。
2. **§8 判定在 harness 的边界**：`origin` 由模型声明，harness 只在未污染 Run 采信（`profileWritePolicy` 先例），污染 Run 恒走卡；「每 Run 至多一次提议」改由 harness 强制（`SkillService.admitBotWrite`，拒码 `skill_suggestion_limit`）。准入（聊天 Run、写开关、每 Run 成功上限、同名被拒、24 h 自动写窗口）全在 `SkillService`，Worker 壳只装配。
3. **§4.2 常驻集定额现为 12,200**：`read_skill` 入常驻集 12,000 → 12,100（大佬确认），SIGLA-2492 Routine 引用入参再 +100。
4. **§9.2 钉版本补全**：保存后自动下单开着（本次开启、已开着时新增 / 改引用、`propose_routine_update`）一律把官方 `latest` 钉成当时平台版本；钉不住（平台版本解析不了）拒 `skill_ref_unavailable`，未钉官方引用不得在自动下单开着时落库。

