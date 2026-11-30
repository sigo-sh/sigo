# 移动端第二批设计还原

日期：2026-11-30。大佬已确认本轮审计建议。本批收敛现有页面及 iPad 侧栏，并补齐可审阅的视觉证据；沿用 SIGO-202 已完成的主体实现。

## 已确认范围

1. 最新设计决策优先于旧画板，首页底栏沿用决策0018的系统原生方案。
2. 还原摘要卡排版、快速回复五键布局、终端横向视口指示、离线信息层级和 iPad 侧栏。
3. 撤回 SIGO-95/201 中 iPad 侧栏底色、选中内缩/圆角和 Spaces 固定45%占高三项视觉偏差；电脑→Space 导航层级继续保留。
4. 不要求从未打开过的终端在离线时可读最后画面；已打开终端断线保帧继续沿用 SIGO-207。
5. 快速回复页面常用键为1–3/⏎/esc，ADR-0007的接口1–9支持不变，4–9在完整终端输入。

## 审计依据与现状

依据 `docs/design/manifest.json`、mobile `.dc.html`/`export/*.spec.md`、`apps/mobile/src`、设计决策和已有票静态核对。移动端28条manifest记录为13已实现、10部分实现、5未开始；25张相关画板应有72张状态PNG，仓库现存0张。状态标记不能代替视觉验收。

| 范围      | 实现证据                                                  | 画板依据                           | 本批处理                             |
| --------- | --------------------------------------------------------- | ---------------------------------- | ------------------------------------ |
| Inbox排版 | inbox/inbox-rows.tsx:40、SummaryCard.tsx:138、UnreadTitle | IOSInbox:130–139、AndroidInbox:110 | 时长、字阶、字重、问题行、esc比例    |
| 快速回复  | inbox/quick-reply-view.ts:17、quick-reply.tsx:191         | IOSQuickReply:49、80               | 五键单行，完整终端可达               |
| 视口位置  | terminal-observer.tsx:793                                 | IOSTerminal:79                     | 真实横向位置与总列数                 |
| 离线信息  | inbox-screen.tsx:264、inbox-rows.tsx:253                  | IOSStateOffline:54、68             | 离线电脑分组，纠正首次离线快照承诺   |
| 无电脑CTA | account/account-screens.tsx:21                            | IOSStateNoMachine.spec.md:64       | 登记缺下载分享能力，不造链接         |
| iPad侧栏  | split/split-shell.tsx:33、home-tabs.tsx:215               | IPadSplit及manifest偏差            | sidebar底、8pt内缩/14pt圆角、最多45% |

行号为审计时定位，后续以实际符号为准。本轮未运行设备，不将代码推断写成视觉通过。

## 拆票与顺序

- stage1：基准与偏差核实，复用SIGO-135参考PNG导出链路；缺图逐行记录依赖。
- stage2：摘要卡排版、快速回复、视口指示、离线分组、iPad侧栏五票。stage只表达行为前置，不代表文件无冲突；摘要卡与iPad、Inbox与离线分组等共享文件修改应串行或隔离后统一整合，不覆盖导航迁移工作。
- stage3：同状态视觉对照及交互验收。缺有效参考图或必要设备不能宣称验收完成。

每张实现票自己补图与行为证据，最终验收负责整体验证，不把全部质量推到末票。

## 后续能力

对话数据与真实屏幕接线（ADR-0012）、窗格导航/地图、Queue、Changes、Compose、完整搜索、首次离线终端快照、无电脑下载分享均不在本批实现。沿用已有票和已登记能力缺口，本批不新建未定规格的功能票。

## 验收边界

- 深浅主题与适用平台、状态、尺寸逐行对应有效画板参考；PNG pending不能算视觉通过。复用SIGO-135/203/209成果，不新造导出系统。
- 字号、颜色、布局经token和组件库；规格/manifest随实现更新，生成物由design:generate产生。
- 保留请求身份核对、中文组合输入、断线不重放、草稿、隐式接管及真实数据降级。
- iOS/Android分别验证共享修改，iPad验证侧栏与共用组件；终端行为用隔离core、临时HOME/XDG和显式HC_SOCKET，结束停止core。
- 本地日常质量门pnpm check，相关定向验收按改动补充；收票使用tooling/ticket要求。

## 追踪票

父票：[SIGO-216](https://multica.sigla.pro/sigo/issues/SIGO-216)。SIGO-217 至 SIGO-222 的改动已进入集成分支。SIGO-223 的原生与视觉验收仍有未验证项，详见[验收报告](./mobile-design-second-pass-report.md)。

| 阶段 | 子票                                                       | 范围                                     |
| ---- | ---------------------------------------------------------- | ---------------------------------------- |
| 1    | [SIGO-217](https://multica.sigla.pro/sigo/issues/SIGO-217) | 核实第二批移动端画板基准与剩余偏差       |
| 2    | [SIGO-218](https://multica.sigla.pro/sigo/issues/SIGO-218) | 校准 iOS 与 Android Inbox 摘要卡排版     |
| 2    | [SIGO-219](https://multica.sigla.pro/sigo/issues/SIGO-219) | 还原快速回复五键布局并保留完整终端入口   |
| 2    | [SIGO-220](https://multica.sigla.pro/sigo/issues/SIGO-220) | 补齐手机终端观察态的横向视口位置提示     |
| 2    | [SIGO-221](https://multica.sigla.pro/sigo/issues/SIGO-221) | 按电脑分组展示 Inbox 失联前状态          |
| 2    | [SIGO-222](https://multica.sigla.pro/sigo/issues/SIGO-222) | 收敛 iPad 侧栏底色选中态与 Spaces 占高   |
| 3    | [SIGO-223](https://multica.sigla.pro/sigo/issues/SIGO-223) | 完成第二批移动端同状态视觉对照与交互验收 |
