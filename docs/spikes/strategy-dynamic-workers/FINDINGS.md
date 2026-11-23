# Dynamic Workers 沙箱可行性（SIGLA-1865）

- 日期：2026-11-01。本地 UTC 2026-10-31 23:4x – 11-01 00:0x；线上 UTC 2026-11-01 05:12:29 – 05:24:17
- 账户：`Sigla`（`3dfd0b17e39266ada9e7817c05d83a55`），wrangler OAuth 登录态；线上复跑前已升 Workers Paid
- 本地环境：wrangler **4.148.0**（`apps/bot/node_modules/.bin/wrangler`；根目录 `node_modules/.bin/wrangler` 实际是 4.114.0）、workerd `1.20261006.1`、miniflare `5.20261006.0-alpha`、Node v26.11.1、macOS arm64
- 线上环境：loader `sigla-spike-strategy-dynamic-workers`（<https://sigla-spike-strategy-dynamic-workers.forsigner.workers.dev>，version `02b30c48-7249-42af-9fb8-b499a166e7ce`），`node run.mjs <url> online --billing`
- loader 与 guest 的 compat date：`2026-10-01`
- 判官：[Dynamic Workers 文档](https://developers.cloudflare.com/dynamic-workers/)（[API](https://developers.cloudflare.com/dynamic-workers/api-reference/) · [Egress](https://developers.cloudflare.com/dynamic-workers/usage/egress-control/) · [Custom limits](https://developers.cloudflare.com/dynamic-workers/usage/limits/) · [Pricing](https://developers.cloudflare.com/dynamic-workers/pricing/) · [Platform limits](https://developers.cloudflare.com/dynamic-workers/platform/limits/)），以及 [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)、[Performance and timers](https://developers.cloudflare.com/workers/runtime-apis/performance/)、[Compatibility flags](https://developers.cloudflare.com/workers/configuration/compatibility-flags/)

## 先说结论

**可行（附条件）。SIGLA-1870 按 Dynamic Workers 做，不兜底到 Workers for Platforms。**

线上一轮已跑完。本地结论在线上全部成立：断网、屏蔽 + 绕过矩阵、多版本打包、harden。之前只能线上验的四项，结果如下：

1. **`cpuMs` 线上生效，但有弹性。**
   - 死循环在 WorkerCode / `getEntrypoint` / `fetch` 入口三条路径上都被掐。调用方拿到可 catch 的 `Error: Worker exceeded CPU time limit.`，loader 不受影响。
   - 但新 isolate 第一次超限时，要烧到约 **2 s + 2×`cpuMs`** 才掐：`cpuMs` 为 10 / 50 / 100 / 500 时，实际用了 2.0 / 2.1 / 2.2 / 3.0 s CPU。这和 [Workers limits · CPU time](https://developers.cloudflare.com/workers/platform/limits/#cpu-time) 说的「isolate 偶尔超限有弹性」一致。
   - 所以 `cpuMs` 是兜底，不是精确的闸（§2）。
2. **超内存不会挂死请求，也不会拖垮 loader，但有两种表现。**
   - 单次调用里一口气涨爆：当次调用抛 `Error: Worker exceeded memory limit.`，isolate 重建。
   - 跨多次调用慢慢累积：**调用方看不到任何异常**，isolate 被静默换掉，模块状态清零。这种情况「连续出错就暂停」抓不到，只能从结构上消掉，即让脚本无法跨调用持有状态（§4）。
3. **线上时钟在两次 I/O 之间冻结**：5000 万次忙循环前后 `Date.now()` 差 0。但读到的仍是请求开始时的真实时间，所以屏蔽依然必要（§3）。
4. **冷启动和 CPU**（§6）：
   - 冷调用 tail CPU p50 2 ms / p95 4 ms，热调用 ≤ 2 ms，1 年 15m 回测 48–110 ms CPU。
   - 线上 CPU 大约是本机的 2–3 倍，§2 的上限仍有 20 倍以上余量。
5. **计费计数和文档一致**（§5）：
   - A–E 五步各自的分钟窗口计数是 1 / 1 / 3 / 1 / +1。
   - 全天 93 个，和按实验逐个数出来的预期完全相等。
   - isolate 重建不增加计数。

另有两条只在线上暴露的约束：

- **loader 对 Dynamic Worker 的每次 RPC 都算作 loader 本次调用的子请求。** Paid 计划默认每次调用 10,000 个。超了之后，本次调用里对 Dynamic Worker 的所有调用都失败（§4）。所以回测必须整段一次 RPC。
- **tail 事件不保证投回发起调用的那个 loader isolate，也可能晚到**（§6）。

线上没有出现「`cpuMs` 不生效」或「超内存把 loader 拖死」，所以不用回头评估 Workers for Platforms。WfP 的 custom limits 用的也是同一套 `cpuMs` 语义（[文档](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/custom-limits/)），换过去也躲不开上面这些行为。

**`apps/strategy` 必须跑在 Workers Paid 计划上**，和选哪种沙箱无关：

- Free 计划根本部署不了含 `worker_loaders` 的 Worker，报错 10195，原文见 [`results/online/deploy-error.txt`](./results/online/deploy-error.txt)，是升级前留下的。
- Free 计划的 CPU 上限是 [10 ms/次](https://developers.cloudflare.com/workers/platform/limits/)。
- 兜底方案 Workers for Platforms 同样要付费，[$25/月](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/reference/pricing/)。

## 验收逐条

| # | 验收 | 本地 | 线上 |
|---|---|---|---|
| 1 | `globalOutbound: null` 后 `fetch` / `connect` 抛错 | ✅ 两者都抛，原文见 §1；`connect()` 在调用时就同步抛错 | ✅ 和本地逐字相同 |
| 2 | `limits.cpuMs` 终止死循环 | ❌ **本地不执行**：`cpuMs: 50` 下 1.7 s 的忙循环正常跑完；真死循环会把整个本地 workerd 卡在 100% CPU，所有路由无响应，只能杀进程 | ✅ **生效但有弹性**：三条路径都掐，异常原文 `Worker exceeded CPU time limit.`，tail outcome `exceededCpu`。新 isolate 首次超限时，掐断时已用 CPU ≈ 2 s + 2×`cpuMs`（§2） |
| 3 | 模块层屏蔽 `Date` / `Math.random` | ✅ 可行写法见 §3；绕过矩阵全部挡住。另外发现两个必须靠静态校验挡的入口：`import('cloudflare:workers')` 和 `node:*` | ✅ 绕过矩阵和本地逐项相同。时钟在两次 I/O 之间冻结，但读到的是真实时间。唯一差异：`cloudflare:workers` 的 `exports` 自调用线上抛 `internal error` |
| 4 | 单个 isolate 内存上限 | ❌ **本地不执行**：涨到 384 MB（ArrayBuffer / JS 堆，逐次涨和单次涨）都不报错，isolate 也不重建 | ✅ 单次调用内超限：当次抛 `Worker exceeded memory limit.`，outcome `exceededMemory`，isolate 重建。⚠️ 跨调用累积：**不报错**，静默换 isolate。两种都不拖垮 loader（§4） |
| 5 | 多版本打包 + 计费计数 | ✅ 打包写法跑通（懒加载 / 静态导入都行，30 个版本也行）。计数口径已查清，GraphQL 查询链路已打通（§5） | ✅ 打包结果和本地相同。计数 A 1 / B 1 / C 3 / D 1 / E +1，全天 93，和预期逐个对上 |
| 6 | 冷启动 / 单次调用 CPU（p50/p95） | ✅ 冷启动 p50 4 ms / p95 5 ms；热调用平均 0.16 ms；1 年 15m 回测 p50 21 ms / p95 31 ms（墙钟，本地计时不冻结 ≈ CPU） | ✅ tail CPU：冷 p50 2 / p95 4 ms，热 p50 0 / p95 0 ms（毫秒精度），回测 p50 62 / p95 110 ms |
| 7 | FINDINGS + §2 校准 | 本文；§2 结论见 §7 | §7 已按线上数据更新 |

## 文件

| 文件 | 作用 |
|---|---|
| `wrangler.jsonc` | loader Worker：`sigla-spike-strategy-dynamic-workers`，只走 workers.dev，只绑 `worker_loaders`。`*.guest.js` 和 `bignumber.mjs` 以 Text 模块导入 |
| `src/loader.js` | 一个路由对应一条验收：`/net` `/cpu` `/clock` `/sandbox` `/mem` `/multi` `/bench` `/billing`。用 `tails` + `ctx.exports.Tailer` 收 Dynamic Worker 的 `cpuTime` / `wallTime` / `outcome` |
| `src/guests/*.guest.js` | Dynamic Worker 源码：`net` / `spin` / `clock` / `mem` / `prelude`（屏蔽层）/ `attacks`（绕过尝试）/ `version`（版本模块模板）/ `compute`（SMA / EMA / RSI + BigNumber 账本负载） |
| `run.mjs` | 跑整套实验，原始 JSON 写到 `results/<label>/` |
| `billing-count.mjs` | 按 `run.mjs --billing` 记下的整分钟窗口查 GraphQL `distinctDynamicWorkerCount` |
| `node-baseline.mjs` | 同一份 `compute.guest.js` 在 Node 上的 CPU 基线 |
| `results/local/*.json` | 本地原始输出（`cpu-forever-code-50.json` 是单独跑的） |
| `results/online/*.json`、`run.log` | 线上原始输出。`mem-heap-inc.json` 只有客户端超时记录（§4） |
| `results/online/billing-count.json` | `billing-count.mjs` 的输出：A–E 分钟窗口 + 2026-11-01 全天 |
| `results/online/graphql-minutes.json` | 同一 GraphQL 查询逐分钟拆开（05:11–05:26），用来反推 `mem-heap-inc` |
| `results/online/deploy-error.txt` | 升级 Paid 前部署被挡的报错原文（历史） |
| `results/graphql-baseline.json`、`results/node-baseline.json` | 升级前 GraphQL 空计数，Node 基线 |

本地复现：

```sh
cd docs/spikes/strategy-dynamic-workers
../../../apps/bot/node_modules/.bin/wrangler dev --port 8799 --ip 127.0.0.1
node run.mjs http://127.0.0.1:8799 local     # 默认跳过真死循环（会卡死本地 workerd）
```

## 1. 断网（`globalOutbound: null`）

[文档](https://developers.cloudflare.com/dynamic-workers/api-reference/#globaloutbound-servicestub--null-optional)：「If `globalOutbound` is `null`, the dynamic Worker is fully cut off from the network. Both `fetch()` and `connect()` throw exceptions.」不设时**默认继承父 Worker 的网络**，所以必须显式传 `null`。

本地和线上（[`results/local/net-null.json`](./results/local/net-null.json) / [`results/online/net-null.json`](./results/online/net-null.json)）结果逐字相同，四个探针的错误一样：

| 探针 | 结果 |
|---|---|
| `fetch("https://example.com/")` | `Error: This worker is not permitted to access the internet via global functions like fetch(). It must use capabilities (such as bindings in 'env') to talk to the outside world.` |
| `fetch("http://example.com/")` | 同上 |
| `connect({hostname:"example.com",port:443})`（`cloudflare:sockets`） | 同上原文，**在 `connect()` 调用时同步抛**，走不到 `socket.opened` |
| `connect(… port 80)` | 同上 |

对照组（不传 `globalOutbound`，[`net-omit.json`](./results/local/net-omit.json)）：

- 本地：`connect` 443 / 80 都连上（`remoteAddress: example.com:443`）。`fetch` 首次跑是 200，复跑时本机到 example.com 的 https 偶发 `Network connection lost.`，这是本机网络问题。
- 线上：`fetch` 200。`connect` 到 example.com 在 `opened` 阶段被平台拒，原文 `proxy request failed, cannot connect to the specified address. It looks like you might be trying to connect to a HTTP-based service — consider using fetch instead`。

这两个错误文本都和断网错误不同。

注意：断网只挡 `fetch` / `connect` 这两个全局入口，**挡不住 `cloudflare:workers` 这类内建模块**（见 §3「静态校验必须挡的」）。

## 2. `limits.cpuMs`

[文档](https://developers.cloudflare.com/dynamic-workers/usage/limits/)写了两处可以设限：WorkerCode 的 `limits: { cpuMs, subRequests }`，以及 `getEntrypoint(name, { limits })`，两处都设时取较小值。超限时「immediately throws an exception」。未设时用账户计划的默认值（Paid 默认 30 s，最高 5 min）。

[Workers limits · CPU time](https://developers.cloudflare.com/workers/platform/limits/#cpu-time) 另有一句：「Each isolate has some built-in flexibility to allow for cases where your Worker infrequently runs over the configured limit. If your Worker starts hitting the limit consistently, its execution will be terminated according to the limit configured.」

### 线上（[`results/online/cpu-*.json`](./results/online/)）

每个实验都用新 id，也就是新 isolate。

| 场景 | 调用方拿到 | 掐断时 tail `cpuTime` / `wallTime` | isolate |
|---|---|---|---|
| WorkerCode `cpuMs: 10`，RPC 方法里 `for(;;){}` | 抛 `Error: Worker exceeded CPU time limit.`（`overloaded: true`，无 `remote`） | 2019 / 2101 ms，outcome `exceededCpu` | 重建 |
| 同上，`cpuMs: 50` | 同上 | 2099 / 2185 ms | 重建 |
| 同上，`cpuMs: 100` | 同上 | 2199 / 2333 ms | 重建 |
| 同上，`cpuMs: 500` | 同上 | 2999 / 3148 ms | 重建 |
| `getEntrypoint(null, { limits: { cpuMs: 50 } })`，死循环 | 同上 | 2099 / 2167 ms | 重建 |
| WorkerCode `cpuMs: 50`，`fetch()` 入口死循环 | 抛同一异常（**不是 5xx Response**），多了 `remote: true` | 2050 / 2129 ms | **未重建**（iso 不变，`calls` 继续累加） |
| `cpuMs: 50`，3 亿次有界忙循环（本地 1.7 s 跑完），code / entrypoint 两种设法 | 抛同一异常 | loader 侧 2200 / 2163 ms（这两次 tail 没收到） | 重建 |

结论：

- **线上 `cpuMs` 生效。**
  - 三条路径的死循环都被掐。异常能在 loader 里 catch，loader 这次请求照常返回 200。
  - 掐完之后，同一 id 和其他路由都能继续调。
- **不是按配置值精确掐。**
  - 新 isolate 第一次超限时，掐断时已用 CPU ≈ 2 s + 2×`cpuMs`：10 → 2019、50 → 2099、100 → 2199、500 → 2999 ms。`fetch` 入口是 2 s + `cpuMs`。
  - 这和上面文档说的「偶尔超限有弹性」一致。
  - 「持续超限后按配置值掐」这次没测到：每个实验都是新 isolate，而且只超限一次。
- **对设计的含义：**
  - `cpuMs` 是兜底，不是精确的闸。`cpuMs: 100` 的求值遇到死循环，第一次要烧约 2.2 s CPU、等约 2.2 s 墙钟才拿到异常。
  - owner DO 逐个 `await` 版本求值时，同一所有者的其他版本在这个 tick 里会被拖慢同样的时长（推断，未单独测）。
  - 按「连续 3 次出错自动暂停」算，一个失控版本最多烧约 3 × 2.2 s CPU。
- **RPC 路径被掐后 isolate 重建，模块状态清零。** 同 isolate 打包的其他版本也要重新冷启动，代价见 §6（冷调用约 2 ms CPU）。`fetch` 入口反而保留了 isolate；生产不用 `fetch` 入口。
- **被掐的调用按实际 CPU 计费。** GraphQL 05:24 这一分钟里 6 次死循环合计 13,473 ms，和 tail 之和对得上。
- **线上 loader 自己的 `Date.now()` 也在 I/O 之间冻结。** 所以 `fetch` 入口那次 loader 量到的 `wallMs` 是 0；耗时以 tail `wallTime` 为准。

### 本地（[`cpu-spin-code-50.json`](./results/local/cpu-spin-code-50.json) / [`cpu-spin-entrypoint-50.json`](./results/local/cpu-spin-entrypoint-50.json) / [`cpu-forever-code-50.json`](./results/local/cpu-forever-code-50.json)）

| 场景 | 结果 |
|---|---|
| WorkerCode `limits.cpuMs: 50`，3 亿次忙循环 | **正常返回**，墙钟 1707 ms，isolate 不变，tail `cpuTime` = 0 |
| `getEntrypoint(null, { limits: { cpuMs: 50 } })`，同上 | **正常返回**，1696 ms |
| `cpuMs: 50` + 真死循环 `for(;;){}` | 20 s 客户端超时；**整个本地 workerd 卡在 100% CPU**，之后请求 loader 的任何路由也超时，2 分钟后仍不恢复，只能杀进程 |

结论：

- **本地不执行 `cpuMs`。**
- **本地的 tail 事件里 `cpuTime` / `wallTime` 恒为 0。** 本地没法量 CPU，也没法做「超时被掐」的测试。
- **开发和测试不能依赖本地超时：**
  - 本地死循环会把 dev server 整个拖死。
  - vitest Workers 池大概率同样不执行 `cpuMs`（推断，本次未单独验证）。
  - spec §10 的「沙箱逃逸：死循环必须被终止」测试只能放到线上（或 staging）跑。断言写 outcome `exceededCpu` 和上面的异常原文，**不要断言耗时 ≈ `cpuMs`**。
  - 本地 / CI 只验「超时异常被正确分类成『这次作废、计入连续出错』」，异常用 stub 注入。

## 3. 模块层屏蔽 `Date` / `Math.random`

### 可行写法（已跑通）

主模块由 loader 生成，**按模块求值顺序**分四段：

```js
import { WorkerEntrypoint } from "cloudflare:workers"; // 1. 平台能力，在屏蔽前拿到引用
import BigNumber from "./bignumber.js";                 // 2. 可信库（bignumber.js 初始化时会调 Math.random()，必须排在屏蔽前）
import "./prelude.js";                                   // 3. 屏蔽层
import * as user from "./user.js";                       // 4. 用户脚本（屏蔽后才求值）
export default class extends WorkerEntrypoint { evaluate(input) { /* … */ } }
```

`prelude.js`（[`src/guests/prelude.guest.js`](./src/guests/prelude.guest.js)）要点：

1. **白名单，不用黑名单。** 遍历 `globalThis` 及其原型链上的全部键，白名单外的一律处理：自有属性 `delete`，原型链上继承的用 `{ value: undefined, writable: false, configurable: false }` 遮蔽在 `globalThis` 上，不改共享原型。
   - 白名单只放纯计算用的 ECMAScript 内建和 `console`。
   - 实测删掉 22 个、遮蔽 74 个，失败 0 个，保留 54 个（线上相同）。
   - 黑名单挡不住 `new File([]).lastModified`、`FormData` 里的 Blob `.lastModified`、`Intl.DateTimeFormat().format()` 这类旁路，它们都会返回当前时间（对照组实测确实泄露）。
2. **`Math.random` 换成抛错桩**，`writable: false, configurable: false`。`Math` 对象本身保留。
3. **harden**：冻结白名单内建、它们的 `prototype`、语法可达的内建原型（async / generator / iterator），最后冻结 `globalThis`。防同一 isolate 里多个版本互相污染（§5）。冻结了 91 个对象，跑计算负载没受影响。
4. **关掉 Node 兼容层**：guest 的 `compatibilityFlags: ["no_nodejs_compat", "no_nodejs_compat_v2"]`。
   - compat date ≥ 2026-08-04 时 `nodejs_compat` [默认开启](https://developers.cloudflare.com/workers/configuration/compatibility-flags/#nodejs-compatibility-flag)。
   - 开着的话，`import("node:process").hrtime.bigint()` 能直接拿到纳秒级当前时间，`node:crypto.randomBytes` 能拿到随机数（对照组实测）。
5. **prelude 自己不导出、也不在闭包里留任何被删掉的能力。** 用户脚本能 `import("./prelude.js")`（实测可以，只拿到 `report`），留了就等于送回去。
6. 屏蔽层只是第二道防线。时间由 DSL 的 `time` 序列提供，不需要 fake `Date`；直接删掉就行。

### 绕过矩阵

对照组 = 不加 prelude。✓ = 拿到值，✗ = 抛错。原始数据见 [`results/local/sandbox-*.json`](./results/local/) / [`results/online/sandbox-*.json`](./results/online/)。**线上与本地逐项相同**（时间值除外），唯一差异是 `exports` 自调用那一行。

| 尝试 | 对照组 | prelude + harden + no_nodejs_compat |
|---|---|---|
| `Date.now()` / `new Date()` | ✓ 真实时间 | ✗ `ReferenceError: Date is not defined` |
| `globalThis.Date` / `Reflect.get(globalThis,'Date')` / `getOwnPropertyDescriptor` | ✓ | ✗ `TypeError: Cannot read properties of undefined` |
| `self.Date` | ✓ | ✗ `ReferenceError: self is not defined` |
| 沿 `globalThis` 原型链找 `Date` | 原型链上本来就没有 | 同左 |
| `(()=>{}).constructor("…")()`、`Object.getPrototypeOf(async function(){}).constructor`、`function*` 构造器、`new Function` | ✗ `EvalError: Code generation from strings disallowed for this context`（**平台本身就禁**） | 同左 |
| `eval` / `(0, eval)` | ✗ 同上 EvalError | ✗ `ReferenceError: eval is not defined` |
| `import("data:text/javascript,…")` | ✗ `Error: No such module "data:text/javascript,…"` | 同左 |
| `WebAssembly.instantiate(bytes)` | ✗ `CompileError: … Wasm code generation disallowed by embedder` | ✗ `ReferenceError: WebAssembly is not defined` |
| `performance.now()` / `performance.timeOrigin` | ✓ 真实时间 / `0` | ✗ `ReferenceError: performance is not defined` |
| `Intl.DateTimeFormat().format()` / `.formatToParts()` | ✓ `"Sunday, November 1, 2026 at 12:01:35 AM …"` | ✗ `ReferenceError: Intl is not defined` |
| `new File([], "x").lastModified` | ✓ 真实时间 | ✗ `TypeError: File is not a constructor` |
| `FormData` 里 Blob 的 `.lastModified` | ✓ 真实时间 | ✗ `TypeError: FormData is not a constructor` |
| `Temporal.Now` / `ShadowRealm` | 不存在（这个 workerd 版本） | 同左 |
| `setTimeout` / `scheduler` | 存在 | `undefined` |
| `Math.random()`、经 `getOwnPropertyDescriptor(Math,'random')` 取 | ✓ | ✗ `TypeError: Math.random 在策略脚本中不可用` |
| `crypto.getRandomValues` / `randomUUID` / `subtle.generateKey` | ✓ | ✗ `ReferenceError: crypto is not defined` |
| `WeakRef` / `FinalizationRegistry`（能观测 GC，结果不确定） | 存在 | `undefined` |
| `import("node:process").hrtime.bigint()` | ✓ `1793491295727000000`（纳秒） | ✗ `ReferenceError: Date is not defined` |
| `import("node:perf_hooks" / "node:crypto" / "node:timers" / "node:util")` | ✓ | ✗ `No such module "node:…"` |
| `import("cloudflare:workers")` | ✓ 导出 `abortIsolate, cache, env, exports, waitUntil, withEnv …` | **✓ 仍可导入**（见下；线上相同） |
| `(await import("cloudflare:workers")).exports.default.ping()` 自调用 | 本地 ✓ `"pong"`；**线上 ✗ `Error: internal error; reference = …`** | 本地 **✓ `"pong"`**（设 `subRequests: 0` 也照样能调）；**线上 ✗ 同左**（5 组变体全部抛） |
| `Math.random = …` / `Array.prototype.x = …` / `globalThis.x = …` | ✓ 都写得进去 | ✗ `TypeError: Cannot assign to read only property` / `Cannot add property …, object is not extensible` |

只加 prelude、不关 Node 兼容层时：`node:process` / `node:crypto` / `node:util` 碰巧因为内部用到被删掉的全局 `Cloudflare` / `Date` 而抛错，但 `node:timers` 照样能导入。这是巧合，不能当防线，所以第 4 点（关 Node 兼容层）必须做。

### 静态校验必须挡的（运行时挡不住）

- **`import` / `import()` 一律禁止。** `cloudflare:workers` 是内建模块，运行时没法拿掉，线上照样能导入。它暴露出：
  - `exports`：能 RPC 调用本 Dynamic Worker 自己的入口。线上这条路目前抛 `internal error`，递归自调用绕开 `cpuMs` 的担心在线上没成立。但这是平台现状，不是承诺，仍要挡。
  - `abortIsolate`：能杀掉本 isolate。同一所有者打包的其他版本会一起陪葬。
  - `waitUntil`、`cache`、`tracing`。
- **运行时已经替我们挡住的**：`eval` / `new Function` / 构造器链 / `WebAssembly` 编译（平台禁止从字符串生成代码），以及 `data:` URL 导入。静态校验仍要拦，好给 AI 回可读的错误。
- **静态挡不住、靠运行时兜底的**：死循环（`cpuMs`，有约 2 s 弹性，§2）、单次调用内爆内存（128 MB，§4）。

### 其他实测

- **模块顶层（global scope）禁止生成随机数。** `crypto.randomUUID()` 放在顶层，isolate 起不来，原文：`Uncaught Error: Disallowed operation called within global scope. Asynchronous I/O (ex: fetch() or connect()), setting a timeout, and generating random values are not allowed within global scope.`
- **模块顶层读到的 `Date.now()` / `performance.now()` 是 `0`**（本地、线上相同）。
- **线上时钟在两次 I/O 之间冻结**（[`results/online/clock.json`](./results/online/clock.json)）：
  - 5000 万次纯 CPU 忙循环前后，`Date.now()` / `performance.now()` 都差 **0**；loader 侧同样的循环也差 0。
  - `scheduler.wait(20)` 后 +20 ms，`setTimeout(20)` 后 +20 ms，纯微任务后 +0。
  - 这就是[文档](https://developers.cloudflare.com/workers/runtime-apis/performance/)说的 Spectre 缓解措施。
  - 对照组里，同一次调用中所有时间来源读到的都是同一个值 `1793509952948`（= 05:12:32.948Z，请求开始时的真实时间）。`node:process.hrtime.bigint()` 也只是 `1793509952948000000`，纳秒精度没了。
  - 时钟冻结了，读到的仍是真实时间，回测照样不可复现，所以屏蔽依然必要。
- **本地时钟不冻结**（[`results/local/clock.json`](./results/local/clock.json)）：忙循环前后差 248 ms，`scheduler.wait(20)` / `setTimeout(20)` 后 +22 ms。文档原话：「In local development, however, timers will increment regardless of whether I/O happens or not」。

## 4. 内存上限

- **文档**（[Workers limits · Memory](https://developers.cloudflare.com/workers/platform/limits/#memory)）：
  - 每个 isolate 128 MB，含 JS 堆和 Wasm。
  - 超限后让正在处理的请求跑完，后续请求换新 isolate。
  - 对外返回 Error 1102 `Worker exceeded resource limits`，analytics 里 outcome 记为 `exceededMemory`。
  - Dynamic Workers 文档没单列内存限制。
- **线上**（[`results/online/mem-*.json`](./results/online/)、[`graphql-minutes.json`](./results/online/graphql-minutes.json)）：

  | 场景 | 调用方拿到 | tail | isolate |
  |---|---|---|---|
  | 单次调用里 JS 堆一路涨到 512 MB（`mem-heap-single`） | 当次调用抛 `Error: Worker exceeded memory limit.`（`remote: true, overloaded: true`） | outcome `exceededMemory`，cpuTime 495 / wallTime 506 ms | 重建，之后 3 次调用正常 |
  | 每次调用 +8 MB ArrayBuffer，跨调用累积（`mem-buffer-inc`） | **从不抛内存异常**：9,999 次调用全部成功；`totalMb` 始终没涨到 512，最后一次是 120 | 收到的 48 条全是 `ok` | iso 已变：**静默重建**，模块状态清零后从 0 再涨 |
  | 每次调用 +8 MB JS 堆，跨调用累积（`mem-heap-inc`） | 客户端 300 s 超时，没有 body | — | 推断同上 |

- **`mem-heap-inc` 超时的解读（没有重跑）：**
  - loader 的循环遇到任何异常就 break 并返回。它 300 s 都没返回，说明每次调用都成功了；`totalMb` 也没涨到 512，说明 isolate 被反复静默换掉。
  - GraphQL 分钟数据对得上：05:15–05:18 每分钟约 1,950 次调用、每次约 22 ms CPU，合计约 9.8k 次调用、约 220 s CPU。也就是说它和 buffer 一样，只是每次往 JS 堆填 100 万个 double 更慢，300 s 内没跑到下面说的 10,000 次子请求上限。
  - 没有挂死：客户端断开的那一分钟（05:19）之后流量归零，之后的 `mem-heap-single`、billing A–E、`cpu-forever-*` 全部正常。
- **`mem-buffer-inc` 第 10,000 次调用失败，原因不是内存，而是 loader 自己的子请求上限**：
  - 原文 `Error: Too many subrequests by single Worker invocation. To configure this limit, refer to https://developers.cloudflare.com/workers/wrangler/configuration/#limits`。
  - 之后本次请求里对 Dynamic Worker 的调用全部失败。
  - 也就是说，loader 对 Dynamic Worker 的每次 RPC 都算 loader 本次调用的一个子请求。Paid 默认 10,000 个/次调用，可以调到 1000 万（[Workers limits · Subrequests](https://developers.cloudflare.com/workers/platform/limits/#subrequests)）。
- **准确的 MB 阈值没有钉住**：ArrayBuffer 最后一次成功是 120 MB，和文档的 128 MB 不矛盾。
- **本地**（[`results/local/mem-*.json`](./results/local/)）：
  - 三种方式都涨到 384 MB 不报错、isolate 不重建（`isolateRebuilt: false`），tail outcome 全是 `ok`。
  - **本地不执行 128 MB 限制。**
- **对设计的含义**：
  - **超内存不会挂死请求，也不会拖垮 loader。**
  - 同一所有者的多个版本共用一个 isolate，内存也共用 128 MB。单次调用超限会导致 isolate 重建，同 isolate 里正在跑的其他版本求值会一起失败。所以 owner DO 要逐个 `await` 各版本的求值，异常才能归到对应的版本。
  - **跨调用累积不报错**，「连续出错暂停」抓不到。所以必须让脚本没法跨调用持有状态：脚本体包成函数，`state` 显式传入传出，`globalThis` 和内建都冻结（§3、§5）。引擎自己的模块级缓存也要设上限。
  - 监控上，在入口模块里懒生成一个 isolate id，随求值结果一起返回，owner DO 统计 isolate 重建次数。
  - 「连续 3 次出错就自动暂停」要按版本计数，不能按 isolate 计数。

## 5. 多版本打进一个 Worker + 计费计数

### 打包写法（[`/multi`](./src/loader.js)，[`results/local/multi-*.json`](./results/local/)）

线上结果和本地相同，包括分发、未知版本报错和污染对照（[`results/online/multi-*.json`](./results/online/)）。

- 每个版本一个模块 `versions/<versionId>.js`，导出 `evaluate(input)`。
- 入口模块维护 `versionId → () => import("./versions/<id>.js")` 的映射表（懒加载），RPC 方法签名是 `evaluate(versionId, input)`。
- 实测：
  - 3 个版本交替各调 2 次、30 个版本各调 2 次，分发都正确，懒加载和静态导入两种写法都跑通。
  - 未知版本 id 抛 `Error: unknown version v_missing`，调用方拿到的错误带 `remote: true`。
- **id 规则**：`get(id)` 的 id 必须**由内容决定**，例如 `owner:<ownerId>:<hash(按序排列的活跃版本 id + 引擎版本 + prelude 版本)>`。
  - 文档要求同一 id 必须返回完全相同的代码（[API reference · get](https://developers.cloudflare.com/dynamic-workers/api-reference/#get)）。
  - 本地实测（`/billing?step=E`）：同一 id 换了代码再调，3 次拿到的都还是旧代码 `"v1"`，runtime 直接复用了热 isolate。
  - 线上同一实验拿到的是新代码 `"v2"`。但 E 是在 A 之后 4 分钟才跑的，A 的 isolate 可能已经被回收，不能据此认为「同 id 换代码会生效」。

**跨版本污染（必须 harden）**：版本 A 往 `Array.prototype`、`globalThis` 写东西、改写 `Math.max`。

| | 版本 B 看到的 |
|---|---|
| 不 harden | `[].__polluted === "v_a0"`、`globalThis.__shared === "v_a0"`、`Math.max(1,2) === 42` |
| harden | 版本 A 的三次写入都抛 `TypeError`；版本 B 看到的是 `null` / `null` / `2` |

**模块级状态会跨调用保留**（`calls` 计数 1 → 2）。但文档写明「Two requests are never guaranteed to reach the same isolate」，线上也实测到 isolate 会因为超 CPU 或超内存被换掉（§2、§4）。所以引擎要把脚本体包成函数，`state` 显式传入传出，不能依赖模块变量。

**并发上限**（[Platform limits](https://developers.cloudflare.com/dynamic-workers/platform/limits/)）：一个 DO 内最多 10 个**不同的** Dynamic Worker 同时有请求在跑，普通 Worker 请求内是 4 个。按所有者打包后，每个所有者 DO 只用 1 个，没有压力。

### 计费计数

- **「不同 Worker」的定义**（[Pricing](https://developers.cloudflare.com/dynamic-workers/pricing/#dynamic-workers-created-daily)）：「uniquely identified by its **Worker ID** and **code** — if either changes, it counts as a new Dynamic Worker. The count resets daily.」
  - 同 id 同代码：调用多少次都只算 1 个。
  - 同代码不同 id：每个 id 算 1 个。
  - 同 id 不同代码：每版代码算 1 个。
  - `.load()` 或不给 id：每次调用算 1 个。
  - 每月含 1,000 个，超出每个每天 +$0.002。启动 CPU 和执行 CPU 都计费。
  - 推论：打包后，所有者当天新增或下线一个版本会换 id，当天多计 1 个；一天内不改动就只计 1 个。
  - `load()` 每次调用都计数，**生产只用 `get()`**。
- **线上实测**（[`results/online/billing-count.json`](./results/online/billing-count.json)，05:28 UTC 查询；跑完到查询之间约 4 分钟，入库已完整）：

  | 步骤 | 内容 | 预期计数 | 分钟窗口 `distinctDynamicWorkerCount`（requests） |
  |---|---|---|---|
  | A | 同 id 同代码调 5 次 | +1 | **1**（5） |
  | B | 换 id、同代码调 3 次 | +1 | **1**（3） |
  | C | `load()` 调 3 次 | +3 | **3**（3） |
  | D | 3 版本打包、调 9 次 | +1 | **1**（9） |
  | E | 同 id 换代码 | 看是否 +1 | 窗口里是 7（27）。同一分钟里还跑了 6 个 `cpu-forever-*`，各算 1 个新 Worker、各调 4 次、合计 13,473 ms CPU；27 = 3 + 6×4。所以 E 本身 **+1** |

  - **全天**（`date: 2026-11-01`）：`distinctDynamicWorkerCount` **93**，requests 20,451，`cpuTimeUs` 293,537,516（约 294 s）。
  - 93 和按实验逐个数出来的预期**完全相等**：net 2 + clock 1 + sandbox 5 + multi 4 + 冷启动 60 + warm / backtest 3 + cpu-spin 2 + mem 3 + billing 7（A 1、B 1、C 3、D 1、E 1）+ cpu-forever 6。由此可以确认：
    - 同 id 换代码在日计数里算新的一个，和文档一致。
    - **isolate 重建不增加计数**：被 `cpuMs` 掐后重建了 7 次，单次超内存重建了 1 次，跨调用超内存静默重建了几百次，每个 id 仍只算 1 个。
    - 打包（D）3 个版本、调 9 次只算 1 个，按所有者打包的成本模型成立。
- **账户里能不能查到**：
  - **GraphQL 能查。** dataset 是 `workersInvocationsByOwnerAndScriptGroups`，字段 `uniq.distinctDynamicWorkerCount`，还有 `sum { requests cpuTimeUs }`。
    - 用 wrangler 的 OAuth token（scope `account (read)`）就能查通。
    - filter 支持 `date` 和 `datetimeMinute` / `datetimeFiveMinutes` / `datetimeHour`，所以能按分钟窗口对账。
    - **没有按 script 分组的维度**，只能看账户总数。
    - 这个账户单次查询的时间窗上限是 4w4d，超出报 `cannot request a time range wider than 4w4d`。
    - 有限流：短时间连查约 30 次就撞上 `Rate limiter budget depleted. Please try again after 5 minutes`（[GraphQL limits](https://developers.cloudflare.com/analytics/graphql-api/limits/)）。采指标要按天或小时查，不要逐分钟扫。
    - 升级前 2026-10-04 至 11-01 的查询结果是空数组（[`results/graphql-baseline.json`](./results/graphql-baseline.json)）。
  - **Dashboard**：文档说在 Workers & Pages → Overview，数据只回溯到 2026-06-01。本次没去看。
  - **wrangler 4.148.0 没有对应命令**：`wrangler --help` 的顶层命令里没有 analytics / usage 类命令，`cf` CLI 1.0.0-beta.21 用 `cf cli search` 也没搜到。
- spec §9 的「每天用到的不同 Dynamic Worker 数」指标可以直接用这条 GraphQL 查询，不用自己在 Analytics Engine 里计数。但它只有账户总数：staging 和 production 同账户时分不开，要靠 loader 自己往 AE 打点区分。

## 6. 冷启动与 CPU

负载：`compute.guest.js`。

- **单次求值**：对 1000 根 K 线全量重算 SMA(20) / EMA(50) / RSI(14)，判断交叉，再用 BigNumber 按权益 50% 换算数量和手续费。
- **单次回测**：35,040 根 = 1 年 15m。逐根增量算指标，SMA/EMA 交叉开平仓，3% 止损，每 4 根收一次资金费；账本层全程 BigNumber，逐根盯市。
- 沙箱里打包了 bignumber.js（84 KB 源码）+ 计算模块 + prelude，贴近真实引擎的体积。
- 本地计时不冻结（§3），纯计算的墙钟约等于 CPU。线上以 tail `cpuTime` 为准（只有毫秒精度）。

| 指标 | workerd 本地（墙钟） | 线上 tail `cpuTime` | 线上墙钟 | Node 基线（CPU，`process.cpuUsage`） |
|---|---|---|---|---|
| 冷启动 + 首次求值（新 id） | p50 **4 ms** / p95 **5 ms**（3–6，n=20） | p50 **2 ms** / p95 **4 ms**（最大 5，收到 24/30） | tail `wallTime` p50 3 / p95 7 ms；loader 侧 RPC p50 17 / p95 29 ms（14–34，n=30） | 首次求值 2.2 ms（含 JIT 前解释执行） |
| 同上，外加 64 KB 用户脚本 | p50 **5 ms** / p95 **6 ms**（4–8） | p50 **2 ms** / p95 **5 ms**（最大 7，收到 22/30） | tail p50 3 / p95 6 ms；loader 侧 p50 20 / p95 42 ms（16–58） | — |
| 热求值，含 RPC 往返（n=200） | 平均 **0.16 ms/次**（毫秒精度下 p50 0 / p95 1） | p50 **0** / p95 **0**（最大 2） | loader 量到 200 次合计 0 ms（时钟冻结）；整个请求客户端 351 ms | p50 0.02 ms / p95 0.18 ms |
| 热求值，state 64 KB 往返 | 平均 **0.18 ms/次** | p50 0 / p95 1（最大 2） | loader 侧平均 **2.5 ms/次**（p50 2 / p95 4） | — |
| 单次回测 35,040 根（n=5，同一 isolate） | p50 **21 ms** / p95 **31 ms** | 首次 **110 ms**，之后 **48–62 ms**（p50 62 / p95 110） | p50 67 / p95 169 ms | 首次 57 ms，之后 p50 22 ms / p95 31 ms |

- 三边回测结果逐位相同：`trades: 350, equity: "6887.249881", maxDd: 0.33995898270534586`。同一份脚本在 Node、本地 workerd、线上算出同样结果。
- 线上 CPU 大约是本机 Mac 的 2–3 倍（回测 48–62 ms 对 21–22 ms）。
- 64 KB `state` 往返，线上每次调用多约 2.5 ms 墙钟（本地是 0.02 ms），CPU 不变。
- **启动 CPU**：
  - 冷调用的 tail `cpuTime` 只比热调用多约 1 ms。loader 看到的冷调用 RPC 是 17 ms，而 tail `wallTime` 只有 3 ms。说明启动开销（含 84 KB bignumber 的解析）大部分不在 tail 的 `cpuTime` / `wallTime` 里。
  - 启动 CPU 是否计入 `cpuMs`，这次没法分离。启动只有毫秒级，而掐断本身有约 2 s 的弹性（§2），对上限怎么设没有影响。
- **线上 loader 侧的墙钟只能作参考**：loader 的 `Date.now()` 同样只在 I/O 处前进（bench-warm 200 次调用量到合计 0 ms）。
- **tail 投递不可靠**：
  - loader 用内存 Map 收 tail，线上只收到一部分：bench-cold 36/60、cpu-spin 0/4、mem-buffer-inc 48/~10k。
  - tail 可能投到别的 loader isolate，也可能晚于等待窗口才到。
  - 所以 SIGLA-1870 的 StrategyTail 要直接落到 DO / AE，不能靠内存，求值也不能等 tail。

## 7. 对 spec §2 上限、§7 估算的校准

数据来自线上实测，本地和 Node 基线作对照。

| §2 上限 | 实测依据 | 建议 |
|---|---|---|
| 脚本 ≤ 64 KB | 线上 64 KB 用户脚本让冷调用 tail CPU p95 多 1 ms，loader 侧 p50 多约 3 ms | **维持** |
| `state` ≤ 64 KB | 线上 64 KB 状态往返每次多约 2.5 ms 墙钟，CPU 不变 | **维持** |
| 单次求值 CPU ≤ 100 ms | 线上 1000 根三指标 + BigNumber：冷 p95 4–5 ms，热 ≤ 2 ms | **维持**，`cpuMs: 100`，余量 ≥ 20 倍。注意首次超限实际要到约 2.2 s 才掐（§2） |
| 单次回测 CPU ≤ 30 s | 线上 1 年 15m（35k 根）48–110 ms CPU；可回溯最长的 15m 段（S3 补到 2025-07 起约 16 个月，≈ 46k 根）推算 ≤ 150 ms | **收紧到 5 s**（`cpuMs: 5000`），对最坏的首次运行仍有 30 倍以上余量。30 s 正好是 Paid 计划的默认 CPU 上限，作为业务上限偏松，滥用脚本的成本上限高 6 倍。按 §2 的弹性公式外推，失控回测在新 isolate 上大约 12 s 被掐（外推值，未实测） |

§7 成本估算里「单次求值约 10 ms CPU、单次回测约 1 s CPU」的假设偏高一到两个数量级，线上实测约 1–5 ms / 50–110 ms。这不改变结论：成本的大头仍是「每个不同 Dynamic Worker 每天 $0.002」，CPU 费用可以忽略。被掐的失控调用每次按约 2–3 s CPU 计费，量级也可以忽略。

spec 本身这次没改，建议由 SIGLA-1870 一并回填。

## 对 SIGLA-1870 的落地口径

1. WorkerCode 固定这样配：
   ```
   {
     compatibilityDate,
     compatibilityFlags: ["no_nodejs_compat", "no_nodejs_compat_v2"],
     globalOutbound: null,
     limits: { cpuMs: 100 /* 求值；回测 5000 */, subRequests: 0 },
     env: {},
     tails: [ctx.exports.StrategyTail({ props })],
   }
   ```
   只用 `get(contentHashId, cb)`，**不用 `load()`**。只走 RPC 方法，不用 `fetch` 入口。
2. 模块顺序：平台 import → 可信库（BigNumber / 引擎核心）→ `prelude`（白名单 + `Math.random` 桩 + harden）→ 用户版本模块（懒加载）。可信库要审一遍，确认没有在屏蔽前把危险能力缓存后再暴露给脚本（例如 bignumber.js 初始化时会调用 `Math.random`）。
3. 静态校验禁止所有 `import` / `import()`、`eval` / `Function`、`Date` / `Math.random` / `crypto` / `performance` / `Intl` / `WeakRef` 等标识符。
   - `cloudflare:workers` 线上仍能导入（`abortIsolate` / `waitUntil` / `cache` 都在），运行时挡不住，靠这一层挡。
   - 死循环静态挡不住，靠 `cpuMs` 兜底。
4. 脚本体包成函数逐次调用，`state` 显式传入传出，同 isolate 的模块状态不可依赖。这同时也是内存防线：跨调用累积超内存不会报错，只会静默换 isolate（§4）。
5. 异常按原文分类，**不要按 `overloaded` / `remote` 分类**：超 CPU 和超内存都带 `overloaded: true`，`remote` 时有时无。

   | 情形 | 调用方拿到的原文 | tail outcome | 分类 |
   |---|---|---|---|
   | 超 CPU | `Worker exceeded CPU time limit.` | `exceededCpu` | 本次作废，计入该版本连续出错，不重试 |
   | 单次调用内超内存 | `Worker exceeded memory limit.` | `exceededMemory` | 同上 |
   | 跨调用累积超内存 | 无异常 | — | 靠 isolate id 变化计数监控 |
   | loader 子请求超限 | `Too many subrequests by single Worker invocation. …` | — | 引擎 bug，不计版本错误 |
   | 未知版本 | `unknown version <id>`（引擎自己抛） | `exception` | 引擎 bug |

6. 调用方式：
   - owner DO 逐个 `await` 各版本的求值，这样超 CPU / 超内存的 isolate 重建只会让当前这个版本出错，异常能归到对应版本。
   - 回测整段一次 RPC，不能按根调用。
   - 记住 loader 每次调用（请求 / alarm）有 10,000 个子请求的预算，每次 Dynamic Worker RPC 都算一个；真不够再在 `apps/strategy` 的 wrangler 配置里调 `limits.subrequests`。
7. StrategyTail 直接写 DO / AE，求值路径不等 tail。tail `cpuTime` 只有毫秒精度。如果要把 100 ms 当成严格的业务上限，可以事后用 tail `cpuTime` 判定超限并计错；`cpuMs` 本身首次超限要到约 2.2 s 才掐。
8. 出错计数按版本算。本地和 CI 不执行 `cpuMs` 和内存上限，tail `cpuTime` 也是 0。逃逸测试里的「死循环 / 超内存被终止」只能在线上或 staging 跑，断言 outcome 和异常原文，不断言耗时；本地死循环会卡死 workerd，测试里必须避免。

## 线上复跑（已完成，2026-11-01）

大佬把账户升到 Workers Paid 后，于 UTC 2026-11-01 05:12–05:24 跑完：

```sh
cd docs/spikes/strategy-dynamic-workers
../../../apps/bot/node_modules/.bin/wrangler deploy        # version 02b30c48-7249-42af-9fb8-b499a166e7ce，只建 workers.dev，无其他绑定
node run.mjs https://sigla-spike-strategy-dynamic-workers.forsigner.workers.dev online --billing
node billing-count.mjs online 2026-11-01                   # 05:28 查，入库已完整
```

- 实际新建 93 个不同的 Dynamic Worker（原先估约 75 个，少算了），仍在每月含 1,000 个的额度内。requests 20,451，CPU 约 294 s，大头是两个跨调用内存实验（约 2 万次调用、约 270 s）。
- `mem-heap-inc` 客户端 300 s 超时，没有重跑。GraphQL 分钟数据足以解释它的行为（§4）。
- 当前状态：spike Worker 已于 UTC 2026-11-01 05:40 删除（`wrangler delete --name sigla-spike-strategy-dynamic-workers`），
  `wrangler deployments list` 复查返回 10007（不存在），线上不留任何 spike 资源。要再跑一轮就重新 `wrangler deploy`，跑完再删。
