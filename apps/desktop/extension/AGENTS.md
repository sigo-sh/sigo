# extension — Sigla Chrome 扩展（MV3）

壳规则见 [`apps/desktop/AGENTS.md`](../AGENTS.md)。

## `extension/`

Sigla Chrome 扩展（MV3，unpacked 开发版 ID 由 manifest `key` 钉住）：`router.ts`（浏览器四件——`tabs` / `read { tabId | url }` / `screenshot` / `act { navigate | click | type | press | scroll | select }`，外加 `tab_url` / `ref_info` / `close_run_tabs`；给 url 新开后台标签收进「Sigla」组；
**act 前用 `@sigla/execution-target/extension` 的纯函数判 H1**）、`snapshot.ts`（页面里跑的自包含快照：剥不可见、可交互元素编号 `⟦ref⟧`（角色 + 可读名）写进 `data-sigla-ref`）、`act.ts`（`chrome.debugger` 派生可信输入事件与 `Page.captureScreenshot`；惰性附着、5 s 空闲脱离）。单测伪造 `chrome.*`；
Playwright 冒烟载 unpacked 扩展（`extension/e2e/`，含真 debugger 的六种 act / 截图 / H1）
