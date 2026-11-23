---
name: diagnose-mobile
description: 用 agent-device 在 iOS simulator 上探索 / 诊断原生 App（apps/mobile）——巡检找未知 bug、复现已知 bug、抓 React re-render profile。产物是一次性证据（截图 / 录像 / repro 步骤），不是回归资产。区别于定向自查 `verify-mobile`（已知要验什么）。触发：「巡检 mobile」「mobile bug hunt」「这屏为什么崩/卡」「这改动多了几次 re-render」。
---

# Diagnose Mobile（Sigla 业务层）

**我不知道哪出问题** 时用本 skill；**我知道要验什么** 走 `verify-mobile`。这与 web 侧 `dogfood`（探索）vs `verify`（定向）同构。

工具层手册是 agent-device 自带的，**按需取、随版本同步、零维护，别在这里重抄**：

```bash
pnpm exec agent-device help react-native   # RN/Expo 专属陷阱 + 路由到下面各页
pnpm exec agent-device help manual-qa      # 巡检/QA 循环的具体命令形状
pnpm exec agent-device help debugging      # 日志 / 诊断 / trace / 运行时失败
pnpm exec agent-device help react-devtools # 组件树 / props / 慢渲染 / 重渲染归因
pnpm exec agent-device help cdp            # JS 堆增长 / heap snapshot / 泄漏
```

本 skill 只讲 **Sigla 特有的接法、投放时机、以及工具自带建议在本仓不成立的地方**。

## ⚠️ 投放时机（先读，避免刷噪声）

同 `dogfood` 的判据：Sigla 在重写期，大量 feature 未接线，签名活路径未过 testnet QA。**全量无差别漫游会把「已知未完成项」当 bug 刷出来。**

- ✅ 该用：某功能面已稳定、要查回归 / UX 细节 / 边界态；或有一条具体症状要复现定位；或改完某组件想知道 re-render 有没有变差
- ❌ 先别：全 app 无差别漫游、对明知在建的面跑

## 起手式

与 `verify-mobile` 第 1、2 步完全一致（`dev-slot ios start` 拿模拟器并装本检出的壳 → `open --foreground --udid --metro-port`，**单一事实源在那边**，别在此复述）。收尾同样 `agent-device close` → `dev-slot ios stop`。

## 用法一：巡检找未知 bug

循环照 `help manual-qa`。Sigla 侧的覆盖：

| 工具默认 | Sigla 改用 |
|---|---|
| 证据落 cwd | 落 **`.scratch/<feature>/diagnose-<date>/`** |
| 报告是一份文本 | 逐条在 **Multica** 开票：`--status backlog` + 负责人 = 建票人 + `--project`，建完追加 `needs-triage` 与 `bug` 或 `feat` 标签——命令与 UUID 见 [`issue-tracker.md`](../../../docs/agents/issue-tracker.md)「建票契约」，标签语义见 [`triage-labels.md`](../../../docs/agents/triage-labels.md) |
| — | console error 要区分「本次相关」vs「存量噪声」。实测存量噪声例：`Couldn't establish socket connection to the relay server: wss://relay.walletconnect.org` |

入口 URL（deeplink 直达各面）见 `verify-mobile`「验证入口」——**单一事实源**。

🔴 **`diff snapshot` 会自动识别 RN 错误浮层**并提示 `react-native dismiss-overlay`。浮层会盖住半个 App，不处理就往下点会得到错误结论。巡检时优先用它而不是裸 `snapshot`。

## 用法二：复现 / 诊断已知 bug

```bash
pnpm exec agent-device record start <dir>/repro.mp4   # 录像
# …复现步骤…
pnpm exec agent-device record stop
pnpm exec agent-device diff snapshot                  # 节点级 +/- 差异
pnpm exec agent-device logs start                     # 日志默认 inactive，必须先 start
pnpm exec agent-device logs path                      # 拿路径再 grep，比整读省 token
pnpm exec agent-device logs mark "before tap"         # 打标记便于切片
```

**分诊顺序**（本仓踩过的顺序，别跳）：

1. **先排除外部依赖**。交易页恒 loading 时先打 HL：
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" -X POST https://api.hyperliquid-testnet.xyz/info \
     -H 'Content-Type: application/json' -d '{"type":"meta"}'
   ```
   testnet 502 而 mainnet 200 是常见形态。
2. **再排除 metro 陈旧 transform**（本仓假红的常客）——`dev-slot ios start --clear` 清缓存重起本检出的 metro。
3. 都排除了才是 App 的问题。

🔴 **`network` 命令对本仓基本无用**。它只从 session app log 里解析 HTTP，而 RN 默认不打请求日志，实测返 `No recent HTTP(s) entries found`。要看 HL 流量走 [`debugging-realtime.md`](../../../docs/agents/debugging-realtime.md)，别指望这条命令。

## 用法三：React re-render profile

```bash
pnpm exec agent-device react-devtools start          # 起 daemon（port 8097）
pnpm exec agent-device metro reload                  # RN 只在启动时连 8097，必须重载
pnpm exec agent-device react-devtools wait --connected
pnpm exec agent-device react-devtools count          # 就绪判据，见下

pnpm exec agent-device react-devtools profile start
# …触发要测的交互 / 等实时数据流…
pnpm exec agent-device react-devtools profile stop
pnpm exec agent-device react-devtools profile rerenders --limit 12
pnpm exec agent-device react-devtools profile slow --limit 8
```

产出形如：

```
Forget(MarketHeader)  34 renders  causes:hooks-changed   changed: hooks: #20, #7, #12, #16
Forget(StatCell)      32 renders  causes:props-changed   changed: props: stat
```

`Forget(…)` 前缀 = React Compiler 记忆化产物（本仓 Compiler 已开）。定位具体组件：

```bash
pnpm exec agent-device react-devtools find MarketHeader
pnpm exec agent-device react-devtools get tree --depth 2
```

JS 堆 / 泄漏走 `cdp`，🔴 **RN dev-client 有两个 CDP target，必须先选**：

```bash
pnpm exec agent-device cdp target list
pnpm exec agent-device cdp target select <id>
pnpm exec agent-device cdp memory usage sample     # 实测 used:63.79 MB total:88.00 MB
```

### 🔴 与 `tooling/mobile-performance/` 的边界

**互补，不重叠，且不可互相顶替**：

- `WorkloadProbe.m` + Hermes Tracing + `/symbolicate` = **采样式聚合归因**（React renderer 整体吃了多少）
- 本 skill 的 profile = **逐组件**（哪个组件、多少 ms、渲染几次、变的是哪个 prop 或第几个 hook）

**本 skill 产出的性能数是二等证据**：不进 `tooling/test-evidence` 看板，**不进 SIGLA-582 口径**。582 的判官已钉死在 Apple 工具链 + 本仓自校准（原生触摸→首次可见像素、Power Profiler 且 `charging=false`），掺第三方采样就是换口径填绿。

`perf frames`（掉帧 / hitch）在 **simulator 上不可用**（Apple 侧限制），仍须真机。sim 上可用的是 `perf memory sample` / `perf cpu profile --kind xctrace`。

## 实测踩坑（工具自带建议在本仓不成立的几处）

🔴 **`--settle` 在实时行情屏不可用。** 工具的 `help manual-qa` 通篇建议 `press … --settle`，但 Trade 屏 WS 价格持续刷新，settle 判据永远不满足，必报 `not settled after 10003ms`。动作本身是成功的。改用 `wait stable <quietMs> <timeoutMs>`。

🔴 **`metro reload` 会把 dev-client 留在半挂载态。** 实测重载后 App 卡在 loading spinner、组件数停在 469（正常是 6148），点 tab 有反应但屏不出。恢复靠**重新 deeplink**：

```bash
xcrun simctl openurl booted "sigla-testnet://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081"
```

⇒ **`react-devtools count` 是就绪判据**：数字远低于稳态就是没挂载完，此时 `find` 返回 `No components found` 是假阴性，不是 bug。

⚠️ **`find` 可能返回未解析的 ref 形态** `@c?(id:6276)` 而非稳定的 `@cN`。要稳定 ref 走 `get tree`。

⚠️ **`diff` 必须带子命令**：裸 `diff` 报 `Only diff snapshot is available`，用 `diff snapshot`。

## 边界

本 skill 非测试框架，产出是**一次性 repro 证据**、不进 CI。

**强制单向沉淀**：本 skill 发现的真 bug，修完必须补一条可重跑脚本（`open --save-script` armed → `close` 提交 `.ad`）才算票收尾。否则本 skill 会变成回归覆盖的漏斗口——用它查 bug 越顺，回归面越追不上。

分工与决策见 [ADR-0116](../../../docs/adr/0116-agent-device-as-mobile-verification-driver.md)；实测证据见 [FINDINGS](../../../docs/spikes/agent-device/FINDINGS.md)。
