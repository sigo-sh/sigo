# Mobile 现有页面还原设计稿

日期：2026-11-29。大佬已确认：最新设计决策优先于画板；先还原现有页面，缺失能力另列依赖。

## 追踪票

父票：[SIGO-202](https://multica.sigla.pro/sigo/issues/SIGO-202)。新票全部为 Backlog、未分配，不自动启动实现。

| 阶段 | 子票     | 范围                       |
| ---- | -------- | -------------------------- |
| 1    | SIGO-203 | 设计基准与 manifest 核实   |
| 2    | SIGO-204 | iOS / Android Inbox 摘要卡 |
| 2    | SIGO-205 | 手机终端详情页壳           |
| 2    | SIGO-208 | 欢迎页示例与布局           |
| 3    | SIGO-206 | 输入与终端按键栏           |
| 4    | SIGO-207 | 断线画面与草稿             |
| 5    | SIGO-209 | 截图与真实输入验收收口     |

## 审计依据与限制

静态核对 apps/mobile/src、docs/design/export 的 spec、画板源码、manifest 和设计决策。没有运行模拟器或真机，没有同尺寸视觉对照；字号、间距、材质、键盘遮挡和原生可访问性仍需实测。manifest 移动端共 28 条记录，16 条 implemented、5 条 partial、7 条 not-started；状态不能代替视觉验收。

## 已确认问题

| 范围     | 实现证据                                                                             | 对照依据                          | 结论                                           |
| -------- | ------------------------------------------------------------------------------------ | --------------------------------- | ---------------------------------------------- |
| Inbox    | inbox/inbox-rows.tsx 的 ListItem 与 onLongPress                                      | IOSInbox、AndroidInbox、决策 0036 | 未落地摘要卡与卡内回复键                       |
| 终端外壳 | sigo.tsx 的地址标题、Inbox/Spaces 按钮；terminal-observer.tsx 常驻地址/core/工具按钮 | IOSTerminal                       | 页面结构不同，implemented/零偏差不准确         |
| 输入     | terminal-observer.tsx 的 Card、Input、文字发送按钮                                   | IOSTerminal、决策 0015            | 未接胶囊输入栏和展开按键栏                     |
| 断线     | terminal-observer.tsx 的 !failed 卸载终端、observing 条件隐藏输入区                  | IOSStateReconnect                 | 未保留可见最后画面、时间与置灰草稿             |
| 欢迎页   | account/account-screens.tsx 的 hero/actions                                          | IOSStateEmpty                     | 缺静态示例摘要卡，演示入口没有能力支撑         |
| Spaces   | account/account-home.tsx、computer-screen.tsx                                        | IOSSpaces、IPadSplit、GLOSSARY    | 电脑列表不是 Space，已有 SIGO-201 覆盖能力补齐 |

快速回复和设置未发现足以单开票的新增结构问题；仍需截图核对，不能据此宣称一致。

## 第一批边界与顺序

1. 基准核对：落实受影响画板、状态、主题、平台、现有截图可用性和未登记偏差。复用 SIGO-135 的画板导出成果，不重复建设导出链路。
2. 页面外壳与欢迎页、Inbox 摘要卡。标题优先使用真实终端标题，没有 Space 信息时登记缺口，不编造数据。
3. 终端输入与按键栏，再处理断线保帧与草稿。共享终端文件顺序实现，避免相互覆盖。
4. 同尺寸截图对照、mobile Gallery、可访问性和隔离 core 输入验收；最终更新 manifest 与生成物。

每张实现票同时补自己的验证与偏差，不把质量全部推到末票。每次 close 前按仓库约定通过 pnpm check:full；它不覆盖原生界面，原生证据单独提交。

## 保留的既定取舍

设置页与系统听写沿用 SIGO-93；iPad 已登记取舍沿用 SIGO-95；ChatComposer 和 ChatThread 已登记取舍沿用 SIGO-142；其他设备输入提示沿用 SIGO-116，并遵守 ADR-0016 的注意即接管语义。旧画板 mode 仅描述显示状态，不恢复显式接管按钮或只读模式。

不提供无功能的对话/变更/窗格地图入口；不为还原欢迎页擅自建设可交互演示；不把读取屏幕文字等可访问能力直接删除，应收纳到合适入口。

## 后续能力与已有票

- SIGO-201（todo，依赖 SIGO-200）：手机真实 Spaces、工作树分组、标签/窗格导航与跨端更新。直接沿用，不另开相同能力票。
- SIGO-96（todo）：Android 电脑标签与首次真机验收；本批验收需核对其边界，避免重复宣称完成。
- 对话屏幕接线与数据层依 ADR-0012，复用 SIGO-142 的展示组件；变更、队列、窗格地图、Compose、完整手机搜索分别需要补齐能力与状态规格，再进入后续批次。
- 附件、独立听写、新建终端/Space、交互演示不属于本批。

## 完成判据

受影响状态逐条有深浅主题、平台和尺寸对应证据；画板 PNG 缺失时记录阻塞，不用源码推断视觉通过。保留请求有效性校验、中文组合输入、草稿、断线不自动重放和隐式接管语义。iOS/Android 实测，iPad 验证共享组件无回退；未运行范围明确标记。所有剩余偏差关联票号。
