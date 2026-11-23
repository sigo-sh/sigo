---
name: e2e
description: Playwright E2E 用例编写工作流。在编写/修复/审查 E2E 测试时激活。核心：选层分诊 → 定断言目标（唯一确认门）→ grounding 三查 → 照 seed 写 → 红绿双证 → 护栏收尾。轻流程、重判断、双向验证。
---

# E2E 用例编写工作流

AI 时代写 e2e，瓶颈不在生成代码，在三处判断：**该不该上 e2e 层、断言钉在哪、测试会不会假绿**。流程围绕这三处设卡；代码生成是中间的廉价机械步。

harness 细节（两层/术语/fixture/hlMock/scenarios/录制）的唯一权威 = [`apps/web/e2e/README.md`](../../../apps/web/e2e/README.md)——本 skill 只管流程，不复述 harness。

## 场景分流

| 意图 | 路径 |
|---|---|
| **写新测试** | 走完整六步（下文） |
| **修复现有测试** | 跑 → 读错误栈/截图 → 读源码确认 DOM → 修 → 重跑（全局累计 ≤3 次，超了停下给根因分析）。失败先查 `mocks/`——数字/态不对多半是 mock 数据，不是应用 bug |
| **审查/优化现有测试** | 读 → 提建议 → 确认 → 改 → 验 |

## 六步流程（写新测试）

```
0 选层分诊 → 1 定断言目标【确认门】→ 2 grounding 三查 → 3 照 seed 写 → 4 红绿双证 → 5 护栏收尾
```

### 0. 选层分诊（最容易被跳过、价值最高）

先问「这个 bug 最低能在哪层抓住」，按下面三条判据分诊（判据源 ADR-0051）：

- 计算/公式错 → **calculator 单测**（`contexts/*/domain`）
- hook/store 状态流转 → **integration**（`*.integration.test.ts` + `FakeSubscriptionClient`）
- 只有**跨 UI↔网络边界的用户流程**才配 e2e 槽位（串行 worker + dev server，最贵的层）

很多「帮我测 XX」的正确答案是不写 e2e——分诊出低层就直接分流走，说明理由。

**反向自查（同等重要，别只往下压）**：e2e 是**唯一**能抓「跨 provider 装配 + 用户旅程」的层，漏写 = 真盲区（ADR-0051 上行刃）。新增/改动下列任一，必须问「这条旅程有 e2e 兜吗」：

- **新路由 / 页面装配**（整页白屏面）
- **写路径旅程**：表格/列表 → 按钮 → 确认 dialog → `/exchange` 请求 → UI 回写（下单/撤单/平仓/改单/调保证金…）
- **拒单 / 错误 UX**：请求失败/被拒 → error toast 渲染 + 表单保活 + 无幽灵态
- **overlay / iframe**（driver.js / TradingView）在真实数据下不崩
- **i18n 运行时切换**（懒加载 catalog 重渲）

### 1. 定断言目标（唯一确认门）

一条 e2e 的价值 = 它守什么回归。原则：**断言钉在最强边界**——本仓即「提交给 `/exchange` 的 payload 字段」（方向 `b`/量 `s`/价 `p`/TIF/`r` reduceOnly，协议真相），UI 只断到成功反馈（`expectSuccessToast`）。渲染类冒烟则断关键锚点 testid 可见 + 内容非空。

产出三行给大佬确认（**门只设这，后面全机械不再打断**）：

```
场景：限价买单提交
断言目标：/exchange payload p=输入价、tif=Gtc、b=true、s=数量；UI 成功 toast
mock 场景：确定性基线即可（TradingReady、空仓）／需 scenarios.accountWithPositions()
```

拿不准断言目标或场景边界时先问，不要静默选。

### 2. grounding 三查（写码前，杜绝凭记忆编）

1. **selector**：grep app 源码拿 testid（`apps/web/src/pages/<域>/`），再用 **`verify` skill 起 app 现验存在**——写进 spec 的每个 locator 都必须在活页面上确认过。⚠️ 那条路看到的是**真网络态**（不装 hlMock）：基线元素能验；**依赖 mock 场景才渲染的元素**（如 override 持仓后才出现的行）验不到——源码确认 testid 后交给红绿证，或 spec 写好用 `e2e:headed`/`e2e:ui` 观察。
2. **mock 覆盖**：这条流程要打的 `/info` type / WS channel，读 [`mocks/hlMock.ts`](../../../apps/web/e2e/mocks/hlMock.ts) 确认都兜住了——漏兜的 type 落空结构，可能连锁崩（candleSnapshot 白屏教训）。缺 ground truth → `pnpm -C apps/web e2e:record` 从真 testnet 录（或手写 override 最小 shape）。
3. **前置态**：确定性基线（TradingReady、空仓空挂单、confirm 必弹）够不够；不够用 `test.use({ hlMock })` override 或 `scenarios.*()` 注入录制账户。

定位器约定（**本仓覆盖通用优先级**）：`getByTestId` / `getByRole` 优先，**禁依赖 i18n 文案**（`getByText` 换语言即碎）。元素缺 testid 且结构定位脆 → 同一元素**猜 2 次就停**，直接在前端加 `data-testid`（一行，比脆 locator 便宜）。

### 3. 照 seed 写

- 克隆 [`specs/seed.spec.ts`](../../../apps/web/e2e/specs/seed.spec.ts) 起手：`import { test, expect } from "../fixtures/test"` 天然继承 hlMock + DEV_AUTO_AUTH。
- 一文件一场景；文件名 `<feature>.spec.ts`；describe/test 名用中文。
- 文件头块注释讲清**这条 spec 守什么回归**（背景 + 断言目标），照 `chart-position-render.spec.ts` 的样子。
- 场景数据全走 `test.use({ hlMock: {...} })` / `scenarios.*()`，不打真网络。
- 共享断言用 `e2e/helpers.ts`（如 `expectSuccessToast`）；测试内**禁条件分支**（确定性层一切已知；`@live` 的非确定分支 `eslint-disable` 带理由）。
- 真网络/连接流归 Live 层：标题带 `@live`，用 `../fixtures/live`，不进 CI。

### 4. 红绿双证（防语义假绿的唯一解药）

- **绿证**：`pnpm -C apps/web e2e` 通过。
- **红证**：故意破坏一次断言目标（改错期望值，或 override 让 mock 回错数据），确认测试**真的会红**，然后复原再跑绿。行为断言（payload/状态变化）**必做**；纯渲染冒烟可豁免但要注明。

lint 护栏只能拦「漏 await」这类语法假绿，拦不住「断言钉错地方」的语义假绿——红证 30 秒，是后者唯一解药。

### 5. 护栏收尾

`pnpm exec eslint "apps/web/e2e/**/*.ts"` 零 error（playwright 规则 + no-floating-promises 均 error）。修复循环全局 ≤3 次，超了停下来给大佬：错误信息 + 已试方向 + 根因分析。

## 命令

```bash
pnpm -C apps/web e2e                                    # 确定性套件（webServer 自动拉起 dev）
pnpm -C apps/web exec playwright test specs/<file>.spec.ts --grep-invert @live   # 单 spec
pnpm -C apps/web e2e:headed                             # 观察交互
pnpm -C apps/web e2e:ui                                 # UI 模式调试
pnpm -C apps/web e2e:testnet-write                      # testnet 真写层（扫码配对 / DEV_AUTO_AUTH + 真 testnet，手动 opt-in）
```
