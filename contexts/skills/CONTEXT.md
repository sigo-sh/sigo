# Skills Context

Skill（ADR-0307）：所有者库里可复用的「做某类事的方法」——内容与不可变版本、官方 skill、导入导出、信任与污染判定、Run 溯源用量、级联撤销，以及给模型的 `read_skill` / `save_skill` tool 包与两壳的库管理 hook。拥有这些的领域、用例、自有表与客户端。**Run、审批、污染账本、线程副本的落盘与 Routine 本体留核心 `@sigla/bot`**；本 context 经端口问宿主事实。

## 现状（SIG-142 起）

按 [ADR-0327](../../docs/adr/0327-bot-agent-layering-capability-contexts-and-composition-root.md)（SIG-136 逐文件清单，已随 SIG-148 删除）从 `@sigla/bot` 搬出，是 SIG-51 序列里继 `execution-target`、`model-access` 之后的第三个能力 context。

- 分层：`domain/skills/`（内容 / 官方 / 谱系与撤销 / 信任 / 目录 / 点名 / 在场 skill 等纯函数与协议；Routine 引用与钉版本已删，ADR-0370）、`domain/tools/`（`read_skill` / `save_skill` 契约与 `SKILLS_TOOL_PACK`）、`application/skills/`（`SkillService` 及写入管线 / 草稿 / 模型读 / bot 自写）、`application/client/skills/`（自写卡与回执行读模型）、`infrastructure/`（仓储、`skill_` 迁移集、客户端 API）、`headless/`（库管理 hook，经 `skillsRuntimeSlot` 取所有者会话）。
- 门：`.`（两壳：类型、hook、runtime slot）/ `/shell`（两壳与核心的非渲染代码：纯函数、schema、词表）/ `/server`（Worker 壳与核心服务端：`/shell` 的超集 + 用例、仓储、迁移集、tool 包、端口类型）。
- 存储：自有迁移集 `SKILLS_MIGRATIONS`（命名空间 `skills`、表前缀 `skill_`：`skill_entries` / `skill_versions` / `skill_blobs` / `skill_version_files` / `skill_thread_refs` / `skill_bot_scopes` / `skill_official_preinstalls` / `skill_settings`），物理上仍在所有者 DO（与线程 / Run 同事务写）。与 bot 的外键已改应用层约束：删 bot 时 `removeBotFromScopes` 同事务清范围与线程副本索引。
- 端口（`domain/skills/skillHostPorts.ts`）：`SkillHostPort`（Bot 名单 / 所有者级审计落点 / Run 加载记录 / 线程是否还在）、`SkillRunReadPort` / `SkillApprovalReadPort`（bot 自写的 Run 内频率与同名被拒判定）；核心 `contexts/bot` 的 `createSkillHost` 实现并注入（`OwnerDatabase` 拆 `OwnerStores` 时随之搬到 `apps/bot`）。本包不 import bot。
- 组合：`apps/bot` 把 `SKILLS_TOOL_PACK` 并进核心那一组、紧跟 `tool_search`（`insertToolsAfter`），保持给模型的 tool 定义序与 `tool_search` 分组名逐字不变。
- 残余（后续票清）：核心数据模型里仍嵌着 skill 值（Run 的已加载集、审批的在场 skill、聊天点名），核心经 `/shell` 取它们的 schema；Routine 不再持 skill 引用（ADR-0370）；「需要的连接」可选项由壳用 bot 的连接 / 目录 hook 喂 `skillConnectorOptions`（connectors 批后改接）。

## Ownership

拥有：Skill 内容与版本、官方 skill、导入导出与扫描、信任与污染判定、目录 / 点名 / 在场 skill 的纯函数、级联撤销、`read_skill` / `save_skill`、`skill_` 表。

不拥有：Run / 审批 / 审计事件 / 污染账本的落盘、Routine 本体与排程、线程副本的原地替换（`apps/bot` 的 `skillThreadCopies`）、连接与授予。

## Language

**Skill**:
所有者库里一份有名字的「做某类事的方法」：`name` + 描述（做什么、何时用）+ 正文 + 可选的文本参考资料。常驻上下文的只有[[Skill 目录]]，模型判断适用时用 `read_skill` 读正文；所有者也可在输入框用 `/` 点名（钉住发送那一刻的版本，一条消息至多 3 个）。[[Routine]] Run 与聊天同权看目录、可 `read_skill`、跟当前版，**不**结构化引用或钉版本（ADR-0370）。只含文字：不带脚本、凭证、配置值，**永不授予能力**。归所有者、跨 bot，带可见范围（全部 bot / 指定 bot，只管进不进目录，不管权限）。状态只有启用 / 停用，另有独立的**锁定**开关（只挡 bot 写）与调用方式（模型与所有者 / 仅所有者点名）；删除即硬删并清掉线程里的副本。bot 可在 `source = user` 的 Run 里用 `save_skill` 自写：未污染且所有者亲口要求时自动写并可撤销，bot 主动提议或污染 Run 一律走确认卡；Routine Run 不写。界面显示名按语言本地化（zh 技能）。与职能说明（这个 bot 是谁）、[[画像]]（所有者是谁）、Routine（何时做）、策略脚本（运行时不调模型）分界。
_Avoid_: 插件 / plugin、命令 / command（点名只是加载方式）、playbook、recipe、工具 / tool、记忆、模板、技能市场、开发 skill（仓库 `.claude/skills/` 那类是给写代码的 agent 用的，不是领域实体）、Routine 的 skill 引用 / skillRefs

**官方 skill（Official Skill）**:
Sigla 团队写的 [[Skill]]，是平台代码常量，每份一个单调的平台版本号，已发布版本不可变、永久保留。所有者库里只存它的引用条目（启停、可见范围、调用方式），正文现读、始终跟随最新、不可编辑、不计配额、不可直接导出；要改先「复制为我的」，得到一份脱钩的所有者 skill。首发四份只读方法：早报、风控检查、交易复盘、交易日志，其中风控检查与交易日志对所有所有者预置。与所有者 skill 共用 name 命名空间。
_Avoid_: 预置 skill 副本、内置 skill（内置能力是另一个词条）

**Skill 版本（Skill Version）**:
skill 内容（name、标题、描述、正文、参考资料、需要的连接）的一次不可变全量快照，每个 skill 内编号单调递增。版本表即变更账本：记来源种类、actor、父版本、污染来源、派生自、改动说明。**信任挂在版本上**：污染来源集合空即可信。所有者在编辑器里写、官方、复制官方、未污染 Run 里 bot 写的可信；导入的与污染 Run 里写的永久不可信，并沿父版本传递，审阅与批准都不能洗白。恢复 = 把旧版本复制成新版本，并复制它的信任。每个 skill 留最近 20 版内容，当前版本与最近一个可信版本永不裁剪（不再因 Routine 钉住而豁免，ADR-0370）。加载不可信版本即让 Run [[污染]]。
_Avoid_: 修订、快照（太泛）、回滚（不移动指针）、被 Routine 钉住的版本

**Skill 目录（Skill Catalog）**:
system prompt 里的一段，每行一个本 bot 可见、启用、可被模型调用的 skill：name + **目录描述**。可信 skill 的目录描述缺省即描述；不可信 skill 的原文描述永不进目录，必须由所有者亲写目录描述才能启用。整段 ≤ 6,000 字符，超额确定性折叠；Run 开始时快照，只因库变化而变。聊天 Run 与 [[Routine]] Run 都挂目录（ADR-0370）。
_Avoid_: skill 列表（UI 词）、索引、Routine 封闭目录

**在场 skill（Skills in Context）**:
生成一个写意图时，影响过模型的 skill 版本集合：本 Run 加载过的、更早 Run 留在投影里的 `read_skill` 结果、本 Run 触发消息上点名的。所有确认卡与回执列出它，意图审计记它。不参与自动下单放行判定（钉版条件已废，ADR-0370）；不可信版本仍经[[污染]]挡自动写。由 harness 记录，模型不能省略或伪造。
_Avoid_: 已加载 skill（那是 Run 侧的溯源记录，在场 skill 是意图快照字段）、预载（Routine 钉住预载已废）

**级联撤销（Cascade Revocation）**:
所有者对一个 skill 或一个污染来源发起的「撤销并连带」：沿派生自与污染来源两条边找出所有后代 skill，各自回到不含该谱系的最近版本，回不去的停用；先预览、再一个事务落地，称一个**撤销批次**。bot 不能发起。
_Avoid_: 删除（撤销不硬删）、回滚
