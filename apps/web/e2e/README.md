# apps/web e2e —— 简单、可审计、渐进扩展的测试规约

> 分层决策：[ADR-0050](../../../docs/adr/0050-e2e-two-tier-deterministic-network-mock-and-live-testnet.md)、
> [ADR-0051](../../../docs/adr/0051-test-layering-unit-integration-e2e-and-shared-test-kit.md)。
> 本文件是 apps/web 测试目录、命名、命令和安全边界的唯一入口。

## 测试档位

从上往下成本递增。能在低层稳定抓住的 bug，不升级到更高层。

| 档位 | 命令 | 数据 / 行为 | 默认用途 |
|---|---|---|---|
| unit / integration | `pnpm test` | 无浏览器；领域规则、mapper、datafeed | 每次改动 |
| 确定性 E2E | `pnpm e2e` | 本地 Sigla + 全动态网络 mock | PR 主门 |
| 确定性冒烟 E2E | `pnpm e2e:smoke` | 确定性 E2E 里带 `@smoke` 的旅程（≤ 15 份 spec）+ public-users；全网络 mock | 推前自查；CI 不跑，nightly 全量确定性 e2e 已含全部 `@smoke` spec（ADR-0339） |
| 官方冻结差分 | `pnpm e2e:differential` | Sigla 与官方壳消费同一 fixture | 行情展示改动 |
| testnet 只读差分 | `pnpm e2e:testnet-read` | 两个已部署 testnet；官方展示主断言 + HL raw 诊断 | 测试环境验收 |
| mainnet 只读差分 | `pnpm e2e:mainnet-read` | 两个 mainnet；官方展示主断言 + HL raw 诊断 | 发布后只读巡检 |
| 已部署只读冒烟 | `pnpm e2e:deployed-smoke` | 一个已部署 testnet；不比对官方展示，只问起得来 / 出得来数 / 没写 / 没串网 | release 管线回退判据（ADR-0316 §5 / ADR-0318 §4.6） |
| testnet 真写 | `pnpm e2e:testnet-write` | 真登录、授权、下单、精确清理 | 手动受控门 |

**mainnet 永远没有写测试。** 充值属于高副作用写路径，放在
`testnet-write/funding/` 独立执行；不与普通下单生命周期混跑，也不以 skip/假断言冒充覆盖。

文件后缀就是机器约束：

| 文件 | 归属 runner |
|---|---|
| `e2e/specs/*.spec.ts` | 默认确定性 Playwright |
| `e2e/specs/differential-*.spec.ts` | 官方冻结差分 config |
| `e2e/live-parity/*.live-parity.ts` | testnet/mainnet 只读 config |
| `e2e/deployed-smoke/*.deployed-smoke.ts` | 已部署只读冒烟 config |
| `e2e/testnet-write/**/*.testnet-write.ts` | testnet 真写 config |
| `e2e/**/*.test.ts` | Vitest，仅测 e2e 基建自身 |

`playwright*.config.ts` 的 `testMatch/testIgnore` 与 `vitest.config.ts` 的 exclude 已钉住这些边界。
以后按后缀放文件，就会自动进入同一套 fixture、并发、重试和安全门；放错后缀不会被错误 runner
顺手收集。

公开用户旅程（`public-users.spec.ts`、`profile-users.spec.ts`）使用 `playwright.public-users.config.ts`，关闭 `DEV_AUTO_AUTH`，从真实未登录前提验证公开浏览、扫码兑换后的设名／关注与本人编辑。扫码 HTTP／WS 在确定性旅程中作为外部边界替换，路由、provider、设备存储和 users controller 均走真实接线；不代表真机或已部署 testnet 联验。`pnpm e2e` 在默认确定性套件后执行该 runner，CI 报告单独写入 `playwright-report/public-users`。

## Hyperliquid 页面差分

确定性差分会接管两端 `/info` 与 WS；官方壳只允许加载静态资源，任何未登记的动态请求以
`FIXTURE_GAP` 失败。目前官方冻结差分基线覆盖 Market Header、Recent Trades 和 K 线
OHLCV / 周期切换 / 实时更新；Order Book 的 Sigla 侧首帧/更新已进默认确定性 E2E，官方侧因还
缺私有压缩 `fastAssetCtxs` 录制而以 `test.fixme` 明确挂牌，禁止用空表伪装通过。线上差分完全
不 mock，并检查环境没有串网：每轮同时读取 Sigla 与官网归一化后的展示，3 轮至少 2 轮逐字段
一致才通过。HL WS / `/info` 原始快照只作为失败诊断，不拿滚动更新后的 `prevDayPx` 去否定两个
页面共同采用的当前展示基线。

失败前缀直接给出分诊方向：

- `PRODUCT_MISMATCH`：Sigla 展示与 Hyperliquid 官方展示不符；错误附两端 raw 诊断。
- `REFERENCE_DRIFT`：官方 DOM 无法提取或官方展示语义变化。
- `FIXTURE_GAP`：官方壳新增了未冻结的动态依赖。
- `ENVIRONMENT_MISMATCH`：测试环境串到了 mainnet 或未观察到 testnet 数据源。
- `READ_ONLY_VIOLATION`：匿名只读套件意外触发了 `/exchange` 写接口。
- `SIGLA_ENV_FAILURE` / `REFERENCE_ENV_FAILURE` / `UPSTREAM_FAILURE`：对应环境或 HL 上游暂时不可用。
- `PENDING_VERSION_ENDPOINT`：**不是失败**。已部署冒烟读到 `/version` 还是旧形状（无 `release`）
  或 404（ADR-0318 的端点未上线）时的跳过标记，写进 run annotation 与报告，**不当绿**。

testnet 与 mainnet 使用独立 config，不能靠运行者临时记忆切网。可用
`SIGLA_STAGING_URL` / `HL_OFFICIAL_TESTNET_URL` 覆盖 testnet 只读入口，
`SIGLA_MAINNET_URL` / `HL_OFFICIAL_MAINNET_URL` 覆盖 mainnet 只读入口。

## 已部署只读冒烟（release 管线回退判据）

确定性冒烟依赖 vite dev + `DEV_AUTO_AUTH`，跑不了**已部署构建**。这一层就是补那个洞（ADR-0316 §5）：
匿名、只读、不 mock，打真实部署环境；release.yml 在 testnet 上线后跑，红即自动回退（ADR-0318 §4.6）。
**它不比对官方展示**（那是 live-parity 的事），只回答五个问题：

1. 首页与 `/trade/BTC` 起得来、没掉进错误边界、没有未捕获异常（`pageerror`；`console.error` 只留诊断）；
2. BTC 永续 mark 价、盘口至少一档、最近成交至少一条在 30 秒内出数；
3. `api` 与 `bot` 的 `/version` 回 `{ ok: true, release }`，`release` 等于 `EXPECTED_RELEASE`
   （未传时只断言字段存在；端点未上线 ⇒ `PENDING_VERSION_ENDPOINT` 跳过，不当绿）；
4. 全程零 `/exchange` 请求（`READ_ONLY_VIOLATION`）；
5. 环境是 testnet（`ENVIRONMENT_MISMATCH`）。

```bash
# 默认打 https://testnet.sigla.pro
pnpm -C apps/web e2e:deployed-smoke

# release.yml 的调用形态
SIGLA_STAGING_URL=https://testnet.sigla.pro \
EXPECTED_RELEASE=<本次发布标识> \
pnpm -F web e2e:deployed-smoke
```

- 目标覆盖：`SIGLA_STAGING_URL`（web）、`SIGLA_STAGING_API_URL` / `SIGLA_STAGING_BOT_URL`（api / bot 根地址）。
- 时间预算：每次等待的上限统一在 `deployed-smoke/smokeBudget.ts`；单用例 timeout = 各等待上限之和 + 固定开销，`retries: 1`，`globalTimeout` = 两次尝试 + 浏览器启动（约 10.7 分钟），重试不会被总闸掐断。
- 判据只读：`e2e/deployed-smoke/` 不 import 任何 fixture / mock；网络判据与 live-parity 共用
  [`live-parity/networkAudit.ts`](./live-parity/networkAudit.ts)，两个套件对「写接口 / 串网」只有一个定义。
- **红证开关**（只在证明判据真会红时用，默认关闭，都不出网）：
  `SIGLA_SMOKE_INJECT_EXCHANGE=1` ⇒ 页面内自造 `/exchange` 请求（`page.route` abort）⇒ `READ_ONLY_VIOLATION`；
  `SIGLA_SMOKE_INJECT_FOREIGN_NETWORK=1` ⇒ 往网络审计塞一条 mainnet 观测记录 ⇒ `ENVIRONMENT_MISMATCH`。
- 每次运行附 `trade-btc.png` 与 `deployed-smoke.json`（目标、`/version` 探测结果、请求 host 汇总、
  console / pageerror 记录），用 `--reporter=list` 的输出 + 这两个附件就能独立复判。

## 术语

- **确定性层**：网络边界 mock（`mocks/hlMock.ts`）拦 HL `/info`(读) + `/exchange`(写 ack) + `wss /ws`(WS 帧回放)。app 跑真实代码（含 @nktkas 解码 + `HyperliquidTransport` fanout），只有网络被伪造。
- **密闭网 / 出逃**（`mocks/networkGuard.ts`）：**deny-by-default** 兜底——非本机请求一律 abort，未被任何 mock 认领且非噪音的记为**出逃**，teardown 响亮引爆。装它的那天当场抓到 11 条测试在静默打真实互联网（`clob/tick-size` 把夹具的假 token id 发给真 CLOB、`polygon-bor-rpc`、HL 侧 `stats-data…/vaults`）。**加新外部依赖时先问一句「兜底网会不会引爆」**；引爆了就补 mock，除非确认与断言无关才加进 `BENIGN_HOST_PATTERNS`。
  - 🔴 它不是洁癖：确定性层身份是 Hardhat #1（**全网公开** key），其派生的 Polymarket 代理钱包实测已被陌生人部署 + allowance 拉满，而 Polymarket 授权走 relayer 是 **gasless** 的 ⇒ 任何人零成本就能翻转「门」的分支，**且翻面时不报错、只是测了别的东西**。链上事实必须由夹具说了算。
- **testnet 真写层**：不装 mock，打真 HL testnet（+ 本地 `apps/server` 真配对端点），验签名/nonce/builder 契约与扫码登录 UX——mock 验不了的不可约部分。只准专用测试钱包。
- **recording**：`pnpm e2e:record` 从真 testnet 录一次的 ground truth（`mocks/recordings/*.json`），WS 帧 + /info 响应。
- **builder / override**：spec 经 `test.use({ hlMock: { info/ws/exchange } })` 场景化覆盖 mock 返回（有持仓/有挂单/拒单等）。
- **onboarding-ready 默认**：确定性基线 = 已登录**可交易**（`hlMock` 默认回 userRole=user + extraAgents 含本地 agent + approvedBuilders + maxBuilderFee>0，驱动状态机到 TradingReady）。
- **空持仓/空挂单基线**：默认账户无持仓无挂单（干净基线；有持仓/挂单经 override 注入）。

## 目录

```
e2e/
├── fixtures/test.ts   # 确定性入口：networkGuard(先) + hlMock(auto) + overlay 兜底；option `hlMock`
├── fixtures/prediction.ts # prediction 入口：在上者之上叠 Polymarket 全部外部面；option `predictionMock`
├── fixtures/testnetWrite.ts # 🔒 写入 opt-in、专用钱包、testnet endpoint 自动安全闸
├── phone/phoneStandIn.ts    # 「测试替手机」：Node 侧用测试 key 扮演 Sigla App 调真配对 / 待签端点（ADR-0207 §7）
├── differential/      # 各展示面的 fixture builder + 双端语义快照提取
├── live-parity/       # `*.live-parity.ts`，已部署环境匿名只读
├── deployed-smoke/    # `*.deployed-smoke.ts`，已部署 testnet 只读冒烟（release 回退判据）
├── testnet-write/
│   ├── auth-onboarding/ # 扫码配对登录 / 设备管理（phoneStandIn 扮手机，指向本地 apps/server + DEV_AUTO_AUTH=0 的 web）
│   ├── order-lifecycle/ # 创建 → 按本次 oid 精确清理
│   └── funding/         # 充值独立档位（未实现前不得写占位“绿测试”）
├── mocks/networkGuard.ts      # 🔒 密闭网：deny-by-default + 出逃引爆（**必须最先注册**）
├── mocks/hlMock.ts            # HL /info + /exchange ack + WS + vault 发现（stats-data host）
├── mocks/predictionMock.ts    # Polymarket 发现/盘口/概率图 + 自家 BFF 全部面；**并装齐下面三个**
├── mocks/polymarketChain.ts   # Polygon RPC（解 multicall3）→ 钉死门四态 + 按地址区分余额
├── mocks/polymarketAccount.ts # data-api 持仓/活动 + bridge 充值三口
├── mocks/polymarketClobWrite.ts # CLOB creds/下单/挂单/撤单（路径由出逃报告实测点名）
├── mocks/recordings.ts# recordings 加载器（账户默认空持仓）
├── mocks/recordings/  # e2e:record 冻结的真帧
├── scripts/record.mjs # e2e:record recorder
└── specs/             # 每能力一条样板 spec
```

### ⚠️ mock 会撒谎——第二道防线在哪

上面这些 mock 把外部端点的**响应形状冻结进了仓库**。冻结的是**快照**：Polymarket 改字段名，
我们的 mapper 静默兜底成 `0`/`null`、e2e 拿着自己写的夹具照常绿、**没有任何一层会红**，
线上数字全错。本仓已被同型问题坑过两次（beta SDK `AssetType` 幽灵导出：d.ts 承诺、js 摇掉 ⇒
typecheck 绿 + mock 测试绿 + 生产炸；clob 400 不抛异常且详情在 `error` 而非 `errorMsg`）。

⇒ **只读端点由 Live 契约闸兜**（`contexts/prediction/src/infrastructure/**/​*.live.test.ts`）。
它们**默认 skip**（本地 `pnpm test` 不出网），由 **nightly 自动跑**——
`.github/workflows/polymarket-drift.yml` 的 `contract-gates` job，每日 03:17 UTC，**不拦 PR**
（形状漂移不是任何 PR 引入的，拿它红掉一个改 CSS 的 PR 是在惩罚错误的人）。
runner 自带可达性预检，任一 host 不可达就优雅退出 0——**会随机变红的 nightly 比没有闸更糟**。

本地手动跑：

```bash
node scripts/polymarket-contract-gates.mjs   # 全部（含预检），nightly 跑的就是这条
```

或单独跑某一道：

```bash
LIVE_DATA_API=1 pnpm --filter @sigla/prediction test dataApiContract   # /positions /activity
LIVE_CLOB=1     pnpm --filter @sigla/prediction test clobContract      # /book /tick-size /neg-risk
LIVE_BRIDGE=1   pnpm --filter @sigla/prediction test bridgeContract    # /supported-assets /status
LIVE_GAMMA=1 / LIVE_POLY_BFF=1                                         # 既有的两道（slug 约定 / crypto-price）
```

**改了任何一个 mock 的响应形状，就去看对应契约闸还成不成立。** 写端点（`POST /order`、
`/auth/*`、`POST /deposit`）碰不了——有副作用且无 testnet，那一档由**人工真钱冒烟**兜
（ADR-0067 决策 6）。

**prediction 场景化 override 一个入口全包**：

```ts
test.use({ predictionMock: {
  chain:     { approvalsGranted: false, pusdBalance: "0" },  // 门态 / 余额
  account:   { positions: [...], failDepositAddress: true }, // 持仓 / 充值
  clobWrite: { rejectOrder: "not enough balance / allowance" }, // 拒单
  surfaces:  { esports: [...], crypto: [...] },              // 按面换夹具（key = registry 面 + crypto/weather）
  failSurfaces: ["crypto"],                                  // 让某些面的 BFF 502
} });
```

### 🔴 surface 面的分桶**不在 mock 里实现**

`/api/prediction/v1/*` 的应答由 mock 喂夹具、跑**内核真投影**（`projectSurface` / `projectCryptoSurface` /
`projectWeatherSurface`，crypto 另过真 `selectLiveMarkets`）——mock 只回答「有哪些事件」，不回答
「它们怎么归档」。**别在 e2e 里重写分桶谓词**：曾有 6 份迷你投影，其中 weather 那份连「灾害桶 = tag ∪ 标题、
火山只按标题、桶彼此重叠」这套被两轮 diagnosing-bugs 改过的规则都抄了一遍——抄本与正本一分叉，
**e2e 就会全绿地测着旧语义**。

面的清单同理只从 `PREDICTION_SURFACE_REGISTRY` 派生，mock 侧不枚举：registry 新增一面，e2e 自动可达
（旧实现逐面手写路由，漏了 finance/economics 两面且**不报错**——只是那两面在打真 gamma）。

## 命令

```bash
pnpm -C apps/web e2e            # 确定性套件（webServer 自动拉起 dev）
pnpm -C apps/web e2e:differential # 本地 Sigla vs 官方壳，同一冻结 fixture
pnpm -C apps/web e2e:testnet-read # Sigla testnet vs 官方 testnet，同源窗口
pnpm -C apps/web e2e:mainnet-read # Sigla mainnet vs 官方 mainnet，只读
pnpm -C apps/web e2e:deployed-smoke # 已部署 testnet 只读冒烟（release 回退判据）
pnpm -C apps/web e2e:record     # 刷新 recordings（需 DEV_WALLET_PK 有 testnet 余额）
pnpm -C apps/web e2e:ui         # UI 模式
```

testnet 真写必须每次显式 opt-in，命令不会默默读取日常钱包：

```bash
E2E_ALLOW_TESTNET_WRITE=1 \
E2E_TESTNET_WALLET_PRIVATE_KEY=0x... \
pnpm -C apps/web e2e:testnet-write
```

- **首次准备别手写**：`bash scripts/setup-testnet-write-wallet.sh` 把「开专用钱包 → 充一点
  spot HYPE → 写进 `apps/web/.env.local`」走一遍。⚠️ HL 的 `/drip` faucet 有反女巫门槛
  （地址须先在 mainnet 用同地址充值过），**全新钱包领不到水**，只能从已有存量的 testnet
  地址转账过来——这条向导里写死了，别再各自摸索一遍。
- 默认目标：`https://testnet.sigla.pro`；临时环境用 `E2E_TESTNET_BASE_URL` 覆盖。
- **登录只有两条路**（Web 已删 Privy / 外部钱包，ADR-0207）：
  - `order-lifecycle/` / `staking/`：浏览器里要有能自助签名的 master，只能指向本地
    `DEV_AUTO_AUTH=1` dev server（`DEV_WALLET_PK` 与 `E2E_TESTNET_WALLET_PRIVATE_KEY` 同一地址，
    config 会核对）。指向部署环境会在登录入口处以 `TESTNET_WRITE_PRECONDITION` 拒跑。
  - `auth-onboarding/`：真扫码配对旅程，`phone/phoneStandIn.ts` 用测试 key 扮手机，
    需本地 `apps/server`（`E2E_PAIRING_API_ORIGIN`）+ `DEV_AUTO_AUTH=0` 的 web。
- config 强制 `workers=1`、`retries=0`、fresh context；fixture 拦 mainnet host 和非 testnet
  `/exchange`。
- 钱包必须可丢弃、只放 testnet 资金。禁止使用主钱包、团队金库或 mainnet 私钥。
- 用例必须在 `finally` 只清理自己创建的 oid/cloid；禁止 `Cancel All`、`Close All`。
- `order-lifecycle/` 已覆盖限价、市价、Quick Order、四种条件单、attached TP/SL、Scale、
  TWAP 及丢 ack 后 `orderStatus` 可见延迟。每条动态对象用 `data-order-oid`、
  `data-position-coin` 或 `data-twap-id` 精确定位；市价/TWAP 用例只处理本场景创建的 BTC
  仓位，运行前若已有同币种仓位会直接拒绝执行。
- 被动单使用远离盘口的价格；Scale 每条子单和 attached TP/SL 最低价腿均预留超过 $10
  最小名义值。HL 的订单/撤单契约以
  [Exchange endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint)
  为准，testnet endpoint 规则以
  [API 文档](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api)
  为准。

- **确定性层的身份自带**：`playwright.config.ts` 的 `webServer.env` 从入库常量 [`devIdentity.ts`](./devIdentity.ts)（Hardhat 公开账户 #1，无资金）注入 `DEV_AUTO_AUTH` + `DEV_WALLET_PK`，并把 dev 后端钉成 `SIGLA_DEV_BACKEND=local`（本地 origin 由 mock 认领；落到默认的 remote 时 `networkGuard` 与 `global-setup.ts` 都会点名报错，SIGLA-1843）。**跑 `pnpm e2e` 无需配任何 `.env`**；testnet 真写只读取专用的 `E2E_TESTNET_WALLET_PRIVATE_KEY`，两者互不影响。
- ⚠️ **本地已手动起 dev 时**：`E2E_NO_SERVER=1 pnpm e2e` 跳过自管 server——但那个 server 若不是带 `DEV_AUTO_AUTH=1` + `SIGLA_DEV_BACKEND=local` 起的，整套会因未登录而失败（`global-setup.ts` 的前提闸会当场点名报出，不会让你去猜业务断言）。
- dev server 端口 = **7001**（vite.config `server.port`）。

## 定位约定

- role/label 为主：`getByTestId` / `getByRole` / `getByLabel`；避免依赖 i18n 文案（部分账户/下单文案硬编码中文）。
- 只给真正复用的多步流抽 helper，不建重 POM。
- 对官方站点没有自有 testid 时，先在真实页面验证语义 DOM，再把提取逻辑集中在
  `e2e/differential/<feature>/*Snapshot.ts`，spec 不直接堆 CSS selector。
- 动态金融对象需要精确清理时，产品行元素暴露身份属性（如 `data-order-oid`），不靠“第一行”猜。
- 稳定 testid 参考：`create-order-panel` / `market-header` / `market-last-price` / `available-balance` / `size-input` / `type-market` / `type-limit` / `order-side-selector` / `submit-order` / `submit-buy` / `submit-sell` / `basis-select` / `confirm-submit` / `orders-table`。
- 机制级证据：`window.__hlTap.stats()`（DEV 下 WS 帧计数，证 mock 帧到达 transport）。

## 写 spec 工作流（主循环 authored，ADR-0054）

本仓 e2e = 少而精的领域回归/冒烟，价值在「HL 语义 + 录制 fixture + 具体故障模式」——由主循环（Claude Code）直接照种子手写，**不走**官方 test-agents 三段生成循环（planner/generator/healer 已退役，理由见 [ADR-0054](../../../docs/adr/0054-e2e-authoring-model-main-loop-over-test-agents.md)）。

1. **先选最低层**：纯计算/mapper → unit；跨层数据流 → integration；必须浏览器才进入 E2E。
2. **确定性场景照种子起手**：克隆 `specs/seed.spec.ts`，天然继承 hlMock + 密闭网。
3. **每个 spec 只写一个场景**，文件头固定写五项：

   ```ts
   /**
    * 场景：
    * 前置：
    * 动作：
    * 断言：
    * 安全/清理：
    */
   ```

4. **造场景**：用 `test.use({ hlMock: {...} })` 覆盖返回；测试体内禁止按运行状态走 if/else
   形成两条路径。不同前置状态拆成两个 spec。
5. **现验 selector**：所有 locator 必须在跑起来的页面上确认存在，禁止凭记忆编。
6. **跑绿**：先跑单文件，再跑所属档位全套；失败先区分产品 bug、fixture gap、官方 DOM drift。
7. **🔴 必做红证**：把该用例依赖的夹具翻面，确认它真的变红。
   - **缺席型断言（`toHaveCount(0)` / `not.toBeVisible()`）天生会赛跑**：它在目标渲染之前就已满足 ⇒ 功能坏掉时照样绿。本仓已两次栽在这上面（拒单条、充值失败条），都是红证当场逮到的。
   - 修法：**先等一个正向信号**（错误文案 / 错误态按钮）确认页面已沉降，再断言缺席。
8. 真写场景只能 import `fixtures/testnetWrite`；不允许直接 import `@playwright/test` 绕过安全闸。

## 收尾选跑哪些 spec

**`/implement` 的 full test suite 在本壳 = 受影响 workspace 的全量 unit / integration，E2E 按改动旅程选跑。** 不复活已退役的 affected-E2E 映射；agent 按 diff + 路由面 + testid + spec 头注释 + CodeGraph 判断影响面，并在收尾列出**实际运行的 spec / config + 选择理由**。选择分三级：

1. **单一旅程** → 跑直接覆盖它的 spec；本次新增 / 修改的 spec 必跑。
2. **同一页面或共享 seam** → 跑该页面 / 能力相关的一组 specs。
3. **无法可靠收窄或跨页面全局 seam**（根 provider、router boot、全局 layout / uikit、共享 Playwright fixture / global mock、suite-wide runner 行为）→ 跑能识别出的最大相关 spec 组，**本地不主动跑全量 E2E**；大佬明确要求时才跑（e2e 暂不进 CI，ADR-0308 Status 2026-11-16 修订）。

特殊旅程必须走自己的 config（例如 testnet 真写用 `playwright.testnet-write.config.ts`）。窄 E2E config 改动（如单个 spec 的 include / exclude 分流）用 `playwright test --list` 证明 collection，再跑受影响 runner，**无需全量**。CI 继续跑全量确定性 E2E 兜底；**本地默认不跑全量**，收尾列出实际运行的 spec 与选择理由，并写明影响边界和没覆盖到的部分。

**新增路由 / 页面 / 写路径旅程时**——问一句「这条**装配旅程有 e2e 兜吗**」（表格→按钮→确认→`/exchange`→回写 / 整页装配不白屏 / overlay·iframe 真数据不崩 / locale 切换重渲）。只有真浏览器能抓跨 provider 装配，**漏 = 真盲区**（ADR-0051 上行刃；写法走 [`e2e` skill](../../../.claude/skills/e2e/SKILL.md)）。这一条与「别过度写 e2e」是同一把双刃判据的两面：**逻辑不许上浮，装配不许下沉**。

## 覆盖矩阵（确定性层）

| spec | 抓的浏览器专属故障面 |
|---|---|
| `trade-market-data` | /info+WS mock 穿真实解码 + transport fanout → 行情渲染 |
| `order-form` | TradingReady 门 → 表单核心控件 + 空 size 校验 |
| `order-flow` / `limit-order-flow` | 下单全流程（真签 → mock ack → 成功反馈），钉 /exchange payload |
| `order-reject-flow` | 拒单 UX：error toast 渲染 + ErrorBoundary + 表单保活 + 无幽灵持仓 |
| `cancel-order-flow` | 挂单表装配 → Cancel 接线 → /exchange cancel 携正确 oid |
| `close-position-flow` | 持仓表装配 → 平仓 dialog → /exchange reduce-only order |
| `navigation` | 壳级路由 + 各主区锚点不白屏 |
| `portfolio` | 跨 context 读投影装配不白屏 |
| `vault-detail` | 独立 loader + 真实地址详情装配不白屏（vaultDetails mock） |
| `spot-trade` | spot 槽位装配 + SpotOrderForm 渲染 |
| `locale-switch` | 语言切换 → 懒加载 catalog → 目标语言重渲 |
| `chart-position-render` | 回归：持仓（全仓 liq=null）图表 overlay 不崩白屏 |
| `chart-inplace-symbol-switch` | 切币 / 跨 kind 切换后 TradingView **常驻单实例**：容器与 TV iframe 节点身份稳定（ADR-0085）。⚠️ 只证实例活着，不证画出了 K 线 |
| `prediction-journey` | Polymarket 浏览面：trending / 搜索 / 收藏 / 8 个 facet surface / 导航迁 path / 详情图 / 盘口（含 404 终结态） |
| `updown-chart` | updown 标的价格图四态 + 降级是一等公民 |
| `updown-instance-strip` | 窗口切换条：四段不相交 + 点了**整页真换窗** + 两个下拉（含浮层滚轮）+ 窄屏横滚居中 + `?view=` 跨导航保持 + `Go to live market` 出现/消失 |
| `prediction-order-flow` | **写路径**：门态阶梯（门 CTA ⇄ 提交按钮）→ 票据 → 真签名 → CLOB → 成功/拒单反馈 + 表单保活 |
| `prediction-account` | `/prediction/mine` 四卡三 tab + 持仓行 + Orders 签名门；充值弹窗（选币选链联动 / 地址族切换 / 最小额 / 余额 / 不开窗不发写请求 + 取址失败不渲染假地址） |

**挡在 e2e 门外、下沉低层（勿再塞回 e2e）**：卖单方向(b=false) / 订单类型(条件·Scale·TWAP·TP-SL)
payload / 杠杆·保证金 payload——纯 payload 形状与公式，已在 `contexts/perps` 的
`orderPlacement.integration` + `OrderSubmission.test` + 各 hook `.test.tsx` 覆盖。判据见
[ADR-0051](../../../docs/adr/0051-test-layering-unit-integration-e2e-and-shared-test-kit.md)
「能被低层抓到的 bug 绝不上 e2e」+ [ADR-0050 Addendum](../../../docs/adr/0050-e2e-two-tier-deterministic-network-mock-and-live-testnet.md)。

## 已知（ADR-0050 记录）

- ~~图表 null 崩溃~~ **已修**（`packages/widgets` `applyOverlays` 无效价守卫，有单测+覆盖率）：
  真实持仓（全仓 `liquidationPx=null`）曾让 TradingView overlay `createPositionLine(null)` 抛错连累
  整页白屏；现 overlay 过滤 null-price 线。`chart-position-render` spec 注入含 null-liq 持仓做回归门。
