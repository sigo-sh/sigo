---
status: proposed # proposed | accepted | superseded | deprecated
date: YYYY-MM-DD
supersedes: [] # 本文整份取代的 ADR 文件名（不带 .md）；对方 frontmatter 同提交改 superseded_by + status: superseded
amends: [] # 本文修订其某节的 ADR 文件名；对方同提交改 amended_by
superseded_by: [] # 谁整份取代了本文
amended_by: [] # 谁修订了本文
codified_in: [] # 现行规则落在哪些活文档（仓库相对路径）；accepted 时必填，所列文件须引用本 ADR
---

# NNNN. 一句话写清决定

## Status

Proposed（谁拍板 / 哪个会话产出，落地票）。合入后正文冻结，只有上面的 frontmatter 可改（规则见 [`README.md`](./README.md)）。

## 背景

写决定那一刻的事实：现状、实测数据、约束、为什么现在要定。引用别的 ADR 写文件名，如 `[0333-adr-immutable-after-merge-living-docs-hold-current-rules](./0333-adr-immutable-after-merge-living-docs-hold-current-rules.md)`。

## 决定

编号列出决定本身。现行规则另写进 `codified_in` 所列的活文档，本文只记为什么。

## 考虑过的选项

- **选项**：为什么否决。

## 后果

- 落地后变好的、变贵的、要人盯的。
