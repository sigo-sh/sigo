---
id: 0010
title: 侧栏：Inbox 在上、Spaces 停靠底部
group: 信息结构
date: 2026-11
---

# 0010 侧栏：Inbox 在上、Spaces 停靠底部

## 背景

桌面、iPad 和手机的屏幕空间不同，信息结构要一致又要因地制宜。

## 决定

桌面和 iPad 侧栏：Inbox 在上、Spaces 停靠底部，两段同时可见、各自可折叠和滚动；Spaces 最多占 45%。「已完成」默认收成一行计数。Spaces 只列共享布局里的真实 Space，按各 Space 所在的检出归组：关联工作树的 Space 缩进在该仓库第一个主检出 Space 下，其余主检出 Space 保持顶层（[ADR-0019](../../adr/0019-worktree-space-grouping.md)，SIGO-198）；磁盘上没有 Space 的工作树不出现，由工作树入口打开或新建。手机屏幕放不下，用 Inbox / Spaces 底部标签，名字与桌面一致。

## 理由

原 README 未单列理由。

## 被替代的旧决定

无。

## 对应检查规则

待接检查：暂无自动检查，靠设计评审。
