---
id: 0053
title: 手机端 Bots：第三个标签，聊天列表
group: Bots（2026-12-03 定）
date: 2026-12-03
---

# 0053 手机端 Bots：第三个标签，聊天列表

## 背景

手机目前有 Inbox 和 Spaces 两个底部标签（[0010](./0010-sidebar-inbox-spaces.md)、[0018](./0018-platform-visual-style.md)）。Bot 在手机上的主要用法有三种：出门在外时拍板、派新任务、问进度。

## 决定

- **底部标签**改为 `Inbox / Bots / Spaces`，仍然用系统原生标签栏，首屏仍是 Inbox。
- **Bots 页是聊天列表。**
  - 每行显示头像、名字、最后一句话、时间；有事等你时显示琥珀计数。
  - 本机 Bot 离线时，这一行变灰。
  - 左滑只放静音和置顶（[0014](./0014-swipe-harmless-actions-only.md)）。
  - 右上角 `+` 用于新建 Bot。
- **Bot 会话全屏显示。**
  - 点顶部的名字胶囊，弹出主页面板。面板是 sheet，分半屏和全屏两档，内容是「任务 / 资料」（[0051](./0051-bot-home-and-sidebar.md)）。
  - 决策卡的按钮放大，方便手指点。「进入终端」进入现有的 iOS 终端页。
  - 输入框旁边有麦克风：按住说话，转写出的文字只进入输入框，不会自动发送。MVP 先用系统听写。
- **Inbox 里的 Bot 任务**
  - 提问卡直接带选项按钮，与 [0036](./0036-mobile-inbox-summary-cards.md) 一致。
  - 护栏卡和交付卡只有「查看」，进入全屏卡片页后才能批准。
  - 「逐个处理」包含 Bot 任务。
- **推送**分四类：护栏（时效性通知）、待验收、出错、提问。锁屏上只有提问能用快捷选项回复（[0013](./0013-quick-reply.md)），其他三类只能点开。
- **实时活动**显示「Bots · N 个任务进行中 · M 个等你」，点开进入 Inbox 的等你处理。
- **iPad** 同桌面：侧栏 Bots 段、会话、可收起的右栏。**Android** 的结构相同，组件按 Material 3。

## 理由

- 用聊天列表，用户不用学，最贴近 Grok 这类产品的用法。
- 高危批准只在全屏卡片页完成，保证用户看过证据才拍板。
- 语音转写不自动发送，避免噪音或识别错误直接驱动 agent 去改代码。

## 被替代的旧决定

[0010](./0010-sidebar-inbox-spaces.md) 中「手机用 Inbox / Spaces 底部标签」：改为三个标签，加入 Bots。

## 对应检查规则

待接检查：暂无，靠设计评审。画板：[`IOSBotsList`](../IOSBotsList.dc.html)（含 Android）、[`IOSBotChat`](../IOSBotChat.dc.html)、[`IOSLockScreen`](../IOSLockScreen.dc.html)（`scene=bots`）。
