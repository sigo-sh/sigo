# 判定规则

每条都来自一次开错票或漏票的先例，括号里是先例票号。主线程定性时逐条套用；runner 读「取证姿势」和「官方没有 / 点了没反应」两节。

## 取证姿势

- **同刻双读**：两站数值在同一轮脚本里切 tab 先后读出，这比双截图更硬，也能直接 diff。实时行情允许差一个 tick；公式性数值（PnL / 强平价 / 保证金 / 手续费 / Order Value）必须一致。
- **先找静态量当判据**：entryPx、持仓 size、杠杆、已实现 funding 这类量多次采样不变，一次对读就能定性。PnL / Position Value / Margin / ROE 这类实时派生量，要等到两边 mark 逐字相同的那一帧才能比（Positions 轮靠 `Entry 1,905.0 vs 1,904.9` 判出截断）。
- **官方派生列刷新会滞后**：连采 6~8 帧，取「两边 mark 相同、且官方刚跳变」的那一帧。单次对读会读出 0.1~0.5% 的假差异。
- **官方切买卖方向后 footer / `%` 反填滞后约 3s**：刚切 Sell 立即读会读到 Buy 口径的旧值（限价轮首测因此误判 SIGLA-216 回归）。切方向、切开关后等 ≥3s 再读，或连采到值稳定。
- **弹窗数值可能是打开瞬间的快照**：让底层数据动几拍再读。两边弹窗都冻结不动 = 对齐。
- **toast 等瞬时证据要密集连拍**，并且先采「无动作基线」：页面上常驻的 fixed 元素（包括浏览器扩展注入的）不算证据。
- **正对照**：在下「没出现」结论（toast、tooltip、浮层、空态）之前，先用**同一个嗅探器**去抓一个已知会出现的同类元素；抓到了，「没抓到」才算数。最常见的假静默来自嗅探器自己的过滤条件：Sigla toast 容器的 rect 高度是 0，带尺寸过滤的嗅探器一定抓不到。
- **交易面「下没下单」以 `/info` 回读为终审**。静默失败的证据是三件套：确认流程走完 + 密采 N 秒无浮层 + API 前后不变。
- **数据源要同时 hook `fetch` 和 `WebSocket`**，并且在首屏加载前注入。订阅名会骗人：WS 频道可能只推增量，首屏实际走 REST。
- **稳态 REST 轮询量本身也是可报的差异**：`drainEvents` 采 1 分钟，按「`type` × 状态码」计数，和官方同一时间窗对照（SIGLA-364）。

## 数值对不上时

- **先区分显示层和提交层**：footer 或 ladder 显示错，不等于单会下错。要用确认弹窗 + API 回读确认提交路径是否也错，这决定定 P0 还是 P1（SIGLA-183）。反过来，wire 全对也不能豁免显示层问题（SIGLA-187）。
- **先算差值**：差值如果正好等于一个 bucket / 一笔 fee / 一个 tick / 一次 funding，多半是取样点错位，不是公式错。
- **百分比对不上先拆分母**：mid / best bid / best ask 各算一遍。
- **差得离谱（比如 3 倍）时，先去官方的另一档参数里找**：如果官方某一档能逐字复现我方的值，就是参数错位，不是读错源（SIGLA-293：我方 = 官方 legacy 桥档）。
- **怀疑某个数值依赖了一个不该依赖的量**：两站都做 preset 扫描，把那个前置量设成 3~5 个差异大的档。官方恒定 + 我方随之变化，就能一次拿到公式（SIGLA-375、395）。
- **夹取 / 上限类数值，先用我方自己显示的上限做内部一致性检查**，比如「回填 15.49 而同屏写着 Max 7.75」。这种自相矛盾不需要官方出场就能定性（SIGLA-375）。
- **累计列先验两条内部性质**：单调不减；逐行累加 Size 能落回 Total（SIGLA-396）。
- **同一张单在同一页两处显示不一致**（footer 空、弹窗有值）：说明数据拿得到，是某条投影漏接了，AC 写「复用弹窗口径」（SIGLA-385）。注意官方同一字段在 limit 和 market 变体下口径可能不同。
- **上轮的量级错误修好了，别直接打 ✅**：剩下的可能是更隐蔽的口径差。拿输入值本身当基准去核对合计（SIGLA-183 → Scale R2）。
- **估算器吃盘口深度时，先把两站的 order book grouping 对齐**（强平价 R2 曾因 grouping 不同稳定差 13 USDC）。
- **公式类判据可以拿官方 bundle 反解**（curl 直接取 chunk）来定位公式，但要和线上实测吻合才采信；bundle 和线上不一致时，以线上为准。
- **官方显示 `--` / `N/A` 的地方我方显示 `0.00` = bug**：这是用假数据顶替语义。

## 「官方没有 / 点了没反应」类结论

- **官方控件点不开，不等于官方没有**：至少点 3 次；xpath 和坐标两条路都试；再到另一个市场类型上验证同一技法确实有效。
- **视口会翻转「字段有没有」**：任何「官方没有 X」都要再压一档视口复验（SIGLA-249）。差异只在某个视口成立时，票里写明「仅 XXXpx 下成立」。
- **布局类差异至少测两个高度差异大的视口**，并记录条目数有没有变化。否则可能把策略差异误写成样式差异（SIGLA-236）。
- **枚举官方菜单要读容器的整段 `innerText`**，不要用严格正则过滤：带千分位或单位的项会被滤掉，造出「官方少一项」的反向错票。
- **限流降级态会伪装成功能 bug**：页面处于 `Account summary unavailable`、行情全 `—`、或提交按钮 `innerText` 为空时，所有「静默 no-op」结论都不作数，先冷却再测（SIGLA-392）。
- **判「选择器有没有真的改变数据范围」**，看窗口内的派生聚合量（累计值、总计、计数），不看刻度标签（SIGLA-251）。

## 校验、默认值与常量

- **我方多出一条校验，不等于我方更严谨**：把我方每个 disable 前置条件逐条在官方摆出同样状态、点到底，看 HL 到底拒不拒（SIGLA-288：挂单闸是我方自造的）。官方如果完全没做客户端预拦，「我方提前拦」也算偏离，归 ready-for-human。
- **官方有没有客户端预校验要逐条测**，不能从一条推广到一类（post-only 穿价有本地拦截，最小 $10 名义额没有）。
- **官方预校验的证据是按钮文案**（`Not Enough Margin` / `Reduce Only Too Large`），不是 `disabled`。官方这类按钮的 `disabled` 仍是 false。
- **判断官方某个数是常量还是跟设置走**：把官方自己的设置值读出来对照。设置值 ≠ 实际发出的系数，说明是常量（SIGLA-384：官方 3% 设置下仍发 `trigger×0.92`）。
- **官方按上下文给不同默认值**（perps 和 spot 单位相反、`$` 前缀和 `USDC` 后缀）：一刀切的 AC 会把对的那一半改错。发现后 comment 进既有票，别只写进新票（SIGLA-181、209）。
- **官方文案和官方行为矛盾时**，先分清文案说的是哪条路径。
- **官方自身两处 UI 互相矛盾时**照样开票，但票里写明削弱因素，并建议归 ready-for-human（SIGLA-197、237）。
- **官方数值看着离谱，可能就是真值**（HLP 负 PnL）：先用 API 或文档验证。官方比我方多出精度或字段时，先换端点核实，别拿手头那一个端点当上限。
- **换出来的源先验证它是不是活的**：间隔 20 分钟以上多轮采样，再和同名 WS 频道逐字对比。HTTP `webData2.spotState` 是陈旧缓存（`hold` 恒为 0），官方余额口径 = `spotClearinghouseState` = WS `spotState`（SIGLA-702/703）。
- **我方费率或常量与官方文案不同时，先查协议侧真值**：官方 UI 上的数字可能只对它自己那条路由成立（提现费：我方 1.0 是真值，官方 0.2 是 CCTP 档）。
- **疑似「未翻译 / 内部 id」的字符串先查 wire**：可能是协议原样下发的，官方在渲染层做了解析。这是缺渲染器，不是缺翻译（SIGLA-277）。
- **同名 ≠ 同物**：对拍前先确认两边字段语义相同（官方 `Margin Required` ≈ 我方 `Cost`，但口径不一定一致）。

## 列表、计数、标记

- **列表面先从 wire 算出应有条数**，再做三方对账（wire 推算 / 官方实测 / 我方实测）。差额必须能用一个明确的数据类别解释（SIGLA-276：我方少了独立 outcomes 那一整类）。
- **计数和渲染分开验**：页签徽标和表格行数不一致，本身就是 bug（SIGLA-199）。
- **官方的账户态标记**（如盘口圆点）：用「分桶集合逐字命中」证明其语义（SIGLA-398）。

## 对照组

- **定性前先跑同壳另一个市场类型做对照**：它决定是「整体没做」（Feature）还是「做了但这个面被裁掉」（Bug），也能直接指向根因（SIGLA-199、200）。同壳的另一半可能更接近官方，别默认 perps 是对的（Scale：我方 spot 用的是官方口径）。
- **同一面板切方向、切开关后再读一遍**（SIGLA-215、216）。
- **退化态（未连接、无 capacity）要按行为的每一半分别验**：最容易出现的是整条 patch 一起被丢掉（SIGLA-376）。
- **构造 Sigla 未登录态**：快照 auth 相关的 localStorage key → 删除 → reload → 取证 → 原样写回（做法见 browser-pitfalls）。官方侧不要这么做。

## 资金面

- **钱到底动没动**，按这个顺序终审：① `spotClearinghouseState` 的 `total − hold` 恒等式 ② 链上 `balanceOf` ③ 最后才看 ledger。`userNonFundingLedgerUpdates` 有约 3 分钟滞后。

## 与旧票、代码对账

- **本仓 spec 和 Done 票票面里的「官方如此」不算证据**。撞上被证伪的前提，就 comment 回原票（SIGLA-73、99）。
- **同族功能面先把上一轮的票逐条当对拍格跑**，同时反验 scope：既有票被标成 `[Spot]`，实际全壳都成立的，要 comment 去掉限定；一张票里多条结论要逐条判断（SIGLA-163、210）。
- **Done 票可能被「照稿还原」冲掉**：修复 commit 仍在 develop 上，但后来的稿还原 commit 把旧形态复刻了回来。复演不符时先看对应文件的 `git log --follow`，把冲掉它的 commit 写进新票（SIGLA-261 被 bc60e97d4 冲回双卡 → SIGLA-1030）。这类情况判 🔁，不是 👻；按 ADR-0061，稿与 parity 冲突时需要人裁决。
- **金额末位截断类差异，先查展示位是否走了 `formatWireQuote`**：它的实现是 `floorToQuoteDecimals`，属于 wire 门。f12a9ed22（SIGLA-736 quote-display 迁移）把多处只读展示从 HALF_UP 换到了这个门，SIGLA-187 因此回归，见 SIGLA-1130 与 SIGLA-1093。命中后判 🔁，把冲掉修复的 commit 写进票。
- **幽灵 Done 判据**：先 `git fetch origin develop`，再 `git merge-base --is-ancestor <sha> origin/develop`（远端引用陈旧会把已修的票误判成幽灵）。`branch --contains` 会把本地 develop 也列进来（SIGLA-196）。
- **开票前跑 `git log --all -S '<字面量>'`**：差异可能已被某个未推送的 commit 修过，命中就改为 comment。
- **代码里的常量只能证明我方做了什么**，不能替代官方实测。官方口径没测出来时，票里写成开放问题，并挡住实现（SIGLA-321）。
- **Canceled 票要读 triage 结论再决定 comment 与否**：标 by design / 刻意偏离的（权威记录在该 context 的 `CONTEXT.md` 或 ADR，如 SIGLA-1103 单位切换清空、SIGLA-1106 阻断态按钮不置灰），现象再出现**不 comment、不开票**，定性表里写「已裁决不报」并引出处；只有被当成重复或误报关掉的才按「Canceled 再现」处理。
- **去重预查有保质期**：并行 session 当天可能在邻面开了同样的票。开票前、回写前都要再查一次，按 `createdAt` 拉当天的票（SIGLA-372/373/383 撞车）。
- **共享账户上表格多出来的行不一定是你的**：清场只按自己记下的 oid、价格和时间戳处理。
- **Done 票的 AC 可能被后来的 ADR 取代**：复演不符时先查是否有更晚的 ADR 改了口径（SIGLA-908「非法时长 Place Order disabled」被 ADR-0107 Addendum B3 的「默认可尝试」取代，3ee7abfe7）。被取代的判 ✅（已取代），不判 🔁，也不开票；只核新 ADR 承诺的行为是否兑现。
- **价格回填 / 子单保护价的取整方向与尾零先查 ADR-0134**：TP/SL 反算回填价与子单 `p` 都归「协议量化」门（side-aware：buy → floor / sell → ceil，回填值 = 签名值，不补展示尾零）。与官方前端方向或尾零不同属刻意口径，不报；f1b17d05d 因此取代了 SIGLA-330 #2「保留 tick 尾零」，判 ✅（已取代）（[TP/SL] 2026-10-08）。
- **批量 action 的回包条数可能少于请求条数**：HL 对 normalTpsl 父单被拒只回 1 条 status，子单根本不创建。我方若按下标逐条对账，会把「未创建」误判成 unknown（SIGLA-1148）。核对写路径反馈时，要比较 `statuses` 长度与请求条数。
- **只读价格展示差 1 位或整数位被抹，先查是否走了下单价协议门**：`formatOfficialPrice*` 底层是 `applyHlPriceRule`，「整数永远合法」只看原值，非整数的 6 位整数价会被 `precision(5)` 抹掉个位，而且先截小数位再截 sig figs 是两次舍入（163,305→163,300、10.1434737→10.144，SIGLA-1160）。派生展示值（强平价等）判 Bug，写路径不受影响（[强平价] 2026-10-08）。
- **有仓空 Size 的 footer 强平价，官方显示的是「当前限价 × 极小量」估值**，不是仓位 `liquidationPx`（随 mark 漂移，和 Size=0.0001 的读数逐位相同）。我方回显权威 `liquidationPx` 已裁决不报；SIGLA-964 规则里「官方行为」的出处已证伪（[强平价] 2026-10-08）。
- **实时面要把「刷新频率」当成一根对拍轴**：逐行对 REST 真值吻合率低、且差异全是「落后一两拍」时，别判数值错也别判竞态了事——两站 reload 前注入 WebSocket hook，数同一窗口内的帧频与订阅原文，再用独立 node 客户端直连端点排除浏览器因素。[Order Book] 2026-10-08 由此查出公开 `l2Book` 约 5.2s 才推一次、官方用 `l2` 增量通道 0.5s（SIGLA-1166），顺带抓到冗余订阅与切币不退订（SIGLA-1165）。
- **诊断脚本的过滤条件会制造「官方没有」**：枚举菜单前先读整段 `innerText`，别按「不含数字」过滤（[Order Book] G02 首测把 Number Formatting 四档都滤掉，误判官方无此设置；它在顶栏地球菜单）。
- **Done 复验读 computed 值，不读 class 名**：Tailwind 不生成不是 0.25 倍数的小数 spacing（如 `h-6.125`），class 写在 DOM 上但样式表里没有规则，computed 退化成内容高。SIGLA-245 被稿还原 commit cb1c4c2d4 改成 `h-6.125` 后宽屏行高从 24.5px 掉回 16px，单测只断言 class 名没拦住（SIGLA-1178）。复验尺寸类 AC 时用 `getComputedStyle` / `getBoundingClientRect`，并核对 `document.styleSheets` 里有无该 class 的规则（[Trades] 2026-10-08）。
- **同一面板在不同视口可能是两套渲染器**：Trades 宽屏走 `packages/widgets` 的 `RecentTradesList`，≤1000px 走 `apps/web` 的 `RecentTradesView`，一处修好不代表另一处也修好。尺寸 / 格式类格子两档视口都要测（[Trades] 2026-10-08）。
- **spot 的「价格」先核是 mid 还是 markPx**：低流动 spot 的 `markPx` 可能长期等于 `prevDayPx` 不动，而 mid 在走（PURR：mark 4.6252 vs mid 4.6024），拿 markPx 算 24h 涨跌会恒为 `0.00%`。官方 spot 收藏项、头部 Price 用 mid；同页两处价格不一致本身就可定性（SIGLA-1189，[Funding/行情条] 2026-10-08）。Done 票 AC 里写死的字段名（如 402 的「显示 markPx」）也要按市场类型重验。
- **双 Y 轴图要核两轴 0 刻度是否同高**：各轴独立 nice 外扩会让两条线的正负关系在视觉上错位，单看刻度文本发现不了。要读两轴 `0.00%` 刻度的 y 坐标（SIGLA-1199）。全零序列另测 domain 是否退化。
- **图表持久化格要先数 overlay 报错**：我方同一页面会话里只要出现过 `create overlay line failed`，周期 / 指标改动就不再落盘。有仓或有单的币看着像「持久化坏了」，无仓无单的币却正常。判持久化前先在该页静置 20s 数 console，再拿干净的币做对照组；因果要用「挂单 → 失效 → reload 干净页 → 恢复」这组探针证明（SIGLA-1204，[K线图表] 2026-10-08）。
- **Done 票里的修复 sha 可能根本不存在**：`git cat-file -e <sha>^{commit}` 失败，就不用再跑 merge-base，直接判 👻，然后核对 `origin/develop` 上的目标代码是否仍是修前形态（SIGLA-955 的 29ed934e4 不在任何 ref）。
- **`Mid` 快捷键先核取的是盘口中价还是 mark**：我方多处（Limit Close 的 `Mid`、TP/SL Market 父单参考价）用 `useMarkPrice` 顶替 mid，官方一律 (bestBid+bestAsk)/2。判法：同一帧读按钮回填值、行内 Mark 列、盘口 best bid/ask，4 次以上采样，回填值逐字等于 Mark 即可定性（SIGLA-1224、1144，[Positions] 2026-10-08）。
- **弹窗族的 Done 票要逐弹窗复演**：一次「按稿收口」commit 会同时冲掉多张 Done 票（bc60e97d4 冲 265 与 261，cb1c4c2d4 冲 541），复验时把同一弹窗族的 Done 票放在一起演，并用 `git log --all -S '<被删的逐字文案>'` 找冲掉它的 commit（[Positions] 2026-10-08 → SIGLA-1225）。
- **只读价格列要造「订单价与 mid 量级不同」的样本**：我方 Open Orders Price 列用 `formatOfficialPriceForDisplay(value, mid)`，小数位按 mid 定，官方按价格本身取 5 位有效数字。价格与 mid 同量级时两站逐字相同，看不出问题；SOL 挂 85.29（mid 107）才暴露 `85.29` vs `85.290`，改单成 84.123 后我方显示 `84.12`，吞掉真实有效位（SIGLA-1239，[Open Orders] 2026-10-09）。凡是「价格 + mid」双参的格式化入口，都按这个造样本。
- **改单失败会撤掉原单**：HL `modify` 的新单被拒（ALO 穿价、<$10）时原单已撤，两站同样「行消失」，不是我方 bug；Done 票里「失败保持编辑态」这类 AC 在该路径上不适用（SIGLA-195 复验，[Open Orders] 2026-10-09）。
- **spot fill 的 fee 币种看 `feeToken`**：spot 买单 fee 以 base token 计（PURR 买单 `feeToken=PURR`），任何把 `fee` 与 USDC 量相加减的派生（Closed PNL、净收益）都要先按成交价折成 quote。判法：余额侧 base 增量 = sz − fee 两站一致，而历史表 Closed PNL 一站是 `-fee`、一站是 `-fee×px`，即可定性（SIGLA-1242，[Balances/历史表] 2026-10-09）。
- **同一字段在交易页和 Portfolio 可能走两条投影**：Order History 状态列交易页用 `statusLabel`（细分文案），Portfolio 用 SIGLA-160 的折叠口径。复验 Portfolio 系 Done 票时，交易页同表要单独演一遍，反之亦然（SIGLA-1243）。
- **失败态 / 空态要定时连采**：我方 React Query 默认重试 3 次（退避 1 / 2 / 4s），重试期间 `isLoading` 一直为真，页面显示骨架；约 10s 后才落到 `--`。只采一次会把重试期误判成「永久卡在加载」。拦截后在 t=3 / 10 / 20 / 40 / 75s 各采一次，并记下被拦请求的次数与时间戳（[Portfolio/图表] 2026-10-09 G05 首测误判）。
- **Done 票的 AC 可能从来没达成**：修复 commit 在 origin/develop 上，目标文件之后也没被别人改回，但线上就是不符合 AC。这种情况既不是 👻 也不是 🔁，记为「❌ AC 未达（原实现即未对齐）」，写进新票正文（SIGLA-164 AC①「Y 轴格式对齐官方」→ SIGLA-1284）。
- **jojo 稿里有的结构先剥出去，再定性**：同一张卡，一部分来自稿（ADR-0061 不报），另一部分来自之前的 parity 票（按官方对齐）。先对照 `https://github.com/berthlab/berth/tree/design-legacy-final/docs/design-system/Berth/pc 下的 *.jsx` 拆开再判（新稿在 Sigla Design canvas，「稿」只认票面钉住的 artboard，读法见 `docs/agents/issue-tracker.md`「设计稿交接与读取」）。Portfolio 图表的曲线色、面积、默认 metric、headline 来自稿；轴、tooltip、网格来自 SIGLA-164（[Portfolio/图表] 2026-10-09）。
- **流水表先按 wire delta 类型做覆盖对账**：`userNonFundingLedgerUpdates` 先按 `delta.type` 计数，再数两站各 Action 的行数；我方投影常只映射一部分类型、其余 `return null` 静默丢掉，单看「有数据、能对上的行都对」会漏掉整类（SIGLA-1286：64/186 条不显示）。同时挑微额（如 0.000001）与非 USDC 资产行，专抓假零与折美元。
- **「官方内嵌表 N 行」要按页签分别数**：官方 Portfolio 内嵌 Interest 100 行、D&W 30 行 + View All，排序只在 View All 独立页有；首测把 D&W 的 30 行推广到 Interest、把独立页的排序当成内嵌表能力，都是误判（[Portfolio/表格] 2026-10-09）。
- **稿与官方同构时，「稿口径不报」不适用**：先读稿文件确认稿到底画了什么。`vault-detail.jsx`（2026-10-06）的头部卡、About tab、带 Y 轴阶梯线 + hover、component strategies 与官方逐项同构，我方偏离的是两边，照常开票；票里写明「稿也如此」，并点出与旧 Done 票裁决的冲突，建议 ready-for-human（[Vaults/详情] 2026-10-09 → SIGLA-1301）。
- **同一单元格首屏与稳态格式不同**：REST 首屏与 WS 稳态走两条投影时，连采 0~3s 能抓到前后两种格式（Liq `4,650.9` → `4,651`），这本身就能定性为格式化入口分叉，不需要再找官方口径（SIGLA-1306）。
- **翻页 / 排序后要数「实际渲染行数」是否等于分页标签**：流水表用 wire 的 `hash` 作 React key 时，协议不下发 hash 的行（staking withdrawal `finalized` 一律 `0x00…00`）会撞 key，翻页后留下陈旧行，排序也失效（`26-27 of 27` 却渲染 6 行，每点一次列头行数 +4，SIGLA-1329）。首屏行数对上不代表正确：至少翻一次页、点两次列头再数行，并检查 wire 里是否有重复的 hash / id（[Staking/记录] 2026-10-09）。
- **Scale / 梯子类腿价与官方差 1 个末位，先查 ADR-0134**：我方逐腿价走 `roundToValidTick(raw, side)`（buy floor / sell ceil），官方就近舍入，这是「协议量化」门的刻意口径，不报。判法：wire 截取后核 Σs 两站相同、两站 footer 各等于自身 wire 的 Σ(p×s)，差额只来自腿价取整方向（SIGLA-1141，[Scale] 2026-10-09）。
- **混合回包（部分腿 filled、部分 resting）要单独造样本测反馈**：纯挂单与纯成交的 toast 都对齐了，不代表混合态也对齐。用 GTC 让梯子首腿穿价即可造出 1 filled + N resting（SIGLA-1333）。
- **写动作「签名失败」先查签名者与 domain chainId**：L1 action（phantom agent，EIP-712 domain chainId 恒 1337）若由 master 外部钱包签，MetaMask 会以 `Provided chainId "1337" must match the active chainId "<当前链>"` 拒签，Privy embedded 不校验所以 mobile QA 会是绿的。判法：提交前包 `window.ethereum.request` 记 method / error，同时抓官方 wire 看是否无钱包弹窗（= agent 签）。命中即 P0，不要当成「环境问题」请人切网络（SIGLA-1335，[Vaults/存取] 2026-10-09）。⚠️ Sigla Web 外部钱包登录已删（SIGLA-1706），我方 master 现为配对手机（只签 HL 域）；本条判法对官方侧与将来的新签名器仍适用。
- **列表面的「总数」先拿 wire 行数做第三方**：官方可能在前端减掉一批地址（vault / 系统地址），我方原样渲染 wire 就会多行、全体 Rank 偏移。判法：拉全量官方行与 wire 逐行 diff，被排除行若无法用阈值解释，就到官方 chunk 里找 `filter(... includes(addr))` 的排除集来源（SIGLA-1347，[Leaderboard] 2026-10-09）。
- **搜索语义要用五种样本测全**：小写前缀 / 大写前缀 / 去 `0x` / 中段子串 / 名称。只测小写前缀会把「包含匹配」误记成「前缀匹配」，并把错前提写进 Done 票 AC（SIGLA-313 → 1348）。
- **官方自身缺陷不照抄**：官方切排序 / 窗 / 搜索不重置页索引，最后一页搜索落成 `26351-1 of 1` 空页；我方重置到第 1 页更合理，不报（[Leaderboard] 2026-10-09）。
- **官方 JS 浮点舍入误差不照抄**：官方概率 `Intl(markPx*100, 0)` 在 markPx=0.575 时得 57%（0.575*100=57.49999…），我方 BigNumber HALF_UP 得 58%。差值只出现在「末位恰为 5」的样本、且能用浮点乘积解释时，判官方缺陷不报；同一格先排除取值源差异（mid vs markPx）再看舍入（[Outcomes/列表] 2026-10-09 → SIGLA-1353 附注）。
- **Done 票遗留的「建议另开票裁决」要当格测**：Done 票收尾 comment 里点名的未决口径（SIGLA-973：卡片 24h Volume 两侧和 vs side 0、倍数 1/mid vs 1/markPx）往往没人开票，按矩阵格实测后直接开票（→ SIGLA-1353 / 1354）。
- **弹窗复位要按关闭路径分别验**：✕ / 遮罩 / Esc 走 `onOpenChange`，提交成功后由页面 `setOpen(false)` 关闭不走它；常驻挂载的弹窗只在前者复位，后者把方向 / 金额留到下次打开。只测 ✕ 重开会判「复位正常」漏掉（SIGLA-1370，[Staking/动作] 2026-10-09）。成功路径不便再提交时，读页面关闭代码 + 写动作时序作证据，并把「修后实测成功 → 重开」挂账。
- **outcome 的 lot / 最小名义额以 HL 回包为准，不信文档与我方常量**：我方 `OUTCOME_SZ_DECIMALS=1` / `OUTCOME_MIN_NOTIONAL=10` 是 2026-06 spike 占位，testnet 实测 shares 只收整数（`Order has invalid size.`）、最小名义额 1 USDC（`Order must have minimum value of 1 USDC`，$7.5 被接受）。造法：官方站直接提交 $0.5 与 $7.5 各一张看回包（SIGLA-1381 / 1382，[Outcomes/交易] 2026-10-09）。
- **官方客户端最小额不等于协议下限**：用我方真提交一笔「官方最小额以下、我方最小额以上」的金额，看 HL 回包与到账。testnet 实测 CCTP 提现 0.3（官方下限 0.4）与 CCTP 充值 1（官方下限 5）都被 HL 接受并到账，于是差异定性为口径取舍（ready-for-human），不是「我方会丢钱」（SIGLA-1393 #4，[Deposit/Withdraw] 2026-10-10）。
- **输入值、显示值、签名值三者都要读**：金额框接受超精度时，提交层截断可能是对的、显示层却还在用原串。读确认按钮文案、`__sigLog` 里 typed data 的金额字段、HL ledger 实际入账额三者对拍（SIGLA-1393 #1）。
- **制裁样本先查 HL 数据源**：我方提现制裁闸只认 HL `/info preTransferCheck` 的 `isSanctioned`。Tornado 0x8589…FDA16 在主网与 testnet 都返回 `false`，两站放行不是闸失效；用 testnet 返回 `true` 的 0x098B716B8Aaf21512996dC57EB0615e2383E2f96 做样本（[Deposit/Withdraw] 2026-10-10-deposit-withdraw-emb）。
- **授权 / 会话态失配要造「陈旧页」测**：同账户开两个我方 tab，一个改授权（Revoke builder / 撤 agent），另一个不 reload 直接提交。新载入页闸是对的，不代表陈旧页会对 HL 拒单做出反应；看拒单后提交钮与账户菜单是否翻转，并对照代码里已有的同类拒单处理（`apiWalletMissing` → `invalidateAgent`）。builder 授权被外部撤销后，我方裸透 `Builder fee has not been approved.` 且不翻闸（SIGLA-1395，[Builder Codes] 2026-10-10）。
- **wire 缺字段 ≠ 漏费，以 fill 为终审**：`modify` 的 wire 不带 builder，但 HL 沿用原单 builder，改价成交 `builderFee/(px×sz)` 仍为 0.0005；TWAP / spot 买侧不出 builderFee 是协议规则。判 builder 漏收前，先拿 userFills 的 builderFee 核（[Builder Codes] 2026-10-10）。
