---
status: accepted
date: 2026-10-30
supersedes: []
amends:
  - 0181-mobile-wallet-account-two-tier-model-aligned-with-metamask
superseded_by: []
amended_by: []
codified_in: []
---

# 0213. mobile 导出私钥允许复制到剪贴板（助记词仍不可复制）

Date: 2026-10-30

## Status

Accepted（grilling 会话定稿，大佬拍板；设计稿 `design/project/mobile-wallet-export.dc.html`，canvas version `1793317719-ffee`）。

Supersede [ADR-0181](0181-mobile-wallet-account-two-tier-model-aligned-with-metamask.md) 决策 5 的「无剪贴板复制」——**仅对单账户私钥导出**；助记词（新建展示、手抄备份、导出）维持不可复制。决策 5 其余两条（新建不以勾选代替备份、删除前抽查不豁免）不变。

## Context

ADR-0181 决策 5 否决复制，理由是剪贴板对其他 App、第三方键盘、Universal Clipboard 可读。落地后导出私钥页的实际体验：

- 私钥被切成 16 格 × 4 位十六进制、套助记词的两列网格展示，用户看不出这是一串 `0x…` 私钥。
- 私钥的用途几乎只有一个——粘贴进另一个钱包导入。不让复制就只能手抄 64 位十六进制，抄错一位就是另一个地址，且用户会转而截屏或拍照（安全层挡住截屏，挡不住另一台手机拍照），比受控的剪贴板更糟。
- 主流自托管钱包（MetaMask、Rabby、Rainbow）导出私钥都提供复制。

助记词不同：12 个英文词手抄容错高、有 BIP-39 校验词，且备份流程本身就要求抄写（手抄后抽查）；它管辖整个钱包下所有账户，泄露面比单个私钥大一个数量级。

## Decision

1. **私钥导出页提供「复制」**，助记词任何页面都不提供。
2. **复制在原生侧完成，私钥不进 JS。** JS 只传导出会话 id；原生按会话取秘密写剪贴板。会话类型不是私钥时原生直接拒绝（结构上保证助记词复制不了，不靠 UI 不放按钮）。
3. **剪贴板加固**：
   - iOS：`UIPasteboard.general.setItems(_:options:)` 带 `.localOnly: true`（不进 Universal Clipboard）与 `.expirationDate: now + 60 s`（系统到期自动清除，App 被杀也生效）。iOS 16+ 跨 App 读剪贴板会弹系统授权，是额外兜底。
   - Android：`ClipDescription.EXTRA_IS_SENSITIVE`（13+ 系统不在复制提示里回显内容、键盘不做建议）；60 s 后若剪贴板仍是本次写入的内容则 `clearPrimaryClip()`。进程被杀时清除不保证——Android 没有系统级过期，接受此残余风险。
4. **展示格式**：`0x` + 64 位小写十六进制，单块等宽文本，仍在原生截屏防护容器内渲染、不可选中。
5. **文案**：解锁后的脚注写明「复制后 60 秒自动清除」；页面不再声称「禁止复制」。

## Consequences

- 私钥会短暂（≤ 60 s）出现在系统剪贴板，期间前台的其他 App 可读（iOS 有授权弹窗）。这是为「能正确导入另一个钱包」付的代价。
- 原生金库模块新增「按会话复制」入口与私钥单块展示 view；助记词展示 view 仍只读。
- 回滚 = 移除原生复制入口与 UI 按钮，不涉及数据迁移。
