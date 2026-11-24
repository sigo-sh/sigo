# Domain Docs

工程 skill 探索代码前怎样读 Herdbeat 的领域文档。布局：**单 context**。

## 探索前先读

- 根目录 **`GLOSSARY.md`**：产品术语。
- **`docs/domain-model.md`**：上下文图、状态归属、一致性边界和冻结术语表。决定状态放哪、跨 context 入口怎么走之前必读。
- **`docs/adr/`**：读与要改区域相关的 ADR。

`contexts/*` 是代码里的限界上下文，但共用一套产品语言，所以只有一份 `GLOSSARY.md`，不建 `GLOSSARY-MAP.md`，各 context 也不放自己的 ADR 目录。

文件不存在时**静默继续**，不要提议预先创建；`/domain-modeling` 会在术语或决策真正定下时再写。

## 结构

```
/
├── GLOSSARY.md
├── docs/
│   ├── domain-model.md
│   └── adr/
└── contexts/
```

## 用词汇表里的词

输出里提到领域概念（票标题、重构提案、假设、测试名）时，用 `GLOSSARY.md` 和 `docs/domain-model.md` 第 6 节的术语，不要换成它们明确禁用的同义词。

需要的概念不在词汇表里，说明要么在发明项目不用的语言（重新考虑），要么是真缺口（记给 `/domain-modeling`）。

## 标出 ADR 冲突

输出与现有 ADR 矛盾时明确指出，不要静默覆盖：

> _与 ADR-0002（账号与中继取代邀请码）冲突，但值得重开，因为……_
