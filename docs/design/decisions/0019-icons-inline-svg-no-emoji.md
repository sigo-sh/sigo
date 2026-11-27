---
id: 0019
title: 图标用内联描边 SVG，不用 emoji
group: 视觉
date: 2026-11
---

# 0019 图标用内联描边 SVG，不用 emoji

## 背景

图标风格要统一，emoji 和符号字符在各平台渲染不一致。

## 决定

图标用内联描边 SVG，不用 emoji 或符号字符。设置用标准齿轮，账号用人像圆圈。

## 理由

原 README 未单列理由。

## 被替代的旧决定

无。

## 对应检查规则

oxlint 规则 `sigo/no-emoji-icon`（SIGO-147），实现在 `tooling/design-decision-rules.mjs`，在 `.oxlintrc.json` 设为 `error`，随 `pnpm check` 的 lint 运行；坏输入与豁免的单测在 `tooling/tests/design-decision-rules.test.mjs`。检查「图标不用 emoji」：渲染层字符串和 JSX 文本里的 emoji（Extended_Pictographic，除 ©®™）与 ✓✕✗✘ 报错；注释、键帽字形（⏎ ⌘ ⇧ ⌄）不查，`emoji` / `reaction` 命名下的用户内容数据豁免。范围是 web / mobile / desktop 渲染层源码（含组件库 `ui/`），除测试和生成产物。
