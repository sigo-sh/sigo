# agent-device 实测 FINDINGS（SIGLA-586）

**版本**：`agent-device@0.21.0`（root devDependency，pin exact）
**日期**：2026-09-10
**环境**：iPhone 17 simulator（iOS 26.5，`28CC2699-…`）· metro 8081（cwd `apps/mobile`）· dev-client `pro.sigla.mobile`
**判据**：本文只记实测；文档面结论一律标注来源。

---

## AC1 崩溃 —— 通过（现行 sheet 架构 10 轮零崩）

本项原本要验的是一条流传下来的告诫：「Maestro 的 XCUITest session 在复杂 RN 屏**偶发** `EXC_BAD_ACCESS`，故 sheet 验证少用 `maestro tapOn`/`hierarchy`」。

🔴 **落笔时才发现这条告诫已经过期。** 它出自一份**已被完全 supersede** 的 sheet ADR，而健在的继任者 [ADR-0063](../../adr/0063-mobile-sheets-imperative-bottomsheetmodal-single-host.md) 讲验证时（:67）**没有** carry forward 它。原因可查：那条崩溃绑在前代「用导航路由（`transparentModal`）充当浮层」的形态上，而 ADR-0063 正是把那套整个换成命令式 `SheetHost`（`src/ui/sheetHost.tsx`）。⇒ **告诫描述的架构已经不存在。**

本轮压测跑的是**现行**架构（`trade-settings-sheet` 由命令式 SheetHost 弹出），故证据有效，但要说清它证的是什么：**「现行 sheet 架构下 XCTest 驱动不崩」**，而不是「前代那条偶发崩溃被证伪」——后者的载体已经没了，无从证伪也无需证伪。

- 目标屏：Trade（170 节点，实时 WS）+ `trade-settings-sheet`（gorhom bottom sheet，34 节点）
- 动作：10 轮「关 sheet → 开 sheet → snapshot」= 20 次交互 + 10 次 snapshot
- 结果：**PID 全程不变（63855），零崩溃**，节点数稳定 35~36

🔴 **这轮是最保守的条件**：`Simulator AX snapshot unavailable (circuit-disabled); used XCTest for this app generation` —— simulator AX bridge 在本轮**失效并熔断**，所有 snapshot 都退回 XCTest 路径，即 XCTest 暴露面拉满时仍未复现崩溃。

**结论**：不构成阻塞。

保留一条与具体架构脱钩的**操作性**降级预案：若使用中出现 XCTest 驱动打崩 App，读状态与 React profile 路径照常可用（二者不经 XCTest 交互），交互那半另找路 + 上报 upstream，不推翻决策。
### 顺带实测到的两条

- **`fill` 是替换语义，不是追加**。`Max slippage` 字段 `8.00` → `fill "5"` → 读回 `"5"`（非 `8.005`/`85`）。这直接根治本仓踩过的那类 bug（Maestro 侧 `1800` 拼成 `11800800`、真下出 118008 USDC 的单）。
- **`--settle` 在实时行情屏不可用**：Trade 屏 WS 价格持续刷新，`press --settle` 报 `not settled after 10003ms`。改用 `wait stable <quietMs> <timeoutMs>` 或裸 `wait <ms>`。

### 选择器面的直接增量

Maestro 侧两类 `visible=false` 陷阱（`verify-mobile/SKILL.md:68-76` 记录）在 agent-device 下不存在：
- expo-router tab label 合并进父 button ⇒ agent-device 直接读到 `@e42 [button] "Trade"`
- switch 状态可读：`[switch] "Order confirmation"` 旁挂 `[other] "order-confirmation-toggle-on"`，状态从 testID 节点直接读出

---

## AC2 Maestro 兼容率 —— 部分通过，找到 2 类真缺口

### 静态上界（81 条 flow + 12 条 subflow）

| 构造 | 命中 flow 数 | 官方支持 |
| --- | --- | --- |
| `evalScript` / `runScript` / `assertTrue` | 0 | — |
| `when:` （54 处**全是** `visible:`/`notVisible:`，零 `when.true`） | 29 | ✅ |
| `repeat` | 4 | ❌ **4 条全是 `while:` 形态** |
| `${VAR}` | 2 | ✅ |

⇒ 官方那条「`when.true` 只认布尔字面量与 `maestro.platform`」的限制**对本仓不成立**（我们零使用）。

### 实跑（6 条抽样）

| flow | 结果 |
| --- | --- |
| `sigla-481-chart-preferences` | 执行到 **step 15**，断言分歧（`chart-type-sheet` 不可见） |
| `sigla-486-max-slippage` | 执行到 **step 7**，断言分歧（`trade-settings-sheet` 不可见） |
| `sigla-474-recent-trade-explorer` | step 2 断言分歧 |
| `sigla-464-market-header-details` | step 2 断言分歧 |
| `sigla-465-market-header-info` | 🔴 **COMPAT-FAIL**：`Maestro tapOn field "waitToSettleTimeoutMs" is not supported` |
| `sigla-457-market-header` | 🔴 起手是 `runFlow` + `when.visible`，在任何 app 打开前就要 snapshot ⇒ `iOS snapshot requires an active app session` |

断言分歧不是兼容问题——那些 flow 假定特定起始状态，而本轮 App 停在 Trade 且我改过设置。**能跑到 step 15 说明引擎真在执行**。

### 两类真缺口

1. **`repeat.while` 不支持** —— 4 条 flow（`sigla-494-chase-background` / `sigla-494-chase-close` / `sigla-494-chase-terminate` / `sigla-492-crossing-limit-warning`）
2. **`tapOn.waitToSettleTimeoutMs` 不支持** —— 4 条 flow。🔴 **这一类我的静态扫完全没预见**：静态扫只查了命令名，没查命令的**字段**。将来评估兼容率必须连字段一起扫。

### 大量使用但确认支持（`agent-device help maestro` 权威列表 + 实跑佐证）

`waitForAnimationToEnd`（59 条）· `scrollUntilVisible`（47 条）· `eraseText`（34 条）· `retryTapIfNoChange`（17 条，实测未报不支持）· `hideKeyboard`（3 条）· `extendedWaitUntil` · `takeScreenshot` · `stopApp` · `clearState` · `repeat.times` · `retry`

### 🔴 不支持是**响亮失败**，不是静默跳过

决定性判别测试：构造只含 `repeat.times` 包一条必失败断言的最小 flow，失败报告指向 **repeat 块内部第 6 行**的 `assertVisible` ⇒ `repeat` 被展开执行了。官方亦逐字声明「Unsupported syntax fails loudly rather than being skipped」。**「flow 看着绿但断言没执行」这个最危险的情形不存在。**

### 两条环境约束（不是兼容问题，但会伪装成兼容问题）

- **设备独占**：交互式 `open` 的 session 会锁住设备，此时 `replay --maestro` 自起独立 daemon 拿不到设备，报 `owned by session "…"`。`--keep-session` 官方明确**不适用于 Maestro YAML**。⇒ 跑 replay 前必须先 `close`。
- **多目标**：本机同时 booted 一台 sim 和一台物理 iPhone 且都装了 App ⇒ 必须显式传 `--udid`，否则报 `2 devices match this request equally`。前面 3 条 flow 的「失败」全是这个，加 `--udid` 后立刻跑到 step 7/15。

---

## AC3 React profile —— 通过，是本次最大增量

前置：`react-devtools start` 起 daemon（port 8097）后必须 `metro reload`，因为 RN 只在启动时连 DevTools。连上后报 `Apps: 1 connected, 6148 components`。

对 Trade 屏（实时 WS 热路径）取样 12 秒：

```
Most re-renders:
  Forget(MarketHeader)  34 renders  causes:first-mount, hooks-changed  changed: hooks: #20, #7, #12, #16
  Forget(StatCell)      32 renders  causes:first-mount, props-changed  changed: props: stat
  CssInterop.ScrollView 34 renders  causes:first-mount, props-changed  changed: props: children

Slowest (by avg render time):
  ForwardRef(BaseNavigationContainer)  avg:227.3ms  max:227.3ms  renders:1  causes:hooks-changed
```

- **读得懂 React Compiler 产物**：`Forget(...)` 前缀即 Compiler 记忆化组件，与本仓 React Compiler 已开的现状对齐
- **与 `tooling/mobile-performance/` 互补而非重叠**：`WorkloadProbe.m` + Hermes Tracing 是采样式聚合（React renderer 整体吃多少）；这里是**逐组件**（哪个组件、多少 ms、渲染几次、变的是哪个 prop / 第几个 hook）
- **限制**：hook 只给序号（`#20`）不给名字，定位仍需人工对照源码
- **风险照旧**：它是动态 npm 拉起的 `agent-react-devtools@0.4.0` passthrough，该包自述 experimental

---

## AC4 perf 在 simulator 的可用面 —— 与文档逐字一致

| 命令 | sim 结果 |
| --- | --- |
| `perf memory sample` | ✅ `688MB`，`method: ps-process-snapshot`，`unit: kB` |
| `perf frames` | ❌ 明确不可用，原文：`Unavailable on iOS simulators and macOS because local Apple tooling does not expose reliable app frame hitches for these targets` |
| `perf cpu profile --kind xctrace` | 文档称 sim 可用，本轮未跑（AC 未要求） |

⇒ **掉帧/hitch 诊断在 simulator 上拿不到，仍须真机**——与 SIGLA-582 必须上真机是同一个物理限制，不是 agent-device 的缺陷。

🔴 `0.21` **删除了**聚合式 `perf` / `perf sample` / `perf metrics`，只剩显式子命令。这是 0.x 破坏性变更的实例，佐证 pin exact 的必要性。

---

## 结论

四项 AC 全部通过或找到有界缺口，**无阻塞项**：

- AC1 未复现崩溃（且在 XCTest 暴露面拉满的条件下），`verify-mobile` 换驱动可以推进
- AC2 找到 2 类真缺口共 8 条 flow 受影响（`repeat.while` 4 条 + `waitToSettleTimeoutMs` 4 条），且不支持必响亮失败
- AC3 出数且是真增量
- AC4 与文档一致，sim 无 fps

### 遗留风险

1. XCTest 驱动崩溃：本轮 10 轮零崩，但样本量小，使用中持续观察。🔴 本项立项时依据的那条 XCUITest 偶发崩溃告诫**出自一份已被完全 supersede 的 ADR**，其描述的路由式浮层架构已由 [ADR-0063](../../adr/0063-mobile-sheets-imperative-bottomsheetmodal-single-host.md) 的命令式 sheet 单底座取代（详见上文 AC1 的订正）。**不要再把它当活约束引用**——本仓 `arch:adr-citations` 闸会拦，且它拦得对
2. `agent-react-devtools@0.4.0` 自述 experimental，最大增量压在实验期包上
3. 0.x 高速移动（7.3 月 158 版，0.21 刚删 `perf` 三命令）⇒ skill 正文会腐，升级需人工过一遍
4. 评估 Maestro 兼容率**必须连命令字段一起扫**，只扫命令名会漏（`waitToSettleTimeoutMs` 就是这样漏的）
