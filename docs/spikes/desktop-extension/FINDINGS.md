# Chrome 扩展附着 / 脱离干扰实测（SIGLA-2250，规格 §12 A5）

日期：2026-11-11。实现见 `apps/desktop/extension/src/act.ts`（`chrome.debugger` 惰性附着、动作结束 5 s 无后续即 detach）与
`apps/desktop/extension/src/router.ts`（H1 + 六种动作）。决策 ADR-0274 §6–§7；规格
[`docs/bot/desktop-node.md`](../../bot/desktop-node.md) §5.1、§12 A5。

> **环境**：macOS 26.2，真 Chromium（Playwright `launchPersistentContext`、`headless: false`，extensions 装载 `extension/dist`），
> fixture 走本机 http。探针 [`probe/a5.mjs`](./probe/a5.mjs)：用户正在用的标签里聚焦输入框、打好字、选中一段、滚到中间，
> 然后 `chrome.debugger.attach(…, "1.3")`，在附着状态下真键盘输入 + 滚轮，再 detach，逐步比页面状态。
> 不碰外网、不装真 App。

## 结论

**通过（A5 ✅）：附着与脱离不改用户页面状态，写动作可以发生在用户自己的标签里，不必限制在「Sigla」标签组。**
唯一可见变化是 Chrome 自带的「Sigla 正在调试此浏览器」提示条——ADR-0274 §7 已明确接受；且它不在页面 / CDP 可观察面里
（属浏览器 UI），本探针量不到，也不影响页面内容与输入。

| A5 项 | 结果 |
|---|---|
| 焦点（`document.hasFocus()` / `document.visibilityState`） | ✅ 附着前后与脱离后都保持 `true` / `visible` |
| 当前元素（`document.activeElement`） | ✅ 始终是用户聚焦的 `#comment`，不被抢 |
| 选区（`selectionStart/End`） | ✅ 附着与脱离都不动（4–6 原样保留） |
| 滚动位置 | ✅ 附着不动滚动（滚到哪停哪）；脱离后停在用户最后的位置，不回到顶部 |
| 页面重载 | ✅ `performance.timeOrigin` 不变：附着 / 脱离都不触发导航 |
| 标签激活态（`tab.active`） | ✅ 始终 `true`，不抢前台标签 |
| 附着期间真键盘输入 | ✅ 文字照常落进输入框（`user-…-while-attached…typying`） |
| 附着期间滚轮 | ✅ 页面照常滚动 |
| attach / detach 调用本身 | ✅ 均成功；Playwright 自带 CDP 与扩展 `chrome.debugger` 共存（SIGLA-2248 已验） |
| 「Sigla 正在调试此浏览器」提示条 | ⚠️ Chrome 自带、附着期间常驻；ADR-0274 §7 已接受。浏览器 UI 不在页面 / CDP 观察面，本探针无法截图取证 |

## 对实现的约束

- **不自动滚动**：快照不滚动页面；`act scroll` 才滚，且滚的是用户的标签——上表证明用户滚动位置不会被附着本身挪动。
- **5 s 空闲脱离**：执行器侧计时（`DEBUGGER_IDLE_MS = 5_000`，扩展单测用假时钟验「重新附着」），脱离不重载、不重置状态；
  用户若在 5 s 内继续让 bot 动作，会话复用不重复 attach。
- **不把写限制在「Sigla」组**：A5 的「不过」分支（只在 Sigla 组里写）不触发。用户已有的标签可以 `read` 后 `act`，
  资金类网站与浏览器内部页仍由 H1 双端各判一次拦住。

## 重跑

```bash
pnpm -F desktop build:extension
node docs/spikes/desktop-extension/probe/a5.mjs   # 打印逐步页面状态与 summary
```
