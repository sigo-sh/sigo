---
status: accepted
date: 2026-07-02
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0316-ci-off-shared-host-node-default-tests-sharded-runner-smoke-gate
codified_in: []
---

# 测试分层策略：三层（unit / 集成 / e2e）贴架构缝 + 分层共享 test-kit

## Status

accepted（2026-07-02 `/grill-me` 会话定案）。**不推翻既有测试**——现有 ~190 单测 + 两层 e2e（[ADR-0050](./0050-e2e-two-tier-deterministic-network-mock-and-live-testnet.md)）继续有效；本 ADR 补的是**缺失的中间层（进程内集成）+ 统一选层判据 + 支撑集成层的共享 test-kit**，让「新功能该写哪种测」有唯一标尺。落地序列见文末「实施计划」。

2026-11-17 修订：「不拆执行、不拆 env」与 Considered Options C 被 [ADR-0316](./0316-ci-off-shared-host-node-default-tests-sharded-runner-smoke-gate.md) §1 取代——共享预设改为 vitest `projects` 分 env（`.test.ts` 默认 node、`.test.tsx` jsdom），选层判据不变（SIG-44）。

## 背景

仓库测试其实**已经分层**（单测跨 8 context/多 package、确定性 e2e 进 CI、Live e2e 手动、mobile vitest+Maestro），但存在三处结构性空白：

1. **没有显式的「集成层」判据**：介于「内核单模块纯函数」与「整壳浏览器 e2e」之间的**多模块接线**测试（decode→投影、draft→estimate→submit、headless hook 重算/reset），现状要么被塞进昂贵的浏览器 e2e，要么根本没测。缺一条「新功能选哪层」的统一标尺 → 每个 context 各写各的。
2. **集成层缺工具箱**：进程内集成测需要 fake transport + 录制帧 fixture + entity 工厂，仓库现在没有——e2e 那套录制（`e2e/mocks/recordings/*.json`）绑在 Playwright route 边界，进程内 vitest 用不了；各 context 都在 inline 手搓测试数据。**没有工具箱，集成测写几个就会有人放弃、退回写 e2e。**
3. **零散弱点**：mobile 无 vitest config（跑 node env，没 jsdom/lingui，静默弱测）；无覆盖率门槛；`utils` 等包零测试；CI 仍钉 pnpm 8.15.4（本地已升 10）。

核心洞察：这是 HL **下游客户端**——产品价值 = **有没有把 HL 的数学和语义抄对**。funding 符号错一个、tier deduction 递推错一步 = 真金白银 bug。这类 bug 绝大多数**在纯函数层就能复现**，应压到最便宜的层测；只有「整壳接起来对不对」「真签名被不被 HL 接受」才不可约地要浏览器 / 真网络。分层的目的就是把每个 bug 逼到能抓到它的**最低**层。

## 决策

### 判据（唯一标尺）

两根轴，贴着架构缝（React-free 内核 `domain/application/infrastructure` · `ui/` · `apps/*` 壳）：

1. **开不开浏览器**
2. **测单模块 还是 多模块接线**

**铁律（双刃）**——

- **逻辑不许上浮**：能被低层抓到的 bug，绝不放到高层测（纯函数能复现的 bug 不准用 e2e 测）。
- **装配不许下沉**：只有真浏览器才现形的装配与旅程（跨 provider 接线 / 路由 / overlay / iframe / 点击→渲染→写），低层永远兜不住，**必须上 e2e；漏一条 = 真盲区**。

判据永远反过来问：**这个故障最低能在哪层复现**——那层就是它的家。再高一层是浪费（慢/飘/贵），再低一层是盲区（根本抓不到）。

> ⚠️ 现有载体（本 ADR 早期表述、e2e skill、coding-standards/testing.md、pureCore nudge）历史上**只强调下行那刃**，易把 agent 一路往下引、漏写装配旅程（2026-07-09 补 6 条确定性 spec 正是填这一刃的盲区，见 [ADR-0050 Addendum](./0050-e2e-two-tier-deterministic-network-mock-and-live-testnet.md)）。上行刃与下行刃**同等是铁律**。

### 三层

| 层 | 边界 | 工具 / env | 归属 |
|---|---|---|---|
| **unit** | 内核**单**模块，依赖 fake，无浏览器 | vitest（jsdom） | calculator（PnL/强平/IM-MMR/funding，镜像 HL 公式）· value object（Cloid/Nonce）· 读模型 entity 归一化投影 · 纯 application helper（buildOrderEstimate/closePlan/skew） |
| **集成** `*.integration.test.ts` | **多**模块真接线 or headless hook 渲染，进程内**无浏览器**，**与 unit 同 config 同执行** | vitest + `FakeSubscriptionClient`（配**真** transport）/ `@testing-library` | decode↔投影字段契约 · draft→estimate→下单 payload 形状 · hook 切币重算/reset（如 [perps-subscription-hooks-reset-on-coin-change] 那类） |
| **e2e** | 整壳**真浏览器**，保持**薄** | Playwright（[ADR-0050](./0050-e2e-two-tier-deterministic-network-mock-and-live-testnet.md)） | 确定性层（网络 mock + `DEV_AUTO_AUTH`，进 CI）：路由/拼页/provider 组合/driver.js overlay/chart iframe/关键旅程 · `@live` 层（真 testnet + wallet-mock，2~4 冒烟）：真签名活路径 |

### 选层决策流程（新功能来了照此走）

1. 公式 / 语义 / 投影？→ **unit**，且**钉 HL 真值**（spike/testnet 录的数字，不是脑补期望值）。
2. bug 在模块边界（decode→投影 / draft→estimate→submit / hook 重算）？→ **集成**（进程内 fake transport）。
3. 只在真浏览器现形（路由 / 布局 / overlay / iframe / 点击→渲染）？→ **确定性 e2e**。
4. 碰真签名 / 真网络语义？→ **`@live` e2e**。

### 集成层的命名与执行

- **同目录 `*.integration.test.ts` 后缀**：一眼可见于文件树、PR diff、vitest 输出行。承认这是**自定义约定**（社区无此标准），仅为可读性。
- **不拆执行、不拆 env**：与 `*.test.ts` 在同一 vitest config（jsdom）下一起跑。纯数学跑 jsdom 只是略慢，不值得为它上 vitest `projects` 把「单独执行」引回来。
- **不建独立顶层 `test/` 目录**：守 DDD 垂直切片，test 贴着被测代码。

### 共享 test-kit（按最佳实践一次铺齐；分两层守依赖方向）

test-kit 是**刻意设计的基础设施**（不适用 YAGNI 的「投机抽象」约束），但**必须按依赖方向拆两层**，否则倒置依赖：`Position`/`Order` 住在 context，而 `shared-kernel ← context` 单向，集中放 shared-kernel 会让它反向依赖 perps。

| 落点 | 放什么 | 依赖方向 |
|---|---|---|
| **`@sigla/shared-kernel/testing`**（子出口，隔离不进生产 bundle） | `FakeSubscriptionClient`（`@nktkas` `SubscriptionClient` 替身，**配真 `HyperliquidTransport`** 用，`push(method, params, data)` 喂帧）· 后续：写路径 `FakeExchangeClient`、录制原始 WS 帧 fixture + loader | 谁都能依赖 ✓ |
| **`@sigla/<context>/testing`**（每 context 自持） | 该 context 的 **entity/投影工厂**（`makePosition`/`makeOrder`），建在 shared-kernel/testing 之上 | context → shared-kernel ✓ |

- 录制帧是 **wire-level**（transport 扇出的原始帧）归 shared-kernel；各 context 在自己集成测里挑关心的 channel 解码（对齐 [ADR-0008](./0008-single-ws-connection-transport-fanout.md)）。
- **同一份录制 ground truth 三层共用**（unit 喂单帧 / 集成喂帧序列 / e2e Playwright 回放）——把现有 e2e 复用 `deriveDevAgentPrivateKey` 保持同步的思路推广成「唯一真值源」。

### 附带清理（非取舍，随实施带上）

- **D3 覆盖率**：只对 money math（`**/domain/calculators/**` + `**/domain/entities/**`）设 ~90% 行覆盖地板并**进 CI**；不设全局 %（避免诱导测 getter 凑数）。
- **D4 零测包**：`utils`（有逻辑）→补；`uikit`（纯视觉原语）/ `charting-library`（第三方封装）→不补。
- **D5 mobile**：补真 vitest config（jsdom + lingui macro pass，拉平内核测）；App 补 `testID` 喂 Maestro（现 0 testID 只能靠可见文字）；RN 组件测延后。
- **工具链**：CI pnpm 8.15.4 → 10（本地已升）+ Node 版本对齐本地。

## Considered Options

- **A 维持现状（隐式分层，无判据）**：改动零，但「新功能选哪层」无标尺，集成场景继续要么塞 e2e 要么漏测。**否**——空白没补。
- **B 拿确定性 e2e 当集成层**：复用现成基建，但每条 e2e 要真浏览器 + 真 vite + 串行 worker，比进程内贵 10~100×，且飘。把跨模块契约检查**下沉进程内**才是 ROI 最高的优化。**否**。
- **C 集成层单独执行 + vitest `projects` 分 env（node/jsdom）**：更「正规」，但用户明确不需要单独调度，拆执行只增复杂度。**否**——共用一套 jsdom config 足矣。
- **D test-kit 集中放一个包（含各 context 的 entity 工厂）**：写测方便，但让 shared-kernel 反向依赖 context，违依赖方向铁律。**否**——拆 shared-kernel/testing + 各 context/testing 两层。
- **E test-kit 从第一个集成测里按 YAGNI 抽取**：每件工具有消费者背书，但测试地基属刻意设计的基础设施，一次协调好优于野蛮生长。**否**（本场景明确不套 YAGNI）——按最佳实践一次铺齐。
- **F 覆盖率设全局 % 门槛**：数字好看，但诱导为覆盖率而测（测 getter/格式化凑数）。**否**——只钉 money math。
- **G 集成测接缝：fake transport vs fake SDK client**：落地时发现集成层其实**已部分存在**（perps 的 `marketData.flow.test.ts` / `orderPlacement.flow.test.ts`），且已用「**真 `HyperliquidTransport` + fake SDK `SubscriptionClient`**」模式——比「fake 掉 transport 直喂 handler」多覆盖真 transport 的 refcount/fan-out 生命周期，保真度更高。**采用 fake-client**（提取为共享 `FakeSubscriptionClient`），弃 fake-transport（原 ADR 草案的 `FakeTransport` 命名随之作废）。既有 `.flow.test.ts` 一并重命名为 `.integration.test.ts` 归口。

## 后果

- **正**：新功能选层有唯一标尺（决策流程 + ADR）；跨模块契约 bug 下沉到便宜快稳的进程内集成层，e2e 收敛回「整体接起来 + 真签名」；money math 有覆盖率地板守真金白银路径；mobile 内核测拉平不再静默弱测。
- **负 / 成本**：需一次性建分层 test-kit（录制帧 loader / 写路径 `FakeExchangeClient` 最费工）；`*.integration.test.ts` 是自定义约定，靠 review + ADR 维持一致（无工具强制）；录制帧有保鲜成本（与 e2e 共用同一 ground truth，漂移探针兜底）。
- **中立**：集成层与确定性 e2e 有**部分重叠**（都验多模块接起来）——判据是「需不需要浏览器」：需要浏览器才现形的（路由/布局/overlay/iframe）留 e2e，纯逻辑接线下沉集成。重叠处以「最低层能抓到就放最低层」裁决。

## 实施计划

1. **本 ADR**（唯一真值源）——落地后在 `CLAUDE.md` 任务路由表 + `coding-standards` skill 加「选层决策树」指针（守 [agent 能力须配发现入口] 规矩）。
2. **test-kit 地基**：`@sigla/shared-kernel/testing` 子出口（`FakeSubscriptionClient`✅；后续 `FakeExchangeClient` + 录制帧 loader）→ 首个消费 context（perps）的 `@sigla/perps/testing`（`makePosition`✅ entity 工厂）。**已完成**：提取 `FakeSubscriptionClient`、perps 三个集成测（marketData / account / orderPlacement）归口 `.integration.test.ts` 并接共享原语（读路径两个）。
3. **铺开集成测**：**已完成**——outcome / spot 各补第一个 `.integration.test.ts`（证 `FakeSubscriptionClient` 跨 context 复用）；orderPlacement reconcile 块内联 fake 收编（三处内联全归口）。**剩**：perps headless hook（useOrderEstimate 切币重算）补 `.test.tsx`；写路径 `FakeExchangeClient` 提取（待 spot/outcome 写测拉动）。
4. **附带清理**：**已完成**——D5 vitest config 拉平（7 context + widgets 接 createVitestConfig；shared-kernel 刻意留 node）；D3 覆盖率门进 CI（选项 1：只 perps calculators+entities ≥90%）；D4 utils 补 errorMessage 测；工具链 CI pnpm 8.15.4→10.34.3（修 lockfile v9 不兼容）。**剩**：D5 mobile vitest config + testID；spot/outcome entity 覆盖率债（补测达标后纳入门）；Node 保持 20 LTS（无本地目标声明）。
5. **发现入口**：**已完成**——AGENTS.md 任务路由表加「选测试层」指针接本 ADR。
