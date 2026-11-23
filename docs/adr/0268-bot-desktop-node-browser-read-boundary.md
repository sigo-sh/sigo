---
status: superseded
date: 2026-11-10
supersedes: []
amends: []
superseded_by:
  - 0274-bot-desktop-node-general-executor-with-action-confirmation
amended_by: []
codified_in: []
---

# 0268. A 档边界：授权站点由 Chrome 强制、范围外直接拒，硬拦金融 / 邮箱 / 账号安全站，快照只给可见文本

Date: 2026-11-10

## Status

Superseded by [ADR-0274](./0274-bot-desktop-node-general-executor-with-action-confirmation.md)（2026-11-10，桌面节点改向通用执行器）：浏览器改为可读写、不再按站点授权；只保留资金类网站只读（H1）。

Accepted（2026-11-10，SIGLA-2229 设计会话；四个根问题大佬拍板，均取推荐项，其余按推荐代决）。所属 map：SIGLA-2213「Bot 桌面节点（你的电脑）系统设计」。

修订：

- **ADR-0261 §7**：`desktop` 包错误码清单加 `site_not_authorized` / `site_blocked` / `browser_unavailable`。
- **ADR-0263 §3**：A 档没有本机确认。站点超出授权直接拒，「允许一次」「总是允许」都不适用于 A 档；§3「总是允许」粒度表里 A 档那一行作废。B / C 档不变。

承 ADR-0256（输出恒污染、§8 托管型金融站拒绝清单的思路）、ADR-0257 §5（结果外壳与 16,000 字符上限）、ADR-0261（`desktop__browser_read` 的入参与效果档）、ADR-0262 §3（放宽只在本机）、ADR-0264 §4（扩展永不申请 `debugger` / `<all_urls>`）、ADR-0265（执行器进程形态），不改它们。术语见 `contexts/bot/CONTEXT.md`「桌面节点」「本机确认」。

依据：

- SIGLA-2216 调研（分支 `research/desktop-node-local-chrome`，`docs/research/desktop-node-local-chrome.md`）：扩展只带 `nativeMessaging` + `scripting` + `optional_host_permissions`；content script 与 `scripting.executeScript` 受 host 权限约束，站点外物理上读不到；`captureVisibleTab` 与后台标签渲染待实测。
- [`chrome.permissions.request()`](https://developer.chrome.com/docs/extensions/reference/api/permissions#method-request)：必须在扩展页面的用户手势里调用，授予后持久，直到用户或扩展收回（查阅于 2026-11-10）。
- [Match patterns](https://developer.chrome.com/docs/extensions/develop/concepts/match-patterns)：`https://*.example.com/*` 同时匹配 `example.com` 本身与其全部子域（查阅于 2026-11-10）。

## Context

- A 档让 bot 只读用户本机已登录的 Chrome（ADR-0264 §1）。站点范围与「不能写」两件事，ADR-0264 已决定交给 Chrome 的权限模型去强制，不靠我们的代码；本 ADR 定这两件事在边角上怎么判，以及页面内容怎么交给模型。
- Chrome 的站点授权只能由用户在扩展自己的页面里点出来。Electron main 的本机确认窗（ADR-0263）不在 Chrome 里，替不了这一步；就算确认窗点了允许，也还得再跳到 Chrome 里点一次，而且授予后是持久的，做不出「只这一次」。
- 只读 = 不点击、不输入，但「打开一个 URL」本身就是一次 GET，有些站点的 GET 会改状态：未读数被清、已读回执、浏览量；更危险的是 GET 型的登出、退订、邮箱确认、提币确认链接。提示注入可以把这样的链接塞给模型，让它「读一下」。
- 页面 DOM 是第三方文本，恒污染（ADR-0256 §4）。隐藏文本（`display:none`、屏幕外、`aria-hidden`）是网页注入最常见的藏法，用户看不到，模型却会读到。

## Decision

### 1. 授权站点：按 host 授权，含子域，只放 https

- 用户在桌面 App 设置里加站点，输入一个 host（如 `x.com`）。main 打开扩展的授权页，由扩展调用 `chrome.permissions.request({ origins: ["https://x.com/*", "https://*.x.com/*"] })`，用户在 Chrome 弹窗里点允许。Chrome 授予成功后，main 才把这个 host 写进本机授权（ADR-0262 §3）并上报镜像。
- 授权单位 = **host 及其全部子域**，只放 `https`。不按路径授权（Chrome 的 host 权限本身就不区分路径）。
- 本机授权与 Chrome 授权取交集：用户在 `chrome://extensions` 里收回了某站，扩展下次连上 relay 时上报现有的 host 权限，main 据此删掉对应站点；执行器每次读之前也以扩展当场的 `chrome.permissions.contains` 为准。
- 收紧（删站点）任意端可做（ADR-0262 §3）：手机或 web 上删了，main 照删，并让扩展 `chrome.permissions.remove` 收回 Chrome 授权。

### 2. 范围外直接拒，不走本机确认

- 判定点是**最终提交的顶层 URL**，不是模型给的 URL：先查入参 URL，打开后等导航落定，再查一次。跳转、重定向、页面脚本改 `location` 落到授权站点之外，都按范围外处理，**不返回任何内容**。
- 范围外回 `site_not_authorized`，附 `{ requestedUrl, finalUrl?, authorizedSites }`。描述写明：告诉用户这个站点没授权、请在这台电脑的 Sigla 设置里添加，不要换 URL 绕路。
- A 档不弹本机确认（修订 ADR-0263 §3，理由见 Context）。人不在电脑前时，A 档能做的就是已授权站点内的事。
- 只读顶层文档。跨站 iframe 本来就没有 host 权限、读不到；同站 iframe 首发也不读，省掉跨 frame 拼接与判定。
- 只接受 `https:` URL。`http:`、`file:`、`chrome:`、`chrome-extension:`、`javascript:`、`data:`、`blob:` 一律 `invalid_input`。

### 3. 硬拦站点：用户也加不进去

- 下列几类整域拒绝，设置里加不进去，执行器读之前再查一次，命中回 `site_blocked`：
  1. Sigla 自家域名；
  2. 托管型金融站：CEX、券商、银行、支付、钱包类 web app（同 ADR-0256 §8 的口径）；
  3. 邮箱：webmail 与邮件服务；
  4. 账号安全：密码管理器、身份提供方的账号 / OAuth 页（如 `accounts.google.com`、`appleid.apple.com`）。
- 理由：A 档只读，读页面本身动不了钱；危险在于这几类站点里有大量**打开即生效**的链接（提币确认、邮箱验证、OAuth 授权），以及验证码、重置链接这类不该进模型上下文的凭据。整域拒绝比逐个链接识别可靠。
- 名单分两份，取并集：
  - **平台名单**：KV `BOT_CONFIG.desktop.blockedSites`，平台维护、改动不发版，所有者 DO 在节点连上时与变更时下发给 main。
  - **内置底线**：桌面 App 打包时带一份；平台名单还没下发或拉取失败时照样生效（fail-closed 到底线，不是放行）。
- 名单按 host 后缀匹配（命中 `example.com` 即拦其全部子域）。做不到穷尽，只是尽力而为；产品文档与设置页要写明「不支持邮箱、交易所、钱包类网站」。
- 已经授权的站点后来进了名单：main 收到新名单后从本机授权里删掉它，并收回 Chrome 授权。

### 4. 只读：接受「已读」类副作用，拦危险路径

- 打开 URL 带来的未读数清零、已读回执、浏览量、最近访问记录，算 A 档可接受的副作用。接入引导与设置页写明「Bot 读过的页面，在该站点上会显示为已读」。
- 另设**危险路径清单**，命中回 `site_blocked`（附 `reason: "path"`），不打开页面：
  - 通用条目：路径段或查询里出现 `logout` / `signout` / `sign-out` / `oauth` / `authorize` / `unsubscribe` / `confirm` / `verify`（不区分大小写，按路径段匹配，不做子串）；
  - 按站点的条目：同样存在 `BOT_CONFIG.desktop.blockedPaths`，平台维护，内置底线同 §3。
- 标签页处理：每次读都新开一个**非活动**标签（`active: false`），收进名为「Sigla」的标签组，读完立即关闭；不复用、不改动用户已经打开的标签。
- content script 只做读：不调用 `click`、`focus`、`submit`，不派发任何事件，不写 `localStorage` / cookie。唯一的页面操作是 §5 的滚动。执行器↔扩展协议只定义读消息。
- 已知残余：授权站点上某个 URL 直接触发下载（`Content-Disposition: attachment`）会落一个文件到用户的下载目录。扩展不申请 `downloads` 权限，拦不住；接受，记入规格。

### 5. 滚动加载：执行器内固定策略，不给模型旋钮

- `desktop__browser_read` 的 schema 保持 `{ url, node? }`，不加滚动参数：模型可调的旋钮就是注入可操纵的旋钮。
- 页面加载落定后，扩展在这个标签里逐屏 `scrollBy`，直到满足任一条件：已滚 N 屏（缺省 5，KV 可调）、可见文本达到 §6 的字符预算、连续两屏没有新增文本、总时长到上限（缺省 15 s，KV 可调）。
- 后台标签的 `requestAnimationFrame` / `IntersectionObserver` 会被节流，虚拟列表能否滚出新内容未实测。实现 spike 测不通时，退回只读加载完成后的首屏，不为此切到前台标签打扰用户。

### 6. 快照：只给用户看得见的文本，标注来源，从头截断

- **剥掉看不见的内容**：`script` / `style` / `noscript` / `template` / `iframe`；`checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })` 为假的元素；`aria-hidden="true"` 的子树；尺寸为 0 或完全在文档之外的元素；`<meta>`、注释、`title` 属性、`alt` 之外的属性文本。保留 `alt` 和链接的 `href`（链接写成 `[文字](href)`，`href` 只留同站与 `https` 外链，`javascript:` 丢弃）。
- 剥隐藏文本只是减少注入面，**不是防线**：看得见的文本照样能注入。防线仍是 ADR-0256 §4 的恒污染（`taintSource: true`、nonce 信封、Run 打 `readUntrusted`）与「A 档只读、动钱只有一个入口」。
- **标注**：结果头部固定给 `{ requestedUrl, finalUrl, title, capturedAt, scrolledScreens }`，正文整体在 nonce 信封里；`title` 与正文一样算第三方文本，同样包信封。
- **截断**：沿用 ADR-0257 的 16,000 字符上限（KV 可调），但网页**保留头部**、截掉尾部（页面越靠上越相关，和终端「保尾」相反），外壳给 `truncated: { shownChars, totalChars }`；没有 `logPath`，不落盘留全文。
- 卡片：网页卡（ADR-0261 §8 的新 kind）显示站点、标题、抓取时间与截断标记，正文不进卡片，只进模型上下文；样式归 UI 结构票。

### 7. 错误码（加入 ADR-0261 §7 的封闭清单）

| 码 | 何时 |
|---|---|
| `site_not_authorized` | 入参或最终 URL 不在本机授权站点内（§2），附 `{ requestedUrl, finalUrl?, authorizedSites }` |
| `site_blocked` | 命中硬拦站点（§3，`reason: "site"`）或危险路径（§4，`reason: "path"`） |
| `browser_unavailable` | 节点在线，但 Chrome 没在运行或扩展没连上 relay |

- A 档不会回 `confirmation_denied` / `confirmation_timeout` / `user_away`。
- `browser_unavailable` 与 `desktop_offline` 分开：电脑在线、只是 Chrome 关着，用户的处理办法不同（打开 Chrome，而不是打开 Sigla）。按 ADR-0261 §5，它同样不改变可见集；扩展从未装过时 A 档在设置里不可授权（ADR-0264 §5），工具本就不出现。

## Consequences

- 加站点的体验是「Sigla 设置 → Chrome 弹窗点允许」两步，都在本机；人不在电脑前不能临时扩站。产品文案要讲清。
- KV `BOT_CONFIG.desktop` 新增 `blockedSites` / `blockedPaths`，所有者 DO 要能下发给节点；桌面 App 打包内置底线，二者取并集。
- 扩展 relay 协议需要：查询 / 申请 / 收回 host 权限、上报现有权限、`read(url)`（含最终 URL 回报与滚动），没有任何写消息。
- 后台标签滚动、`checkVisibility` 在后台标签上的表现，进实现 spike；测不通按 §5 退回首屏。
- ADR-0263 的「本机确认」只剩 B / C 档使用；`contexts/bot/CONTEXT.md`「本机确认」词条去掉「站点」。

## Rejected

- **范围外走本机确认、确认后跳 Chrome 授权**：两步、要人同时在 Sigla 和 Chrome 前；Chrome 授权是持久的，做不出「允许一次」，确认窗只是多一层摩擦。
- **硬拦只拦金融站（沿 ADR-0256 §8）**：邮箱里的确认 / 提币链接是 GET 即生效的能力，验证码与重置链接也不该进模型上下文；邮箱和账号安全页同样要拦。
- **不设硬拦，全凭用户授权**：用户加 Gmail 时想的是「让 bot 帮我看邮件」，不会想到注入能借此点开确认链接。
- **每站只放平台登记的可读路径**：最稳，但用户自加的站点基本不可用，A 档的价值就没了。
- **GET 副作用一律接受、不设危险路径清单**：GET 型登出 / 确认链接一点就生效，注入成本极低。
- **给模型 `scrolls` 参数**：注入可借此让 bot 在一页上反复滚，拖长占用、放大读到的注入文本；固定策略已覆盖「多看几条」。
- **读全部 frame**：同站 iframe 首发价值低，跨 frame 拼接与最终 URL 判定都要多一层，先不做。
- **不剥隐藏文本、原样给 DOM 文本**：多送一块用户看不见、只给模型看的注入面，没有收益。
