# TrueSheet spike FINDINGS（SIGLA-1445，2026-10-16）

环境：iPhone 17e simulator（iOS 26.5）· RN 0.86.3 · Expo SDK 57 · `@lodev09/react-native-true-sheet@3.11.18` · 分支 `feat/SIGLA-1445-true-sheet-spike`。gorhom 侧基线见 [`gorhom-jank-FINDINGS.md`](./gorhom-jank-FINDINGS.md)。手势全部是 agent-device 合成 pan，速度分布与真手指不同——手势结论需真机/真手复核。

## 1. 换 sheet（Switch account → Add wallet）

| 方案 | 实测 | 观感 |
| -- | -- | -- |
| gorhom（基线） | 关闭回调 682~698ms；新 sheet spring 重启 50+ 次，`onChange0` 在 +2.7s 后 | 白屏 ~0.4s + 尾段爬行近 2s |
| TrueSheet，关闭→再呈现 | `willDismiss` +30ms → `didDismiss` +544~556ms → `present()` +6~15ms → `didPresent` +1140~1393ms（3 轮） | 新 sheet 一次升起、无爬行；但旧 sheet 视觉消失后仍白屏约 0.5s（原生关闭收尾 + 新 body 懒挂载） |
| **TrueSheet，原地换内容（采用）** | 录像 10fps：点击后下一帧即为新内容，sheet 高度由原生过渡 | 无白屏、无爬行 |

⇒ `replaceSheet` 改为原地换内容（同一原生 sheet、旧 body 卸载 / 新 body 挂载，`SheetErrorBoundary` 以内容身份为 key 强制重挂）。sheet 没开 / 正在关闭时退化为 `openSheet`。

## 2. 视觉（对比 gorhom 截图）

- 把手：原生把手叠在内容上、不占布局 ⇒ 首轮标题比旧版高约 25pt。修：内容顶部让出 `SHEET_GRABBER_AREA_PX = 24`，修后标题 y 460（旧 452，差值来自下一条）。
- 🔴 **iOS 26 系统外观**：非满屏 detent 的 sheet 渲染为**悬浮卡片**——左右各内缩 8pt、底边离屏底 8pt（a11y：`UIDropShadowView` x=8 w=374，底边 836/844）。内容水平内边距视觉上由 18 变 25。满屏 detent（市场选择器）贴边。这是 `UISheetPresentationController` 在 iOS 26 的系统行为，3.11.18 无关闭开关。**大佬 2026-10-16 裁定接受（跟随系统外观）。**
- 底色：`backgroundColor` 生效，略偏冷（系统材质叠加），差异小。
- 遮罩：系统 dimming，暗度与旧版目测一致。

## 3. ADR-0148 遮挡

`DEBUG-ts9q-occ` 原样：
- 满屏（市场选择器，打开后把手下拉关）：`{"minPos":47,"flips":["true@47.9","false@67.3"],"topInset":47}` —— 满屏即 `occluding=true`，下拉离开顶边即翻回。
- 半高（Switch account）：`{"minPos":405.4,"flips":[],"topInset":47}` —— 不翻。

✅ `onPositionChange` 口径与 gorhom `animatedPosition` 一致（屏坐标，满屏 = `topInset`），`sheetCoversScreen` 不改即可用。

## 4. ADR-0144 横滑 pager 与 sheet 拖拽

市场选择器（满屏），列表区中部起 200pt/250ms 斜向 pan，角度 = 偏离垂直：

| 角度 | 5° | 20° | 30° | 34° | 40° | 45° | 50° | 60° | 80° |
| -- | -- | -- | -- | -- | -- | -- | -- | -- | -- |
| TrueSheet | 拖动 sheet 后回弹 | 同 | 同 | 同 | 同 | 同 | 同 | 同 | **翻页** |
| gorhom（AGENTS.md 记录） | 关 sheet | 关 | 关 | 死区 | 死区 | 死区 | 翻页 | 翻页 | 翻页 |

（TrueSheet 每次回弹位移 122~213pt，见遮挡探针的 8 组 flip。）

- ✅ 不再有「斜滑意外关掉 sheet」（gorhom 方案要防的那个 bug 自然消失）；`contentPanThresholds` 无对应物、可删。
- 翻页门槛从 ~50° 抬到 60°~80° 之间：50°/60° 斜滑现在拖动 sheet 而非翻页。**大佬 2026-10-16 裁定接受。**
- 列表到顶下拉：慢拖（300pt/300ms）不关、快拖（120ms）关——与 gorhom「velocity 或 distance」同型。把手下拉关闭正常。
- 列表内滚（F）：正常，sheet 不跟动。

## 5. 键盘 —— ❌ 未验证

邮箱步骤输入框已聚焦，但 a11y 树里键盘节点全在屏外（`UIKeyboardAutomatic` y=844）——该模拟器连着硬件键盘，软键盘不弹。sheet 未上抬，输入框底 726 / Continue 底 790。需在模拟器 `I/O › Keyboard › Connect Hardware Keyboard`（⌘⇧K）关掉后重测。

## 6. toast —— 未覆盖

Switch account 的复制走内联反馈（「Address copied ✓」），未触发 toast。推断：sonner 在 iOS 默认包 `FullWindowOverlay`（独立 UIWindow），应在原生 sheet 之上（开发期悬浮齿轮同理已观察到盖在 sheet 上）——**推断，未实测**。

## 7. 其他

- body 首挂偶发 JS jank（A3：didPresent 附近 349/176/300ms），来自 sheet body 自身渲染，与底座无关，另记。
- 开发期悬浮齿轮按钮盖在原生 sheet 之上（独立 window），仅 dev。

## 结论：go（2026-10-16）

核心症状（白屏 + 尾段爬行）消除；两处行为变化大佬裁定接受。**带入 SIGLA-1446 的未验项**：键盘避让（关硬件键盘后重测）、sheet 开着时 toast 层级。
