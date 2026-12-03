---
board: TerminalViewport
component: apps/web/src/features/workbench/terminal-observer.tsx#TerminalObserver
---

# 终端视口

## 结构

终端卡片的主体是一块内嵌的终端底（四周留 6、圆角 10 `radius-container`、`surface-terminal` 底，与 PaneCard 一致，决策 0055），里面放一个原生滚动区域，历史和当前屏幕共用同一纵向空间，只绘制一屏 canvas。默认采用设定字号，超出部分可平移。「完整画面」固定按下时的适配比例，可再次按下以重新适配，或选「原字号」恢复。显示操作是胶囊按钮（`surface-float` 底加 `elevation-rest` 与 0.5px `line-hair` 细环），覆盖在右下方，不改变可用高度。规则见设计决策 0040。

## 持有端的历史定位

普通输出追加历史时，视口跟随已读的历史位置。读历史时改变终端列数会触发 Host 的 `HISTORY_RESET`。Host 在新宽度下重排软换行，重新计算物理行序号，镜像清理旧缓存。视口在重排前记住首个可见非空历史行的文字片段。重排后片段在已到达的历史页中唯一匹配时，将它放回原来的视口行；未匹配、重复或片段跨新行断开时，按行高换算并保留近似的垂直阅读位置。当前协议没有跨重排的段落标识和段内字符位置，空行和重复内容也无法用行文字唯一匹配。

原生差分器用例「列数重排后原物理序号可以指向另一段文字」覆盖 12 列缩到 6 列的情况。持续跟随最新时，持有端使用原生滚动容器内的 sticky 锚点固定当前屏幕，原字号和命中区域随同一画布移动。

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
- `surface-terminal`：内嵌终端底。
- `surface-float`：操作底色。
- `elevation-rest`：操作阴影。
- `line-hair`：操作细环。
- `radius-container`：内嵌终端底圆角。

操作使用现有 Button 的 small / secondary 规格（Button 已是胶囊形）。

画板已按决策 0055 改成内嵌终端底和浮层胶囊操作，代码仍是旧外观；记在 manifest 偏差「0055 新外观未实现」（SIGO-309）。

## 可访问语义

滚动区域为具名 region，可聚焦；区域焦点下用原生方向键、PageUp / PageDown、Home / End 浏览，Enter 进入终端输入，Shift＋Escape 返回区域。「完整画面」按钮以 aria-pressed 指示当前选择；新输出不强制播报或抢焦点。

## 禁止

不叠加第二根历史滚动条；不因本地滚动或显示比例改变 PTY；不在滚动边界把本地操作换成程序输入；不因获得焦点打断历史阅读。
