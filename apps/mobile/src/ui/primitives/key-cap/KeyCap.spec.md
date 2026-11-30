---
component: apps/mobile/src/ui/primitives/key-cap/KeyCap.tsx#KeyCap
---

# KeyCap 终端键帽

终端按键栏的单个键面：key 底色、等宽字形，按下或修饰键锁定时用 key-active 底色；IOSTerminal 的 [TerminalKeyBar](../../patterns/terminal-key-bar/TerminalKeyBar.spec.md) 消费。

## 结构

- 36 高、最小 36 宽的圆角键帽，左右内边距 6；等宽字体、键盘字号。
- 命中区经 `hitSlopFor(36)` 补足最小触达面。

## 变体

- `active=false / true`：普通态 / 按下或修饰锁定态。

## 状态

- `disabled`：置灰且不响应。
- `active`：`fill-key-active` 底并报 `selected`。

## Props 对应

无画板属性；接口用于终端按键栏和 Gallery。

## Token

- `fill-key`：普通键底
- `fill-key-active`：按下 / 锁定键底
- `fg`：字形
- `font-mono`：等宽字形

## 可访问语义

- 键面是 `button`，读屏名默认取字形，字形读不清时由 `accessibilityLabel` 覆盖（如「Ctrl 修饰键」）。
- `active` 报 `selected`，`disabled` 报 `disabled`。

## 禁止

- 不写业务动作；按键只回调，不直接发送。
- 不写字面色值。

## 偏差

无。
