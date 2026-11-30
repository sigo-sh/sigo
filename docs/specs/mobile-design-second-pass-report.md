# 移动端第二批验收报告

[SIGO-223](https://multica.sigla.pro/sigo/issues/SIGO-223) · [SIGO-216](https://multica.sigla.pro/sigo/issues/SIGO-216) · 2026-11-30

本批结果为部分通过。以下结论基于集成代码 `7057b1f4`，复用在 `05cb9dda` 和 `44153171` 跑过的部分集成检查与各子票实测。18 张有效画板参考图仍待导出，正式视觉对照完成 0/18。原生端的实际读屏与部分交互仍待补证，父票范围尚未验收完成。

## 子票复核

| 票       | 核对结果及边界                                                                                                                                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SIGO-217 | [基准矩阵](./mobile-design-second-pass-baseline.md)覆盖七张画板、18 个组合。SIGO-135 导出提交无本批参考图，217 的画布会话只有查看权限。原生标签迁移 `5c7345a2` 已合入，以[设计决策 0018](../design/decisions/0018-platform-visual-style.md)为准。                  |
| SIGO-218 | iPhone、Android 深浅 Inbox 与空态，以及 iPad 横屏共享卡和三端 Gallery 实拍覆盖时长、字阶、长标题、多行问题、无摘要、未读、五键命中区。隔离 PTY 收到 iPhone 的 `31`、Android 的 `1b`。原生树提供按钮名称及命中区证据，边界为设备实际朗读、撤权、失败及 iOS 接续态。 |
| SIGO-219 | 五键布局及最小尺寸有定向测试，真实 core 核对按键、文本、过期及 API 保留 1–9。原验收止于登录或启动，完整终端 4–9 手输与原生菜单、失败和重复发送尚缺原票实证。                                                                                                       |
| SIGO-220 | 两手机实拍观察态与旋转。拖动和旋转后探针仍为同 PID、144×24、无输入。iPhone 发送后 `410d`、93×13，转回竖屏 50×35；Android 编辑未追加字节，发送后 `410d420d`、49×41。宽度无溢出时隐藏。原票未验真实中文候选和部分 Android 键盘状态。                                 |
| SIGO-221 | 隔离双 core 实测三端断连和恢复。第二台电脑只有一张对应卡片，离线时禁用回复，恢复归回在线组；两探针 PID 和 200×120 保持不变，输入为空。iPad 保留已打开终端的最后画面。撤权清掉旧条目及断线不延迟发送还有单测覆盖。                                                  |
| SIGO-222 | iPad 深浅选中、未选中、左滑和搜索有截图与原生树，五键独立。单 Space 占 185.5/782pt，多条占 325/782pt 并可内滚，收起只留 44pt。旋转实际越过 960pt 断点并恢复选中条目。手机共享卡有深浅复验。实际读屏与多任务分屏拖动尚待验证。                                      |

## 画板状态矩阵

画板逻辑尺寸与 2× 像素尺寸见基准矩阵。每行列出当前规格所记源码 SHA-256 前缀与预期参考文件，路径相对于 `docs/design/export/`。SIGO-221 更新了离线画板，旧版本 `7c00080a0896bf46` 不能用于裁定现状。现有实现图保留设备截取尺寸。223 快速回复为 402×874，画板参考目标为 780×1688。快速回复的探测终端仅上报问题状态，尾部预览为空，截图用于证明五键和菜单布局。

| 平台    | 状态       | 主题 | 画板版本           | 参考文件                              | 实现证据                                           |
| ------- | ---------- | ---- | ------------------ | ------------------------------------- | -------------------------------------------------- |
| iOS     | Inbox 接续 | 深   | `0ab3c3ac4849876c` | `IOSInbox/handoff-true.dark.png`      | 待取图                                             |
| iOS     | Inbox 接续 | 浅   | `0ab3c3ac4849876c` | `IOSInbox/handoff-true.light.png`     | 待取图                                             |
| iOS     | Inbox 常态 | 深   | `0ab3c3ac4849876c` | `IOSInbox/handoff-false.dark.png`     | 222 `iphone-dark.png`                              |
| iOS     | Inbox 常态 | 浅   | `0ab3c3ac4849876c` | `IOSInbox/handoff-false.light.png`    | 222 `iphone-light.png`                             |
| Android | Inbox 常态 | 深   | `e92406f17ac712fa` | `AndroidInbox/default.dark.png`       | 222 `android-dark.png`                             |
| Android | Inbox 常态 | 浅   | `e92406f17ac712fa` | `AndroidInbox/default.light.png`      | 222 `android-light.png`                            |
| iOS     | 快速回复   | 深   | `4ad4b637b5a14336` | `IOSQuickReply/default.dark.png`      | 223 `native/sigo-223-iphone-quick-reply-dark.png`  |
| iOS     | 快速回复   | 浅   | `4ad4b637b5a14336` | `IOSQuickReply/default.light.png`     | 223 `native/sigo-223-iphone-quick-reply-light.png` |
| iOS     | 终端观察   | 深   | `279f87794d2a4572` | `IOSTerminal/mode-observe.dark.png`   | 220 `ios-observe-dark.png`                         |
| iOS     | 终端观察   | 浅   | `279f87794d2a4572` | `IOSTerminal/mode-observe.light.png`  | 220 `ios-observe-light.png`                        |
| iOS     | 终端接管   | 深   | `279f87794d2a4572` | `IOSTerminal/mode-control.dark.png`   | 220 `ios-control-dark.png`                         |
| iOS     | 终端接管   | 浅   | `279f87794d2a4572` | `IOSTerminal/mode-control.light.png`  | 220 `ios-control-light.png`                        |
| iOS     | 离线       | 深   | `8e2f8d6c65ea8cc7` | `IOSStateOffline/default.dark.png`    | 221 `sigo-221-iphone-offline-dark.png`             |
| iOS     | 离线       | 浅   | `8e2f8d6c65ea8cc7` | `IOSStateOffline/default.light.png`   | 221 `sigo-221-iphone-offline-light.png`            |
| iOS     | 无电脑     | 深   | `91c9fe3557f57aaa` | `IOSStateNoMachine/default.dark.png`  | 待取图                                             |
| iOS     | 无电脑     | 浅   | `91c9fe3557f57aaa` | `IOSStateNoMachine/default.light.png` | 待取图                                             |
| iPad    | 双栏       | 深   | `66a4989ade656cde` | `IPadSplit/default.dark.png`          | 222 `ipad-selected-dark.png`                       |
| iPad    | 双栏       | 浅   | `66a4989ade656cde` | `IPadSplit/default.light.png`         | 222 `ipad-selected-light.png`                      |

以上 18 行的参考图与对照结论均为待补。沿用 SIGO-135 [现有导出流程](../design/export/README.md)，使用可导出的画布会话与匹配版本。快速回复软键盘、Android 快速回复、iPad 内联回复、双栏搜索与收展、两端离线恢复是额外原生检查点，当前画板无独立状态 PNG。

### 已登记设计偏差

- SIGO-217 跟踪原生底栏与旧画板的差异、无电脑下载分享能力依赖。
- SIGO-220 跟踪视口提示的实色背景及真实列数、无溢出时隐藏。
- SIGO-221 跟踪离线分组和旧画面可见条件。首次离线终端快照留待后续。
- SIGO-222 跟踪 iPad 按本批约定采用左右 8pt、圆角 14pt，相应画板源码为 12pt、16pt。电脑 → Space 层级保留。

## 本轮集成验收

- `7057b1f4` 的快档通过格式、lint、类型、Rust、构建和双端 release bundle。Vitest 1973 项通过、14 项跳过，WebKit 的 2× DPR 方框线像素断言失败。只复跑该项时通过。完整快档与单项日志分别为 `check-integration.log`、`webkit-fonts-retry.log`。
- Node 24.16.0、Playwright 1.65.1、hc 0.1.22。`pnpm design:generate` 与 `pnpm design:check` 通过。fixture 生成 18 个原生取图项，0 个自动对照项。Web Gallery 在 `44153171` 的截图与 axe 共 165 项通过，基线和存量违规无变动。
- 审查修复后的移动端定向用例共 10 个文件、71 项通过，覆盖 Inbox 卡、快速回复、连接身份、离线分组、终端观察和 iPad 分栏。新增连接身份测试覆盖请求等待期间断开再重连、连接代次变化后的拒写和当前连接可正常发送。见 `mobile-targeted-final.log`。
- 集成构建的 Web 真实 core 定向用例 6/6 通过。覆盖快速回复字节、过期请求、撤权、失联恢复、中文组合事件、旧回执不送达、观察视口。后者探针保持同一 PID 48592、238×68、空输入。首轮在修复合入前有 4 项等待初始画面 `KEYS` 超时，复跑 trace 已保留。见 `real-core-final.log`。
- 原生复用同版本调试壳，JS 由本检出 Metro 8096 提供，本地替身账号与中继服务 8796，Web 50932，Companion 51050，core 根目录 `/tmp/sigo-accept.tsSCjR`。iPhone 17 和 iPad Pro 11 英寸 M5 均为 iOS/iPadOS 26.5，从隔离电脑生成的一次性添加设备入口成功登录。iPhone 长按打开快速回复，深浅截图与树包含五个独立按键、文本输入、完整终端及更多操作。iPad 竖屏打开条目并进入终端回复，宽屏侧栏、搜索和窄宽切换沿用 222 实测。
- iPhone 打开 200 列的真实探针终端，再将 Unicode 文本「中文」填入草稿。观察与编辑期间 PID 28052、200×120、空输入均保持一致。点「发送」后 PID 不变，尺寸变为 50×18，字节为 `e4b8ade696870d`，即 `中文\r`。证据 `native/probe-before-observe.json`、`probe-after-observe.json`、`probe-after-draft.json` 和 `probe-after-send.json`。iOS 真拼音候选和接管后旋转有 SIGO-209 记录，本轮未重跑候选。
- Android API 36 模拟器 `emulator-5582` 启动后进入 System UI 无响应，等待、尝试关闭弹窗和重启后仍被系统弹窗遮挡，应用壳已在 Metro 请求过 bundle。此次未能复跑 Android 原生路径。本批已有 218、220、221、222 的 Android 原生实拍和探针，剩余 Android 快速回复系统返回、横竖屏与软键盘的组合回归。
- 原生树能验证控件名称、选中／禁用语义等结构。iPad 宽屏内联快速回复发送、VoiceOver、TalkBack 实际焦点与朗读、真机均未验证。

本轮已停止 Metro、站点、Companion、隔离 core 和 Android 模拟器，移除本轮新增端口映射。iOS 会话已关闭并恢复浅色，既有模拟器和其他会话保留，设备锁已释放。

## 证据位置

- 217–222 汇总记录位于主检出下 `.worktrees/feat-sigo-216-integration/.scratch/ticket/SIGO-<编号>/`。各子票检出的 `.scratch/ticket/` 保有原始记录；222 与 221 的矩阵图片在各自的 `visual/` 子目录。
- 主检出 `/Users/ziyi/repos/sigo-sh/sigo/.scratch/ticket/SIGO-218/` 保有三端摘要卡实拍；SIGO-220 的原生深浅实现图在同级 `SIGO-220/visual-review/`。
- 本轮检出为 `/Users/ziyi/repos/sigo-sh/sigo/.worktrees/feat-sigo-223`，票务原始证据在检出的 `.scratch/ticket/SIGO-223/`，主检出副本为 `/Users/ziyi/repos/sigo-sh/sigo/.scratch/ticket/SIGO-223/`。
