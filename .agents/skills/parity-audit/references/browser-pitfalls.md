# 浏览器实操坑（ego-browser 双站审计）

runner 开浏览器前通读本文件。ego-browser 的工具用法看 `ego-browser` skill，Sigla 薄层（task space、console、`__hlTap`、截图落点）看 `sigla-browser`，这两份的内容本文件不重复。

## 脚本形状

- heredoc 里读写本地文件用 `import fs from 'node:fs'`：脚本带 top-level await，用 `require` 会崩。
- `captureScreenshot('<绝对路径>')` 必须传路径。`help()` 报 `Unknown helper` 不代表函数不存在。
- `js()` 自带超时：重试循环写在 node 侧，不要写进浏览器侧。
- ego 禁用 `Target.createTarget`，造不出干净的未登录上下文。
- 导航到 `about:blank` 后，按 URL 找 tab 会落空。`targetId` 要自己存下来。
- **同一个弹窗内的动作链必须在同一轮脚本里做完**：弹窗跨轮会自己关掉。例如「打开菜单 + 点选项」、「下单 → 弹窗取证 → 确认 → toast 密采 → API 回读」都要一轮完成。

- **别调会弹浏览器权限提示的 API**（`navigator.clipboard.readText/read`、`Notification.requestPermission`、geolocation、getUserMedia）：权限提示要人处理，ego 会判为「user has taken control」暂停整个 task space，`takeOverTaskSpace` 回来也只有 `tabs()` 能读、页面命令照样被拒（2026-10-07 [导航] 轮连丢两个 space）。读复制值改为点击前注入 hook 包住 `navigator.clipboard.writeText` + 监听 `copy` 事件，再读 toast / aria-live 文案。
- **prelude 里替换 spaceId 后先 echo 回读**：macOS `sed -i` 语法与 GNU 不同，替换静默失败会把脚本跑进旧 space（可能正被大佬接管）。

## 定位元素

- **坐标每轮重读**：Sigla 面板换单类型、出现 ✕ 清除键、出现或消失校验消息时，会整体平移 20~70px；官方右栏是独立滚动容器，点控件后会自己滚动约 157px。沿用旧坐标的症状是「点了没反应」，不会报错。
- **Sigla 交易页有内部滚动容器**（`window.scrollY` 恒为 0）：每轮开头先执行 `[...document.querySelectorAll('*')].find(e=>e.scrollTop>0).scrollTop=0`。
- **输入框按 label 或 `data-testid` 定位**（`trigger-input` / `price-input` / `size-input` / `size-percent-input`），不要按 index。同一行有两个框时，用二维最近邻定位，并回读 `document.activeElement` 确认命中的是目标框。
- **提交按钮**：Sigla 用 `[data-testid="submit-order"]`，按钮文案和 rect 都要现读。
- **同名文本容易点错**：在 Sigla 页按文本点 `Market` / `Limit`，会先命中 Positions 行内的平仓按钮。Sigla 下单页签用 `[role=tab]` + x 坐标范围限定；官方页签没有 role，用文本 + x/y 坐标范围定位。xpath 要锚定到容器（table / dialog / menu）。
- **Sigla 方向按钮**看 `aria-pressed` 区分（两个按钮文案恒定）。
- **Sigla 第三个下单页签**是裸 `<button>`（2026-10-08 实测 perps 与 spot 都叫 `Pro`，选中后显示类型名；旧称 `Conditional ▾` 已不用）。官方的第三个页签直接显示当前选中的类型名，要按「前两个页签右边那一个」定位，第一次点常常打不开，用 `for(5){click; wait(1.2); probe}`。
- **两站语义标记层级不同**：Sigla 用 Radix 的 `role=tab/option`；官方是裸 div，要用「文本 + 最小匹配元素 + rect 坐标」定位。官方 `Isolated | Nx | Unified` 那一排按钮只能用坐标点。
- **Sigla 盘口 hover 时会插入 `data-testid="order-book-hover-overlay"`**，按 `children[i]` 取行会错位。行要按 `querySelectorAll('button').length===3` 过滤，再按价格文本查找。
- **官方的小标记是没有 class 的 inline-style div**：按 rect 尺寸 + 宽松的 x 区间（±15px）遍历查找。
- **Radix 下拉连续切档**：每轮重读触发按钮的 rect，并回读 `[role=option]` 是否已出现，没出现就重试。
- **iframe 内控件**（TradingView）：页面坐标 = iframe rect + 元素在 iframe 内的 rect。画线必须用两点真 click，CDP 合成的拖拽画不出线。

- **两站 DOM 里都有 `Type a command or search` input**：是浏览器扩展 Omni 注入的（`.omni-extension` 挂 body 下、rect 0×0），不是站点代码。判「我方/官方有个死入口」前先看祖先是否在站点根节点之外。

## 输入

- **清空输入框**：`Meta+a` 在两站的受控输入框上都不生效。可靠的做法是：click → `End` → Backspace ×30 → 回读（`''` 或 `'0'` 都算已清空）→ 逐字符 `typeText` → **再回读一次**，失败最多重试 3 次。**提交前必须回读实际值**：曾因漏了这一步把 `1800` 打成 `11800800`，并真的提交了一张单。
- **多字符 `typeText(str)` 等于粘贴**（走 `Input.insertText`），会绕过逐键过滤。测逐键行为用 `for (const ch of s) { await typeText(ch); await wait(0.15) }`；粘贴路径单独测，票里写明测的是哪条路径。
- **用 JS native setter 灌值得到的结论不能直接开票**，必须用真键盘复核。
- **派生值有一帧延迟**：填完前置量后先 `wait(3)`，再触发依赖它的交互。
- **切换 Size 单位会清空 Sigla 的 Size 框**：切完要重新灌值再读。
- **切换亮 / 暗主题会清空 Sigla 下单区草稿**（Trigger / Size 清空，Price 重置为 mid；SIGLA-1120）：主题格放在面的最后做，或切完重新灌值再读（[Take 单] 2026-10-07）。

## 弹窗与浮层

- **官方确认弹窗不是 `[role=dialog]`**，容器 rect 是整屏大小。找法：取所有 `position:fixed` 且 `innerText` 含 `Confirm Order` 的元素，按面积升序取最小的那个。确认按钮的文案是 `Buy / Long` / `Sell / Short`。
- **官方弹窗按 Escape 关不掉**：在弹窗内找宽度 ≤16、y 最小的 svg（即 ✕），点它的中心；关完回读弹窗特征文本，确认真的关了。
- **浮层探针必须带 `e.checkVisibility()`**：已关闭的旧弹窗可能还留在 DOM 里。连续几次探测内容完全一致，说明是弹窗没关。
- **Sigla toast**：直连 `section[aria-live="polite"]`（`aria-label` 以 `Notifications` 开头，按前缀匹配），**按 `li` 逐条读**。整段读 `innerText` 会带出正在淡出的旧 toast。官方侧用 fixed 元素泛化扫描。
- **被遮挡的按钮**：用 `elementFromPoint` + rect 取证（这本身就是 bug 证据）；取证完可以用 JS `click()` 绕过遮挡继续审。取证和绕过是两件事，绕过了不代表没 bug。
- **一键清空类命令**（如 TradingView 的 `Remove indicators`）会把默认项一起删掉。恢复现场时要核对默认项是否已补回。
- **注入 CDP `Network.enable` / fetch hook 之后，弹窗按钮偶发「点了无请求无报错」**：先在同一帧采 `disabled`、`elementFromPoint(按钮中心)`、`pointer-events`，再用真实坐标点击和 DOM `.click()` 各试一次。换干净会话复现不出来的，不开票（[设置/显示] D-9：3 次现象，复测 3 次未复现）。
- **开关显示「已开」但功能不在**：先查是不是两个 flag（例如 Sigla 快捷下单的 ✕ 和菜单复选框写的是两个 key）。
- **官方 toast 图标与关闭键**：图标读 `alert-type` svg 的 stroke；Sigla 读 `[data-icon] svg`。泛读 toast 内第一个 svg 会读到 `Close toast` 键（[Toast] V09 误读过一次）。
- **ego 的 `front()` 不会让背景 tab 变 hidden**：`document.visibilityState` 仍是 `visible`，测不了「后台期间成交」。要测得换 CDP `Emulation.setFocusEmulationEnabled` / Page lifecycle freeze，或请真人切窗。
- **动过官方「后台通知」开关后，官方的 `notification` 订阅态不可信**：哪怕已开回、已删 LS 键，也要 reload 后再测被动成交。不 reload 会把「官方弹 toast」误测成「官方不弹」（[Toast] N01 首测就错在这里）。

## 视口

- **`Emulation.clearDeviceMetricsOverride` 不会恢复原视口**。多视口格跑完后，显式执行 `setDeviceMetricsOverride({width:1920,height:1170})`，并用 `pageInfo()` 回读确认。
- **覆盖视口会顺带把 dpr 压到 1**：`deviceScaleFactor` 不写时按 1 处理。字号、canvas 清晰度、图表轴这类视觉对比，先记两站 `window.devicePixelRatio`；同 dpr 才可比。我方 TV 坐标轴在 dpr=1 下缩成一半是真 bug（SIGLA-1042），不是测量口径问题。

## 钱包与登录态

- **钱包状态要走 EIP-6963 读**：`window.ethereum` 可能被其他扩展（如 OKX）占用。做法：派发 `eip6963:requestProvider` 事件，收集 announce 回来的 provider，逐个调用 `eth_accounts`。
- **抓被 UI 吞掉的钱包错误**：用 `Page.addScriptToEvaluateOnNewDocument`，在 `eip6963:announceProvider` 的 capture 阶段 patch `provider.request`，然后重新导航。hook `fetch` 抓不到钱包 RPC（SIGLA-302）。
- **Enable Trading 是否成功**看提交按钮文案是否为 `Place Order`。需要签名时：agent 先把按钮点到签名请求发出（官方 = 扩展弹窗；Sigla = 手机待签请求），再交给大佬在扩展 / Sigla App 上签。
- **构造 Sigla 未登录态**（只在 Sigla 侧做）：别动登录中的 profile——Sigla Web 只剩扫码配对登录（SIGLA-1706），会话存在 IndexedDB 的配对设备会话里（`platform/auth/paired-phone/deviceSessionStore.ts`），删了要大佬拿手机重新扫码，且退出会触发撤销设备 agent。改用独立干净上下文（下文「独立 headless Playwright」或新 task space）开 Sigla 取未登录态。官方侧恢复登录要重新签名，同样不要删。
- **持久化差异用 localStorage key 对拍**：比反复 reload 更快，也更硬。
- **读 localStorage / sessionStorage / IndexedDB 必须在浏览器侧先打码**：key 名或值匹配 `/private|secret|mnemonic|seed|priv/i` 的字段只输出 key 名 + 长度，**禁止把原文 dump 进工具结果**。官方 `hyperliquid_agent_*`、我方 IndexedDB `sigla/agent-keys` 里都是 agent 私钥明文，整表 dump 会把私钥写进会话转录（[盘口回填] 2026-10-07 摸底 LS 时泄露过一次官方 testnet agent key，事后只能在官方重新 Enable Trading 轮换）。

## 限流（HL REST 每 IP 1200 weight/min）

SIGLA-364 已 Done。预检阶段 429 已归零时，本节只备查；一旦 429 重新出现，按下面的做法处理：

- **限流下游的症状**：Sigla 显示 `Account summary unavailable`、行情全为 `—`、提交按钮变 spinner 且 `innerText` 为空、`Order result unknown`、盘口 22 行全空；官方显示 `Rate limited`，或假掉签（头部变成 `Connect`）。这些都不是独立 bug，**也不要因此找大佬重签**。
- **冷却**：两站都导航到 `about:blank`，静默约 210 秒。`api-ui.hyperliquid-testnet.xyz` 限流重时同样会 429。取证请求写成 `for(10) tries + wait(7~8)` 的重试。
- **读路径绕行**：用 WS `post` 方式（`wss://api-ui.hyperliquid-testnet.xyz/ws`，`{"method":"post","id":N,"request":{"type":"info","payload":{…}}}`），每次 `js()` 只发一个请求。
- **写路径腾预算**：`Network.setBlockedURLs(['*hyperliquid-testnet.xyz/info*'])` 约 75 秒，在阻断仍生效时提交。阻断期间不要 reload。
- 「官方能下单、我方不能」这类结论，必须两站都重试到成功过一次才作数。
- **WS 连接上限（testnet 每 IP 15 条）**：短时间连续 reload 我方页面，`wss://api.hyperliquid-testnet.xyz/ws` 会 101 后立即 close、0 帧，症状同限流（行情全 `—`、`Market price is currently unavailable`），改杠杆 Confirm 报 `Authoritative trading mode not ready` 且不发请求。上一轮遗留 space 的 tab 也占连接，开审前先 finish 掉。冷却：两页 `about:blank` 约 150 秒（[杠杆] 2026-10-08）。

- **spot 测「余额不足」只看按钮态，不要真提交**：HL 不拒超额 spot 卖单，会按可用余额部分成交，把 baseline 原有持仓一并卖掉（[市价单] 2026-10-07 超卖 Sell 100 PURR 吃掉 baseline 20.98 PURR，靠官方站 Buy 4 + Sell 3 才补回；最小名义额 10 USDC 让补回量只能凑整）。
- **只抓 wire 不下单（大单 / 长梯子）**：确认弹窗打开后注入 `window.fetch` hook，匹配 `/exchange` 记录 body、不放行。hook 要返回**伪造的成功回包**（`status:"ok"` + 每腿 `resting` statuses），不能返回 err：官方 Scale 100 腿分两批各 50 腿发，第一批收到 err 会中止第二批，只能拿到一半腿。测完 reload 撤 hook，并用 `/info frontendOpenOrders` 确认没有新单（[Scale] 2026-10-09 X01）。

## 清场

- 开审前快照一份 baseline，收尾时对差为零才算清场完成。只撤自己下的单。
- 破坏性入口（Close All / Cancel All，以及对非本轮自己开的仓做 Reverse / Market Close）只点到确认框为止；如果不确定它会不会直接提交，就排到审计最后、清场之前再点。
- 恢复现场本身就是一次「改得回去吗」的免费测试：只能单向走的开关就是 bug（SIGLA-222）。

- **`setDeviceMetricsOverride` 只在同一次脚本调用内有效**：脚本进程结束或 `goto` 后会掉回窗口原尺寸（实测 1908×1071）。多视口格要在同一轮脚本里「设视口 → 取证 → 截图」一次做完；收尾时「钉回 1920×1170」也只在该脚本内成立，不要当成持久状态写进清场证明。
- **撤单后 `frontendOpenOrders` 可能先回 `[]` 再回旧单**：撤单终审取两次回读，间隔 ≥ 8s，两次都为空才算撤掉。
- **Sigla 的 `/exchange` 请求 hook `fetch` / `WebSocket.send` 抓不到**（2026-10-07 限价轮，疑传输不在页面主线程）：取 Sigla wire（`t.limit.tif` / `p` / `s` / `r` / `c` / `builder`）改用 CDP `Network.enable` + `Network.requestWillBeSent` 读 `postData`。官方 hook `fetch` 照常可用。

- **Reduce Only 是两站全局持久化开关**（官方 LS `hyperliquid.reduce_only_checked`，我方 `sigla-trade-settings.reduceOnly`）：在 Market / Limit / Stop 各面共用。点击 toggle 不幂等，每次提交前先回读勾选态（[Stop 单] 2026-10-07 有一次误关后下成了非 RO 单）。
- **tooltip 残留**：先 hover A 再 hover B，B 处读到的可能还是 A 的浮层。读 tooltip 前先把鼠标移到空白处，等浮层消失再 hover 目标（[Stop 单] 把 label tooltip 误判为「不存在」）。
- **跨站交叉撤单会读到旧行**：撤官方单就在官方站撤，撤我方单就在我方站撤。交叉撤出现过 `Something went wrong canceling order`。

- **真实下单点击可能被 Claude Code auto-mode 分类器拒绝**（`[Real-World Transactions]`，2026-10-08 [Chase] 轮整批写路径因此没测）：runner 被拒后不得绕行或重试，立即回交。主线程开审前先确认本 session 已放行 testnet 写动作的点击；放行不了时，把只读格和写路径格拆成两段派活，写路径段等大佬放行后再跑。
- **ego 的 `Input.insertText` 在两站 Chase distance 框里都不落字**：粘贴路径改用 `document.execCommand('insertText', false, str)` 模拟，票里写明测的是这条路径（[Chase] 2026-10-08）。

- **szDecimals=0 的币在官方框里键入小数会被吞点**：`10.9` 变成 `109`，[TWAP] 2026-10-08 因此误提交了 109 PURR 的 TWAP（立即 Terminate）。整数币的 Size 只键整数，提交前回读实际值。
- **`twapHistory` 同一 twapId 有多条记录**（activated + terminated 等）：清场判「还在跑」时按 twapId 取 `time` 最大的一条，别把启动记录当成仍在运行。
- **官方页右栏在脚本刚切 tab / 改视口后会短暂处于窄布局**，此时下单区字段不全，读到的是缺字段的表单。每轮脚本 `openT()` 后先 sleep 2s 再读（[TP/SL] 2026-10-08）。
- **等 TP/SL 触发要把触发价贴紧 mark**：TP = mid×1.002 在 15 分钟内可能等不到（[TP/SL] 2026-10-08 我方首组未触发），×1.0004 几分钟内即触发。采触发通知要在下单前就挂好页面采样器。
- **刚加载或刚切订单类型时，footer 估值可能残留旧模式的值约 4.5 秒**（我方 Chase 首 3 帧显示 isolated 时期的强平价，SIGLA-1163）。数值格读数要连采 ≥6 帧，取稳定后的帧，首帧不单独采信。逐字符输入的驱动在样本之间要 reload 或清空后回读 `''`，否则上一样本的残留会混进下一样本（[强平价] A08 首测 `-5` 读成 555）。
- **`Network.setBlockedURLs` 拦不住已建立 / 页面 WS**（[Order Book] 2026-10-08 两站阻断后盘口照常）：造 WS 失败态改用 `Page.addScriptToEvaluateOnNewDocument` 把 `window.WebSocket` 换成「构造后立即 onerror + onclose(1006)」的假实现（只匹配 hyperliquid ws URL），reload 取证后 `Page.removeScriptToEvaluateOnNewDocument` 再 reload 恢复。线上 `window.__hlTap` 为 undefined（只在 dev 构建），抓 WS 帧同样用该注入法包 `WebSocket`。
- **官方 Number Formatting / 语言在顶栏地球图标菜单**（≈(1854,28)），不在齿轮面板；菜单 Reset 会顺手写入 `hyperliquid.locale-setting="en-US"`，等价英文，不必回滚。
- **官方列表是原位改写行，不插新节点**（[Trades] 2026-10-08）：官方 Trades 新成交到达时复用已有行 DOM，只改文本与行内 `style`。只监听 `childList` 的 MutationObserver 会得出「官方没有新行 / 没有强调」的假结论；要同时开 `characterData` + `attributes` + `subtree`，再按 wire `hash` 回读定位自己那一行。
- **拼叶子节点 innerText 会造出假分隔符**（[Funding/行情条] 2026-10-08）：取证脚本把 `children.length===0` 的叶子文本用 `' | '` 拼接，官方把绝对值与百分比渲染成两个 span（中间的 ` / ` 是文本节点，不是叶子），于是读成 `-11.251 | -18.91%`，看起来像官方用 `|`、我方用 `/`。对拍分隔符或空白时读容器的整段 `innerText`，或 dump `childNodes`（含文本节点），不要拼叶子。
- **构造我方未登录态的 localStorage 快照写回法可能被 auto-mode 分类器拒绝**（`[Irreversible Local Destruction]`，2026-10-08 [Funding/行情条] F02）：被拒后不重试、不绕行，标「有据未实测：分类器拒绝」。主线程派活前若要测未登录格，先确认本 session 已放行，否则把未登录格单列挂账。
- **runner 并发整页导航叠加 node 侧 `/info` 取 wire，会把 testnet 同 IP 1200 weight/min 打满**（2026-10-08 两轮都出现过 429）：node 侧取数串行、间隔 ≥1s，大分页（90 天 fundingHistory）单独跑；出现 429 后，我方横幅在限流解除后仍不撤（SIGLA-1197），后续格要 reload 再读。
- **官方 TradingView 图表状态的权威副本在 sessionStorage**（`hyperliquid.chart.coin.settings.v6` / `hyperliquid.study.settings.v6` / `hyperliquid.tv_coin_and_px.v6`），LS 只是页面异步回写的镜像。只把 LS 写回去再 reload，官方仍显示改动后的状态。恢复现场要 sessionStorage 和 LS 一起写回，再 reload 回读核对（[K线图表] 2026-10-08）。
- **Adjust Margin 的 `Add ▾ / Remove` 是下拉，切模式后先回读当前模式再 Confirm**：脚本以为切到了 Remove，实际仍是 Add，提交了一笔加保证金（[Positions] 2026-10-08，wire `ntli` 为正）。按 wire `ntli` 符号或弹窗 `Margin available to add/remove` 文案二次确认。
- **并行审计 space 同时开着两站 tab 时，官方 `api-ui` 桶会先被打满**：官方 `/exchange` 回 429（body `null`），toast `Rate limited`，我方同刻同动作可能成功，别判成功能差异；开审前 `ListAgents` / ego `spaces()` 看有无并行 space（[Positions] 2026-10-08）。
- **账户共享时 fixture 两站都会出现**：Open Orders 这类表，只读对拍用同一批单同刻双读；改单 / 撤单各站只动本站下的单（按 ledger 的站别），否则读到旧行。测改单失败格（ALO 穿价、<$10）前多备一张 fixture，HL 会撤掉原单（[Open Orders] 2026-10-09）。
- **我方 TP/SL 勾选态（`sigla-trade-settings.attachedTpslEnabled`）是持久化的**：下过一张带 TP/SL 的单后，下一张普通单点 Place Order 会被 `Enter at least one take-profit or stop-loss value` 拦住、无弹窗无 toast。造 fixture 时每单前回读勾选态（[Open Orders] 2026-10-09 补测）。
- **P-2 限流采样要排除本轮自身残留**：同一 runner 刚做完写动作与 node 侧 `/info` 回读后，即便冷却 210s 独占采样，我方仍可能出现大量 429（46 条 / 37×429）；再冷却 150s 单 tab 复采变成 11 条 / 0×429。下结论前至少采两窗，两窗矛盾就记存疑，不开回归票（[Open Orders] 2026-10-09）。
- **视口覆盖会跨脚本残留**：`Emulation.setDeviceMetricsOverride` 设的 1000 / 740px 在下一轮脚本里仍生效，表格会落到卡片布局甚至整块消失，被误读成「数据没出」。每轮脚本开头显式钉 1920×1170 并回读 `innerWidth`（[Balances/历史表] 2026-10-09）。
- **历史表默认值先清 LS 再对读**：Trade History 的 Aggregate、Balances 的 Hide Small Balances 这类开关两站都持久化，旧会话改过的值会盖掉默认值。测「默认是什么」前先快照并删除对应 key（官方 `hyperliquid.aggregate_fills_by_time` / `hyperliquid.hide_small_balances`，我方 `sigla-account-activity-preferences-v1.tables.*`），测完写回（[Balances/历史表] 2026-10-09）。
- **官方 tab 在后台时，账户摘要卡和 mark 会冻结**：同刻双读前先 `Page.bringToFront` 切到该 tab，只记前台读数（[Account Summary] 2026-10-09）。
- **Account Type 切换要等 master 钱包签名**（MetaMask 弹窗在浏览器窗口外，runner 看不到）。签名期间页面会重建，之前注入的 fetch hook 和 toast 观察器都会丢。切换前用 `Page.addScriptToEvaluateOnNewDocument` 注入，并在签名完成后重新挂一次；否则 toast 和 wire 都采不到。另外，官方切 PM 被 HL 拒时不会弹扩展（[Account Summary] 2026-10-09）。
- **点官方「加 token / 加网络」类图标前，钱包钩子要拦全部写方法**：官方 spot 头部 Contract 旁的 add-token 图标会先调 `wallet_switchEthereumChain {chainId:"0x3e6"}` 再调 `wallet_watchAsset`。只拦 `wallet_watchAsset` 时，切链请求会透传给 MetaMask，可能把钱包切到 HyperEVM testnet（998），而弹窗在浏览器窗口外 runner 看不到。点之前对所有 EIP-6963 provider 的 `request` 包一层，拦下 `wallet_switchEthereumChain` / `wallet_addEthereumChain` / `wallet_watchAsset` 并只记参数（[Spot] 2026-10-09）。
- **spot 零成交 swap 不是 bug 信号**：testnet USDC→USDT 在 FrontendMarket ±1% 下两站都零成交（toast `Slippage is too high…`）。要造 swap 成交用 USDC→USDZZ（[Spot] 2026-10-09）。
- **官方 Portfolio 的 userFees 拦不住**：用 `Fetch.fulfillRequest` 拦 `/info` 的 `type=userFees`，官方卡片照样出数（userFees 不走页面里可拦截的那条 /info 路径），所以官方 userFees 失败态测不了，`portfolio` 能拦。测失败态前先用正对照确认拦截真的生效：卡片变了才算（[Portfolio/顶栏] 2026-10-09）。
- **官方 Portfolio scope / 时间窗也持久化**：`hyperliquid.portfolio_type`（`all` / `perps`）与 `hyperliquid.portfolio_summary_time_range`（`month` / `week` …）。测默认值前先快照再删，测完写回（[Portfolio/顶栏] 2026-10-09）。
- **ego `snapshot` 默认只取视口内的 DOM**：弹窗里要滚动才能看到的控件（我方 Trade settings ▸ Interface 底部的 Number formatting）会被漏掉，于是得出「我方没有该设置」的假结论。枚举弹窗或长面板时，用 `snapshot({scope:"full_page"})`，或者直接读弹窗容器的整段 `innerText`（[Portfolio/图表] 2026-10-09 G07 首测误判）。
- **官方 Portfolio 图表最左边约 60px 不触发 hover**：取首点 tooltip 要往右内缩约 70px，这时命中的通常是第 2~3 个点。对首点就用 wire 值，不要把它当成官方首点和我方 index 0 不一致（[Portfolio/图表] 2026-10-09）。
- **官方 `/trade/PURR` 是 PURR-USD hyperp（永续），不是现货**：直接在该页下单带杠杆 / 强平价。官方 spot 要从市场选择器 Spot 分类选 `PURR/USDC`，URL 为 `/trade/PURR/USDC`（无杠杆按钮、确认弹窗无 Liquidation Price）（[Portfolio/表格] 2026-10-09）。
- **官方 Portfolio 内嵌 Interest / Deposits and Withdrawals 拦不住**：数据随 `type=portfolio` 聚合下发（同 userFees），按 `userBorrowLendInterest` / `userNonFundingLedgerUpdates` 单拦零命中。构造空态 / 失败态改去 View All 独立页 `/borrowLendInterest/<addr>`、`/transferHistory/<addr>`，那里是单独 `/info` 请求（[Portfolio/表格] 2026-10-09）。
- **fixture 切过的逐币配置要还原**：为开 isolated 仓在官方切了某币 Cross→Isolated，清场时要切回并用 `activeAssetData(coin)` 回读；ledger-own.md 记下切前的模式与倍数（[Portfolio/表格] 2026-10-09 SOL 被留在 isolated）。
- **runner 回交文件要逐段落盘、主线程中途查**：首个 runner 跑 67 分钟后声称已写回交，磁盘上没有文件，摘要还自相矛盾，只能整轮作废（[Portfolio/动作] 2026-10-09）。brief 写明「每段写完 `wc -l` 回读」，主线程每 15~30 分钟 `wc -l` 一次。
- **给已结束的 runner 发 SendMessage 会把它唤醒**：同面另派新 runner 后，别再给旧 runner 发消息，否则两只 runner 共用一个 space、抢写同一文件，互把对方产出当幻觉覆盖（[Portfolio/动作] 2026-10-09）。换 runner 前先 TaskStop 旧的。
- **官方资金弹窗 Escape 关不掉，连开会层层堆叠**：Swap / EVM / Account Type / Send 四个弹窗都要点 ✕，Account Type 连点遮罩也不关；脚本切弹窗前先关上一个并回读（[Portfolio/动作] 2026-10-09）。
- **未登录态快照必须先写盘再删 key**：ego 每次调用是新 Node 进程，内存变量不跨调用；runner 把快照只存在变量里，删 key 后无法写回，只能走 Connect wallet 重连，结果我方掉了 Enable Trading（`Place Order` → `Enable Trading`），要大佬重签（[Portfolio/动作] 2026-10-09 E10）。快照 `JSON` 写到台账目录文件，写回从文件读。
- **官方 agent 未就绪时，弹窗提交位被 `Establish Connection` 顶替**：官方顶栏仍显示地址，但交易页提交钮是 `Enable Trading`，Portfolio / Vaults / Staking / Earn / Sub-Accounts / Points / Referrals 的主钮全部换成 `Establish Connection`（点了会弹签名），Stake / Transfer / Unstake / Create Vault / Create Sub-Account 的弹窗字段读不到，连顶栏青色 Deposit 也不显示（2026-10-09-precheck1；2026-10-10 签完 Enable Trading 后以上全部恢复，点验证人行也从「无反应」变为开 Stake 弹窗）。testnet HLP 地址是 `0xa15099a30bbf2e68942d6f4c43d70d04faeab0a0`，凭记忆拼的地址会渲染空页，要从 `/vaults` 列表点进去取。枚举官方弹窗字段之前，先确认官方 `/trade/ETH` 提交钮是 `Place Order`；不是的话先请大佬签名，否则这些格只能记「未实测」。
- **官方 `Enable Trading` 可能只是瞬时态**：整页 goto 后提交钮读到 `Enable Trading` 且持续数分钟不自恢复，reload 后即回 `Place Order`、不需签名；此时点它弹的是 `Deposit USDC from Arbitrum` 而非 `Establish Connection`。判掉签前先 reload 等 15s 复读两次，仍是才停下要签名。`/info extraAgents` 不列官方无名 agent，不能用来判官方掉签（[Chase] 2026-10-09）。
- **vault 详情底部表格数据全走 WS**：拦 `/info` 返回 500 两站零命中（正对照 hit=0），失败态要用 WebSocket 假实现造（见 Order Book 那条），不要据「拦了没变化」下结论（[Vaults/表格] 2026-10-09）。
- **runner 并发写 `out/` 时主线程的 until 轮询脚本会被 zsh 的 `wc` 空文件报错提前打断**：等待条件写成 `[ -f f ] && [ "$(wc -l < f)" -gt N ]`，并给上限计数，别用 `$(wc -l < f)` 直接比较不存在的文件（[Vaults] 2026-10-09）。
- **官方整页 goto 后提交钮可能长时间显示 `Enable Trading`，其实没掉签**：2026-10-09 [Chase] 轮持续了约 6 分钟，`Available to Trade` 显示 `Loading…`，此时点 `Enable Trading` 弹出的是 `Deposit USDC from Arbitrum`，不是 `Establish Connection`。再 goto / reload 一次等约 15s 就恢复成 `Place Order`。判掉签前先 reload 两次；`/info extraAgents` 里没有官方无名 agent 也不能单独作判据，因为当时官方照样能下单。
- **多币批量下单脚本必须强校验币种与 Size**：[Chase] B05 首版脚本换币失败，没发现，接着在 ETH 上连续提交了多笔 Chase（含 6.5 ETH，名义约 $16k）并成交；另一次 Size 框残留拼接成 `300300300300` 进了确认框。每次提交前同一轮脚本内回读头部 coin = 目标币、Size = 预期值，不符就抛错中止。
- **恢复 localStorage 只改自己动过的字段（read-modify-write），不要整份旧快照覆盖回去**：同一浏览器里写线 session 会在测试期间改同一个 key 的其他字段。[Staking/验证人] 2026-10-09 V25 拿 3 分钟前的 `sigla-trade-settings` 整份写回，写回前读到的当前值已经与快照不同，可能回滚了写线改过的 orderType / tif / reduceOnly。快照文件也只记被改字段的原值。
- **「先写盘再改」的快照文件同样要打码**：整份 dump 官方 LS 会把 `hyperliquid_agent_<addr>` 的 privateKey 明文落进 restore-*.json（[Staking/验证人] 2026-10-09 V25，事后由主线程打码）。不需要恢复的 key 别进快照；必须进的按 `/private|secret|mnemonic|seed|priv/i` 只记 key 名 + 长度。
- **我方 Number Formatting 的 UI 入口 runner 找不到时，改 LS `sigla-trade-settings.state.numberFormat` + reload**（只改该字段，测完改回）。[Staking/记录] R22 首测只翻了 `/settings` 和地球仪菜单，误记「我方无此设置」。

- **testnet vault 锁定期实际约 20s**（`vaultDetails` 带 `user` 的 `followerState.lockupUntil` = 入账 +20s），UI 两站仍写 `1 day` / `4 days`。要测「锁定期内 Withdraw」必须在存入后 20s 内同一脚本里完成；反过来想取回本轮存款也不必等 1 天（[Vaults/存取] 2026-10-09）。
- **我方表格列头排序按钮只占文字宽度，按单元格中心坐标点会落在按钮外**，造出「列头点了没反应」的假静默。点我方列头用 `button[aria-label="Sort by <列名>"]` 的 `.click()`，并用一列已知可排的列做正对照（[Earn/列表] 2026-10-09 P13 首测误判）。
- **对已加载页面补注 WebSocket 包装 hook 可能把我方页面卡在 loading**（[Earn/列表] 2026-10-09：旧 tab 注入后恒 `Loading supply assets…`，新 tab 首屏前注入则正常）。hook 一律在首屏前 `addScriptToEvaluateOnNewDocument`，卡住就换新 tab，不计差异。
- **LS 进场快照必须是脚本的第一步，早于任何点击**：快照前切过一次时间窗，快照里就是被污染的值，写回时无法区分「原值」和「原本不存在」（[Leaderboard] 2026-10-09 官方 `hyperliquid.time_range` 进场值丢失，只能按首读到的 30D 写回 `"month"`）。快照要同时记 `key in localStorage` 布尔，原本不存在的 key 收尾要 `removeItem`，不是写默认值。
- **读线与写线并行时，同 origin 的 LS 是共用的**：删登录 key 构造未登录态会把写线的 tab 一起登出；改官方全局偏好（如 `hyperliquid.time_range`，Portfolio 也读）会影响写线正在看的页。读线只改本面专属 key，并在收尾写回（[Leaderboard] 2026-10-09 X06 因此挂账）。
- **读面的未登录 / 失败态 / 视口扫描用独立 headless Playwright 做**：`require('/Users/leen/repos/edgex/sigla/node_modules/playwright')` 起干净 chromium，两站同条件，零登录、不碰 ego profile 与写线的 LS；失败态用 `page.route` 拦 `/info` 指定 `type`。只适用于内容与账户无关的面（[Outcomes/列表] 2026-10-09 X01 / X02 / 搜索 / 视口全在此做）。脚本里别把变量命名成 `URL`（遮蔽全局，`new URL()` 崩）。
- **官方 `/outcomes` 整张卡可点**：脚本为聚焦页面点卡片区空白会整页跳进 `/trade/…`，空白点用左外边距（x≈120）。官方 Deployer 下拉 Esc 关不掉且列表可滚：点选项前 `scrollIntoView` 再重读 rect，`elementFromPoint` 校验命中文本，否则点穿到卡片。我方 Deployer 是 Radix Select：`scrollIntoView` 会关掉它，用键盘 typeahead；`aa` / `zz` 这类是其他选项前缀的名字用 `Home` + `ArrowDown ×N`（[Outcomes/列表] 2026-10-09）。
- **会到期的市场别当等待锚点**：outcome 实例跑矩阵途中会两站同时下架，`waitForSelector` 某张具体卡会 40s 超时；改等通用文本（如 `24h Volume`）出现（[Outcomes/列表] 2026-10-09）。

- **写动作脚本里的「切方向 / 切开关」必须先读后切、切后再读、与预期不符就抛错**：toggle 不幂等，弹窗可能保留上次状态（我方 Transfer 成功关闭后不复位方向，SIGLA-1370）。[Staking/动作] 2026-10-09 S4 脚本无条件翻转方向，把「Staking→Spot 0.05」提成了「Spot→Staking 1.516736 HYPE」并被签上链，只能再签一笔纠回。提交前同一轮脚本内回读方向文案 + 金额 + `__sigLog` 里的 primaryType / wei，三者都对才请人签。
- **master 钱包直签的写动作（staking / Link / vault 等 user-signed）每批都要停下请人签**：官方 = MetaMask 弹窗在浏览器窗口外；Sigla = 手机待签请求，在 Sigla App 上确认（SIGLA-1706 后 Web 无浏览器内 master 签名器，`__sigLog` 类 EIP-6963 钩子只对官方侧有效）。签前在页面里装好 window 级采样器（`__sigLog` 包 EIP-6963 provider.request 只记不拦、`__toastLog`、按钮态只记变化），签后读日志即可补齐提交层，不必守着签名时刻；`__btnLog` 不设上限会在长等待中被截断。同站两个动作串行（官方签名中弹窗锁定）。拒签路径用钩子抛 `{code:4001}` 测，不必真人拒。
- **抓 /exchange 回包用独立 CDP 轮询进程写 jsonl**，停它时别用 `pkill -f "ego-browser nodejs"`（会误杀同机并行线的 ego 脚本），记下 pid 精确 kill（[Staking/动作] 2026-10-09）。
- **官方 `/info userFees` 能用 `Fetch.fulfillRequest` 改写**（与 userFees 「failRequest 拦不住」那条不同）：造 stakingLink requested / 已链接态前先删官方 `REACT_QUERY_OFFLINE_CACHE`，否则回放旧缓存让伪造无效（[Staking/Link] 2026-10-09）。
- **真写被 auto-mode 分类器拒时（`Unrequested Commit in a Connected App`）**：不重试、不绕行；改 Fetch 域暂停 `/exchange` + 页内 fetch hook 只抓载荷并回假包（永不放行），再用 `Fetch.fulfillRequest` 伪造 `/info borrowLendUserState` 造有抵押 / 有债态，两站同一伪造体可比。给 `/earn` 包 eip6963 provider.request 会让钱包掉连，只用 fetch hook。载荷对拍可得，真实 HL 拒因与回显时序只能记「有据未实测」（[Earn/供应] 2026-10-09）。
- **testnet Recurring priceBinary（23276~23280）盘口常年全空**：造不出成交，写动作改用 `ae:federal-reserve-september-2026-rate-decision-*`（outcome 11548/11549/11550）有双边深度；官方直接 goto `-decrease-yes` 会重定向到 `/trade/HYPE`，要经头部 outcome 下拉进入（[Outcomes/交易] 2026-10-09）。
- **kill ego CLI 客户端不会停浏览器内的脚本**：ego 脚本跑在浏览器内部 node 服务，`kill <CLI pid>` 后脚本连同它挂的 `Fetch.enable` 拦截继续存活，自家 `Fetch.disable` 也只作用于自己的 CDP session。[Deposit/Withdraw] 2026-10-10 S09 的错误注入拦截器因此残留，把下一批一笔真提现拦下回了假 err。拦截 / 注入类脚本只挂在用后即关的专用 tab 上，下一笔真提交前在目标 tab 做「POST 假 body 得到 HL 真实 422」的无拦截正对照。
- **官方 app 首屏就缓存 `provider.request`**：事后 evaluate 包 EIP-6963 provider 抓不到官方的钱包请求；`Page.addScriptToEvaluateOnNewDocument` 又绑定当前 ego 进程的 CDP session，进程结束即失效。抓官方签名必须在**同一 ego 进程内**「addScript → reload → 操作」（[Deposit/Withdraw] 2026-10-10）。我方事后注入可抓到。
- **MetaMask 待签请求可能被并行 session 的弹窗夹带**：人在场批量签名时，别的 session 的 approveAgent 等请求会混进同一队列。判掉签可看 `/info extraAgents` 的 agent 地址是否变化，并按 `validUntil − 180 天`粗估授权时刻（推断值；[Deposit/Withdraw] 2026-10-10 sigla-agent 地址被换，粗估约 06:37，我方提交钮随后变 `Enable Trading`，本轮自身无 approveAgent 请求）。
- **Sigla `/earn` 页内 fetch / WebSocket 包装 hook 是盲的**：首屏前 `addScriptToEvaluateOnNewDocument` 注入也抓不到 Sigla 的 `/exchange` 与 WS 订阅（疑为 transport 缓存了原生引用），首测会误记「我方没发 /exchange」。我方写路径取证改用 CDP `Network.requestWillBeSent` / `responseReceived` / `webSocketFrameSent`；官方页 hook 正常（[Earn] 2026-10-10-earn-writes W01）。
- **人工专项真提交 borrowLend 未被分类器拦**：brief 里写明「大佬本轮明确要求 testnet 最小额真提交 + 大佬在场」并禁用拦截 / 伪造时，runner 的 Confirm 点击 19 笔全部放行（[Earn] 2026-10-10-earn-writes）；批跑轮仍按「被拒不绕行」处理。
- **人在 ego 里手点提交 = 接管 task space**：接管期间 runner 的所有 CDP 命令暂停，包括常驻脚本的 `Fetch.requestPaused` 处理——错误注入会把请求挂成断连（我方 UI 走「connection dropped / checking Hyperliquid」路径），不是 HL err 回包；采样脚本也会写满 `user has taken control` err。每次人手点后要请人交还 space 才能继续；注入类格要么由 runner 自点（请求不到 HL），要么改用页内 hook（官方可用，Sigla 页内 hook 是盲的）。（[Deposit/Withdraw] 2026-10-10-deposit-withdraw-emb）
- **邮箱登录（Privy 内嵌钱包）仅剩官方侧**：Sigla Web 已删 Privy / 邮箱登录（SIGLA-1706），下面是 2026-10-10 两站都有邮箱档时的记录，embedded 档不再有对照。不出页内签名弹窗，点提交即发出，`auth.privy.io` iframe 恒 vis=false；我方签名请求为 `POST auth.privy.io/api/v1/wallets/<id>/rpc`。「点到签名弹窗为止」在 embedded 档不成立——提交点击本身就是真提交，按真提交走分类器 / NEED-CLICK 流程。两站 Privy app 不同，同一邮箱在两站是不同地址（[Deposit/Withdraw] 2026-10-10-deposit-withdraw-emb）
- **toast / 弹窗文本观察器会把私钥打进工具输出**：官方 `/API` 的 Authorize 确认弹窗明文展示新 agent 私钥，按 innerText 采样的观察器会原样记下。有密钥展示的面，观察器先对 `0x[0-9a-f]{64}` 打码再记录 / 打印（[API Wallets] 2026-10-10 泄露一把 throwaway，已 Remove 失效）。官方 Authorize / Remove 都是「表单钮 → 确认弹窗 → 弹窗内钮」两步，弹窗内钮点下后才出 MetaMask；行内 `Remove` 是 div/span 不是 button。
