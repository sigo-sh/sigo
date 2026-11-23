---
status: accepted
date: 2026-09-14
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# headless 层禁 render 期派生：复杂度护栏的形态

## Status

accepted（2026-09-14，[SIGLA-697](https://linear.app/forsigner/issue/SIGLA-697) 裁定）。实现票 [SIGLA-701](https://linear.app/forsigner/issue/SIGLA-701)。

不 supersede 任何 ADR。与 [`0020-react-doctor-as-agent-guardrail.md`](./0020-react-doctor-as-agent-guardrail.md)（⚠️ 编号 0020 有歧义，见 [README](./README.md)，故此处按文件名引）同族但**不重叠**：react-doctor 守的是 React 侧写法（手动 memo / useEffect 决策树 / 派生进 state），本 ADR 守的是**算法复杂度与派生落点**，react-doctor 对这两样一条都拦不住。与 [ADR-0051](./0051-test-layering-unit-integration-e2e-and-shared-test-kit.md) 的测试分层交界：本 ADR 新增的计数断言属**单元层**。

## 背景

[ADR-0129](./0129-account-read-projection-descends-into-feed-store-headless-hooks-are-not-compute-sites.md) 修的是三处具体代码；本 ADR 回答的是**为什么它会长出来、以及凭什么它不会再长回来**。

盘点结论：headless 层至今**没有任何机器闸**拦「在 hook 函数体里建实体 / 建投影 / 解码」。粗扫 `contexts/*/src/headless` 命中 8 处 render 期 `new <Entity>`（`outcome` / `perps` / `portfolio` / `prediction` 各有），而 179 个 headless 文件里只有 15 个用 `useMemo`——不是因为都对，是因为 React Compiler 已开、大家默认「不用手写 memo」，于是**「不该算」和「不用 memo」被混成了一句话**。

这类缺陷的三个性质决定了护栏形态：

1. **单测看不见**：`AccountModeSummary.test.ts` 全绿的同时线上在跑 O(dex × market)——断言的是结果对不对，不是算了几次。
2. **review 看不见**：`tokenMarkUsdc(token, markets)` 这一行读起来完全正常，要发现问题必须同时想到它的两个调用点各在一个 5 次循环里。
3. **设备上量得到，但代价高且不稳**：要起 simulator、要进过 portfolio 一次、绝对数还被 `__DEV__` 放大。

## 决策

### 决策 1：复杂度计数单测是权威档（CI，零设备）

vitest，`contexts/` 层。断言的**不是耗时，是次数**——次数与机器无关、与 build 模式无关，所以能进 CI 且不 flaky。首批三条（SIGLA-698 落）：

- `SpotUsdcMarketIndex` 在同一拓扑快照下**构造 ≤ 1 次**
- 一次 `buildAccountModeSummary` 的 `BigNumber` 构造次数 = **O(dex + balance)**，**与市场数无关**——判据是「1 个市场 vs 500 个市场两组入参，次数不变」
- `markFor` 查表次数 = O(distinct collateral token)

🔑 **两组入参对比是这条护栏的核心技巧**：它断言的是「复杂度的阶」，而不是某个魔法常数。后者会随业务字段增减而 flaky，前者只在**复杂度真的退化**时才红。

计数模板写进 [`test-evidence.md`](../agents/test-evidence.md)，供后续派生点照抄。

### 决策 2：ESLint 闸拦「render 期派生」，error 级

罩面 `contexts/*/src/headless/**`（非测试）。禁：

- `new <Entity>()`——白名单 `Map` / `Set` / `BigNumber` / `Date`（这几个在 selector 与纯函数里是合法工具）
- `decode*(...)` 调用
- `.map(...)` / `.filter(...)` 建投影并直接进返回值

合法落点：React Query 的 `select`、store 的派生层、`useMemo`（Compiler 覆盖不到的边界）。

形态与 `BARE_RN_IMAGE_BAN` / `FLASH_LIST_SINGLE_DOOR_BAN` 同型（仓根 `eslint.config.mjs` 常量 + **error 级** + 零白名单绕路），并接进 `pnpm arch:rule-fixtures` 做**捕获率红绿环**（阳性必红 + 阴性对照必绿）——规则日后失活时 CI 会告诉你捕获率掉了，而不是静默变 dead infra。

🔴 **不给闸加路径白名单绕过**。要例外就改闸的判据并补 fixture。

### 决策 3：设备档 smoke 明确**不是** SIGLA-582 口径

`agent-device` 可重跑脚本（`.ad`）+ CDP 50ms 心跳注入，一条命令量「逛一圈 5 tab 后静置 15s 无单次 block > 250ms」。

口径限制在**脚本头与文档里同时写明**：

- 🔴 [SIGLA-582](https://linear.app/forsigner/issue/SIGLA-582) 的判官钉死在 Apple 工具链 + 本仓自校准（原生触摸 → 首次可见像素、Power Profiler 且 `charging=false`）。掺第三方采样就是换口径填绿。
- 故本脚本**不进 `tooling/test-evidence` 看板、不进 CI、不进 582 的任何格子**，只做冒烟：回答「有没有秒级 block」这一个是非题。
- dev build 的绝对 ms 被 `__DEV__` 放大，数字只在同一 build 内横向比较有意义。

这条与 [`diagnose-mobile`](../../.claude/skills/diagnose-mobile/SKILL.md) 既有的边界一致（该 skill 的性能数一律是二等证据）。

### 决策 4：三档分工写死

| 档 | 守什么 | 在哪跑 | 权威性 |
| --- | --- | --- | --- |
| 计数单测（决策 1） | 复杂度的阶不退化 | CI，零设备 | **权威** |
| ESLint 闸（决策 2） | 派生不回到 render 路径 | CI + pre-commit | **权威** |
| 设备 smoke（决策 3） | 有没有秒级 block | 人工，simulator | 冒烟 |
| SIGLA-582 口径 | 真实用户可感指标 | 真机 + Apple 工具链 + release 包 | 权威（但不由本 ADR 产出） |

## 后果

### 得到

- 「复杂度不许退化」从口头约定变成红绿
- 新增派生点有可抄的计数模板 ⇒ 护栏的边际成本接近零
- 闸有捕获率自检 ⇒ 不会静默失活

### 代价与风险

- 决策 2 的三类判据里，`.map()` 建投影那一条**最容易误伤**（selector 里做一次轻量 map 是合法的）。缓解：判据限定「建投影**并直接进返回值**」，且落地时以真实工作树零误伤为准——若误伤面大，收窄判据而不是加白名单。
- 计数单测需要注入计数器（包装构造器 / spy），会让被测函数的测试 setup 更重一点。接受。
- 决策 2 拦不住的等价绕路：把派生搬进一个自定义 hook 再在 headless 里调它（罩面仍在 `headless/**` 内，故仍会命中）；但**搬到 `application/` 层再被 hook 调**就绕过了。这是已知缺口，不是刻意豁免——`application/` 是 React-free 的，那里的纯函数本身没错，错的是「每 render 调一次」，而调用点仍在 `headless/**` 受闸罩面内。

### 复核触发条件

1. 决策 2 落地后一个月内若出现 ≥3 次「合法写法被误伤、只能改判据」⇒ 重审判据的三类划分。
2. React Compiler 未来若能跨 hook 边界做记忆化（当前不能，因为上游返回新身份是**合法**的）⇒ 重审决策 2 是否还需要，但决策 1 与之无关，保留。
3. 若 `diagnose-mobile` 的 CDP 心跳法被证明与 582 口径的真机数有稳定相关性 ⇒ 仍**不**并入 582，只在本 ADR 里升级为「一等冒烟」。
