# SIGLA-1166 实现与验收证据

大佬于 2026-10-09 批准「按推荐方案实现（约0.5s，故障时未分组降级）」。决定已并入 [ADR0098](../../adr/0098-hyperliquid-native-order-book-aggregation.md)，本报告记录 develop 本地候选，未 push/deploy。Linear 收口由父代理独立 review 后处理。

## 实现

一份 SDK client、transport、raw source 经既有两壳 composition root 注入 perps/spot/outcome。视图默认 `l2`，协议归约只负责 s/u/c 结构、canonical BigNumber 价格键与索引删除；各 context 继续生成自己的 entity。订单/执行的完整 `l2Book` 输入保持独立租约。kernel 直接声明既有 fflate 0.8.3，lock 只增加该 importer 的三行，没有新版本或偏好 schema 迁移。

同 coin 新逻辑租约立即 retain、旧逻辑租约 release，物理线路等待旧 unsubscribe ACK。ACK 在途多次切换只开最终需求；取消 queued 不发订阅。不能确认退订时，等 socket 新 epoch 再开。正常关闭清 codec prior；首开 ACK 前断线的 SDK reject 按新 epoch 重试，不误当服务器拒绝而一次降级。

13 类可识别链断裂清 prior、阻止坏快照发布、重拿首 s；30s 内第三次失败或真实订阅拒绝进入文档化 slow full。首快照 10s 超时也受同一预算约束。full 降级的实际 grouping metadata 与 Module 的 `full` option/selected ID 同时更新，两壳显示实际步长、禁用分组；恢复后重新使用原用户请求，不静默写偏好。fallback 失败报告 failed；retry 或重新进入视图可重试 l2。

解压前限制 base64/输入 256KiB；fflate 的固定 out 禁止 resize，最多 1MiB+1 sentinel。超过 1MiB 先拒绝再解码 JSON。public codec test 以有效 JSON 前缀加 8MiB 可压缩尾部验证不会返回截断盘口；同一未 reset 链的旧 time 首 s 拒绝，新 epoch/reset 的旧 time 首 s 可重新建立链。

## 可复跑测试

真实 fixture 单一落点为 `packages/shared-kernel/src/testing/fixtures/l2-incremental/`：28 coins/grouping 组合、1111 delta、39 compressed、624 同 authority-time REST 对照。原始 JSON 金融值保留字符串。`replay.mjs` 与 `official-oracle.mjs` 在移动 fixture 后复跑仍通过（官网 hash 固定，变化就拒绝）。

public source 21 cases 包含 13 故障、ACK 切档、取消、旧帧、新 epoch、pending open 普通断线、真实拒绝、full 与金融输入共订、失败关闭屏障。Module 公共合同覆盖 full metadata/options、zero preference writes 与原选档恢复；SIGLA-1165 生命周期/pending 执行输入继续由原 integration 与完整 suites 约束。两壳 full-only trigger 均先跑到 disabled=false 的红测，再修复并通过。

8 个 workspace 完整 unit/integration 共 **8,847 tests /948 files**，全部通过：

| Workspace | Tests | Files |
| --- | ---: | ---: |
| shared-kernel | 666 | 55 |
| perps | 2130 | 186 |
| spot | 553 | 63 |
| outcome | 365 | 44 |
| vaults | 146 | 21 |
| widgets | 174 | 22 |
| web | 2337 | 282 |
| mobile | 2476 | 275 |

最后的两壳 selector/tests 与孤儿 import 清理之后，根 `pnpm typecheck` 52 projects 零错误；React Doctor `--scope changed --base 5418850215a3d1c38f472315d25351765f7ef0a6` 零新增 issues（离线 score unavailable）。changed ESLint exit0，0error/22warnings；已有大测试 max-lines/fast-refresh 与只读研究脚本 console/no-op warnings 保留。offline frozen-lockfile 校验通过。iOS Expo export 产出 23MB Hermes hbc。web build/prerender/postbuild 均成功；首次裸 build 因缺公开 `SIGLA_PUBLIC_API_BASE_URL` 被既有配置闸拒绝，按配置明确值 `https://api.testnet.sigla.pro` 重跑通过，没有更改 env 文件。

完整确定性 E2E 按 web AGENTS 第3层运行：shared Playwright mock/fixture 是全局 seam，不能只跑 trade 组。结果 **379 passed /1 baseline failed（20.6m）**；直接相关 order-book、own-order-marker、trade-market-data 先独立 4/4 通过，并在完整 suite 通过。失败为未改的 `prediction-account.spec.ts:284`：固定 base 的 `/1000\.00 pUSD/` 不匹配固定 base renderer `withThousands(balance.toFixed(2))` 显示的 `1,000.00 pUSD`。单条复跑同样失败；[六文件 byte-equal/hash 证据](./deterministic-baseline-failure.json) 包括 spec、renderer、numberFormat 与 prediction fixture 输入，父亦独立核对并确认 SIGLA-1155/1156 报告已记录同型旧 Drawer 失败。保留原断言和 trace，未放宽测试或顺带修改 prediction，不能称完整 E2E 全绿。wallet config 因前半退出未运行，与本票改动旅程无关。

## 两壳实际 testnet 视图

各在 ETH grouping 1（wire `s:4`、REST `nSigFigs:4`）持续超过20s，观察实际已提交渲染树。web 从 DOM `order-book-row` 的 `data-side`、`order-book-price/size` 取值；asks 页面由远到近，所以取末三反向；bids 取前三。native 从当前 React fiber 的真实 row Pressable/host `accessibilityLabel` 取 px/sz（非 Module 快照或 codec 输出），同样按视图次序取三档。去千分位后以 BigNumber 按 ETH 实际 price 1位、size 4位向下展示格式对照。无下单、账户读状态注入或偏好存储重置。

| 壳 | 时长 | Actual view samples | REST | 顶三档匹配 | median view lag | median receive interval |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| web | 20.909s | 418 | 37 | 37/37 | 27ms | 535ms |
| iOS Hermes | 20.763s | 177 | 35 | 35/35 | 60ms | 516ms |

lag 的采样定义：对每次 REST response 的完整两侧顶三价量，在请求前1.5s到响应后1.5s内找同样已渲染的视图；响应后首个匹配的等待时长（此前已渲染则0）。这是离散观察口径，不是生产时延遥测。全部 REST 都匹配，median≤1s；source 帧接收中位≤0.6s。原样数据为 `web-view-20s.json` / `mobile-view-20s.json`，摘要含逐次匹配时间。

复跑离线对照：

```sh
node docs/spikes/2026-10-09-hl-l2-incremental-book/view-check.mjs docs/spikes/2026-10-09-hl-l2-incremental-book/web-view-20s.json
node docs/spikes/2026-10-09-hl-l2-incremental-book/view-check.mjs docs/spikes/2026-10-09-hl-l2-incremental-book/mobile-view-20s.json
```

实际安装的完整取样表达式保存在 `view-sampling-expressions.json`。web 经既有 Ego taskSpace2/p2 `page.evaluate(expression)` 启动，立即返回，然后20s后读取 `window.__bookProbe`（单个 evaluate 的15s上限不适合等待全程）。native 经已选 CDP target 的 `agent-device cdp runtime eval --expr expression --json` 启动，然后读取 `JSON.stringify(__nativeProbe)`。两个 timer 都在 finally 清除。native 入站取证 hook 在切档前安装到现有 socket，未另开观察 WS；取证完成后 Metro reload 清除 hook/global，保留 default session、用户存储与原服务。最后通过两壳原选择器将 QA 改动的可见选档恢复为 web10/native0.1，没有直接改写或清空存储。

同币切档的实际控制报文先 unsubscribe ACK 再 subscribe，web/native 同一 socket。`web-coin-wire.json` 的 BTC→ETH→BTC 每目标一份 l2、独立一份 full 金融输入，socket ID恒1。`mobile-coin-wire.json` 包含两个切币前的 ETH 重订 epoch（ID2/3），实际 ETH→BTC→ETH全在 ID3；不把不同时间的物理对象 ID 误称同时存在多个 WS。已确认 root 只创建一份 SDK transport，取证不推断这两个前置重连的原因。

截图（未提交的本地证据）在 `.scratch/2026-10-09-assigned-issues/SIGLA-1166/`：`web-group1.png`、`mobile-group1.png`、`mobile-live-end.png`、`mobile-btc.png`。Metro 8081 为本实现代理 Phase1恢复的 PID59983，仍运行；原 web/API 与 agent-device default session 没有停止。

## 边界

官方文档只约束 slow `l2Book`，l2 格式来自当前官网部署与真实差分实测；源码、wire证据和支持边界见 FINDINGS。没有 sequence/checksum，无法发现同连接静默漏掉仍合法的 delta。父另做 mainnet ETH sig5 Node smoke：38frames /37compressed /median543ms /23同time REST 全盘口 canonical 一致、codec error0；没有 mainnet 两壳 UI 或 Android 实机取证。
