---
board: TerminalViewport
component: apps/web/src/features/workbench/terminal-observer.tsx#TerminalObserver
---

# 终端视口

## 结构

终端卡片的主体中放一个原生滚动区域，历史和当前屏幕共用同一纵向空间，只绘制一屏 canvas。默认采用设定字号，超出部分可平移。「完整画面」固定按下时的适配比例，可再次按下以重新适配，或选「原字号」恢复。显示操作覆盖在右下方，不改变可用高度。规则见设计决策 0040。

## 变体

Desktop / Web 复用同一实现；原生手机终端不在本次范围。

## 状态

- `state`：latest / history / fit / original / fullscreen

## Props 对应

| 画板属性 | 实现                                                       |
| -------- | ---------------------------------------------------------- |
| `state`  | 终端历史、当前视口比例与全屏模式的组合状态，不是服务端字段 |

## Token

- `surface-card`：卡片底色。
- `fg`：操作文字。
- `fg-terminal`：终端文字。
- `fg-subtle`：滚动条。
- `fill-regular`：操作底色。
- `radius-control`：操作圆角。

操作使用现有 Button 的 small / secondary 规格。

## 可访问语义

滚动区域为具名 region，可聚焦；区域焦点下用原生方向键、PageUp / PageDown、Home / End 浏览，Enter 进入终端输入，Shift＋Escape 返回区域。「完整画面」按钮以 aria-pressed 指示当前选择；新输出不强制播报或抢焦点。

## 禁止

不叠加第二根历史滚动条；不因本地滚动或显示比例改变 PTY；不在滚动边界把本地操作换成程序输入；不因获得焦点打断历史阅读。
