---
status: accepted
date: 2026-11-18
amends: []
supersedes: []
superseded_by: []
amended_by: []
codified_in:
  - docs/adr/README.md
---

# 0333. ADR 合入后不可改，现行规则只住活文档；闸自身要有存在性闸；依赖更新走 Renovate

Date: 2026-11-18

## Status

Accepted（2026-11-18，SIG-54 代拍板，大佬授权「按最佳实践定、不背历史包袱」）。本文用上面的 frontmatter 起头，是第一份按新格式写的 ADR；存量 ADR 的 frontmatter 由 SIG-54 的子票机械补齐。

- **修订** `docs/adr/README.md` 的「推翻旧决策不改旧文件，在旧文件标 Superseded」：改为「旧文件只准改 frontmatter，正文冻结」（§2）。README 是活文档，随本 ADR 同提交改。
- **修订** `scripts/arch-adr-citations.mjs`（ADR-0080 的 `repo-legibility-for-generic-code-review` 那一份）的判据来源：从正文里正则找 `superseded by` + `§` 作用域标记，改为读 frontmatter（§3）。

## 背景

2026-11-18 实测：

- `docs/adr` 331 个文件；128 份正文含「修订」，76 份含 `superseded`；ADR-0308 自 2026-11-16 创建后被 8 个提交改过，正文有 18 处「修订」。读一份 ADR 得不到现行口径，要顺着修订注跳读。
- 2026-11-17 一天的架构批次（SIG-44 / 47 / 49）又往 0051、0113、0188、0285、0308 的正文里追加了修订注。
- 8 组撞号（0020 / 0031 / 0040 / 0080 / 0085 / 0098 / 0103 / 0107），仓内对这 8 个号的裸 `ADR-NNNN` 引用共约 490 处、分布在约 310 个文件。
- 部分取代靠正文措辞表达（`§` 节号、「部分」二字），`arch-adr-citations` 只能用启发式判「整份死亡」，2026-11-14 曾因一行漏词误报 49 处。
- 手写计数漂移：`ARCHITECTURE.md` 写 121 份 ADR，`README.md` 写 Node ≥ 18、三个可部署单元、11 个 context；实际 Node 26.x、7 个 app、18 个 context。
- 无 Renovate / Dependabot / `pnpm audit`；只有 key-vault 的 `cargo deny` 定时跑。
- 2026-10-29 `f2bf05459` 删光 workflow 后空转约 18 天；`i18n:target-quality` 至今挂在 `scripts/ci-fixtures.mjs` 的 `PENDING` 里，无期限、无负责票。

## 决定

### 1. 角色分工

- **ADR = 为什么（历史）。** 写的是决定那一刻的上下文与取舍，合入后冻结。
- **活文档 = 现在是什么（规则）。** `ARCHITECTURE.md`、`CONTEXT-MAP.md`、各 `contexts/*/CONTEXT.md` 与 `packages/*/CONTEXT.md`、各 `AGENTS.md`（含 `CLAUDE.md` 符号链接）、`docs/agents/**`、`.agents/skills/**`。现行规则只写在这里，引 ADR 作出处。
- 0333 起每份 `accepted` ADR 在 frontmatter 写 `codified_in`（活文档路径列表），闸校验每个路径存在且正文引用了本 ADR 号。存量 ADR 由压实子票补齐。

### 2. 不可改规则

- 每份 ADR 以 YAML frontmatter 起头：

  ```yaml
  ---
  status: accepted        # proposed | accepted | superseded | deprecated
  date: 2026-11-18
  supersedes: []          # 本文整份取代的 ADR 文件名（不带 .md）
  amends: []              # 本文修订其某节的 ADR 文件名
  superseded_by: []       # 谁整份取代了本文
  amended_by: []          # 谁修订了本文
  codified_in: []         # 现行规则落在哪些活文档
  ---
  ```

- 引用写**文件名**（`0080-repo-legibility-for-generic-code-review`），不写裸号，撞号因此不歧义。
- **合入 develop 后正文逐字节不变，只有 frontmatter 可改**（存量 ADR 的关系字段要在压实时纠正，所以不再细分可变字段，靠下面的双向一致闸兜底）；不许改名、不许删除。例外：base 上 `status: proposed` 的 ADR 正文可改，直到改成 `accepted`。
- 双向一致：A 的 `supersedes` 含 B ⇔ B 的 `superseded_by` 含 A 且 B 的 `status: superseded`；`amends` / `amended_by` 同理。新 ADR 与旧 ADR 的 frontmatter 在同一提交里改。
- 「部分取代」= `amends`。不要求新 ADR 复述旧 ADR 未变的部分；读者看活文档拿现行口径。
- 机检：`scripts/adr-immutable.mjs` 进 `arch:audit` 与 lint-staged。基准取 `origin/develop`（PR）或 push 前的 SHA（develop push）；因为合法改动不会碰正文，用两点比较即可，不需要 merge-base，浅克隆够用。

### 3. 归档 = 改状态，不挪文件

- `superseded` / `deprecated` 的 ADR 原地保留，不进子目录。路径链接（仓内约 1500 处）与裸号引用全部继续可达，零迁移。
- `pnpm adr:index` 从 frontmatter 生成 `docs/adr/README.md` 的索引段（现行 / 已取代 / 已废弃三节，每行带继任者），闸校验生成物无漂移。
- `arch-adr-citations` 改读 frontmatter：引用 `superseded` / `deprecated` 的 ADR 即红（与现行为一致），撤掉 `§` / 「部分」启发式。新增：改动行里裸写 8 个撞号之一即红，要求写文件名。存量裸引用不追溯。

### 4. 不改号

撞号冻结。改号要逐处判断约 490 处裸引用指哪一份，仓外（Linear 存档、PR 评论）的引用修不回来；frontmatter 与引用写文件名之后，撞号只影响存量裸引用，代价低于改号。

### 5. 先立规矩，后压实

- 先落：frontmatter 机械补齐 + 不可改闸 + 引证闸改读 frontmatter + 生成索引。之后其它架构票若要改旧决定，只能写新 ADR 并改旧文件的 frontmatter。
- 后压实：SIG-44 至 SIG-53 全部关闭后，再逐份核定 `status`、把仍生效的结论写进活文档、补 `codified_in`。判据是代码：结论被现行代码或闸体现即仍生效；和代码冲突的列给大佬裁，不自己判。

### 6. 闸要有存在性闸

- `scripts/ci-required.mjs` 登记必须存在的 workflow 与 job（`ci.yml` 的各 job 与 `ci-ok`、`nightly.yml` 与 `nightly-ok` 等）。检查：文件存在、job 存在、聚合 job 的 `needs` 覆盖登记的 job、触发条件含 develop push / PR / schedule。进 `arch:audit`，本地 `pnpm check` 与 CI `gates` 都跑。
- `scripts/ci-fixtures.mjs` 的 `PENDING` 与 `EXCLUDED` 每条都要带负责票号与到期日；过期即红。
- workflow 被整个删掉时这道闸在 CI 里跑不了，兜底是 ADR-0308 §10 已有的「缺失不算绿」：没有 `ci.yml` run 的提交合不进 develop；本地 `pnpm check` 也会红。

### 7. 依赖更新与审计

- **Renovate**（GitHub App，免费）管 npm（含 pnpm catalog）、GitHub Actions、cargo：每周一批，按生态分组，`prConcurrentLimit` 3，避免挤占 CI。只有 devDependencies 的 patch 在 `ci-ok` 绿后自动合；其余开 PR 走常规合并。Expo SDK 管理的包（`expo`、`expo-*`、`react-native*`、`@expo/*`）关掉自动更新，随 SDK 升级走 `npx expo install --check`；`pnpm.overrides` 与 `catalog` 里钉死的版本按其注释理由逐条决定是否开放。
- **`pnpm audit`** 进单独的定时 workflow `security-audit.yml`（与 nightly 同一时段），`--audit-level=high`，红只通知，不挡部署。忽略项写在 `pnpm.auditConfig.ignoreGhsas`，每条在 `docs/agents/dependency-updates.md` 记理由与到期日。不放进 `nightly.yml`：ADR-0316 §6 让 nightly 红挡部署，外部新公告不该连带挡住修复版的发布。

### 8. 手写计数

活文档不写会漂的计数（ADR 份数、context 数、app 数、Node 主版本）；需要时指向权威源（`ls`、`package.json` 的 `engines`、`pnpm-workspace.yaml`）。`README.md` 重写为人类入口，不另开 `CONTRIBUTING.md`。

## 考虑过的选项

- **归档挪到 `docs/adr/archive/`**：约 1500 处路径链接要改写，读者靠目录判断死活，但同一信息 frontmatter 已有。否决。
- **只许整份取代、不许 `amends`**：新 ADR 要复述旧 ADR 的全部未变部分，篇幅翻倍、复述走样。否决。
- **旧文件完全不可变，状态从继任者反推**：直接打开旧文件的读者看不出它已死。否决，frontmatter 可改 + 双向一致闸。
- **改号消撞号**：见 §4。否决。
- **Dependabot**：pnpm catalog 与 monorepo 分组弱于 Renovate。否决。
- **`pnpm audit` 进 nightly**：会挡部署，见 §7。否决。

## 后果

- 存量 331 份 ADR 一次性加 frontmatter（只在文件头插入，不动正文）。
- 架构批次（SIG-44 至 SIG-53）落地期间改旧决定的成本变高：要写新 ADR，不能顺手在旧文件追加一段。这是本决定要的效果。
- `docs/adr/README.md` 的撞号表与编号约定改由生成段与本文接管。
- Renovate 每周带来一批 PR，合并与 CI 占用要有人看；首周预计积压较多，先只开 devDependencies 与 Actions，稳定后再开 dependencies。
