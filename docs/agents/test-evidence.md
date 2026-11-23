# 本地测试证据地图

本地 tracer 提供一个当前工作区视图，回答“关键 capability 还缺什么证明”和“仓库当前有哪些测试资产”，而不是代替 ADR-0051 的测试分层或成为发布门。

## 复杂度计数护栏（ADR-0131 决策 1，可抄模板）

「在 hook 函数体里建实体 / 建投影 / 解码」这类 render 期派生**单测看不见**（断言的是结果对不对，
不是算了几次）、review 看不见（一行读起来正常的调用点可能藏在循环里）、设备上量得到但代价高。
它们的权威档是**复杂度计数单测**：断言**次数**而不是耗时——次数与机器、与 build 模式无关，
能进 CI 且不 flaky。判据一律是**两组入参对比 / 身份对比**而不是魔法常数：常数会随业务字段增减而假红，
阶只在复杂度**真的退化**时才红。

**模板**（照 `contexts/portfolio/src/domain/AccountModeSummary.complexity.test.ts` 抄，命名 `*.complexity.test.ts`）：

```ts
import { describe, expect, it, vi } from "vitest";

// ① 注入计数器：包装要计数的构造器 / 解码器（bignumber.js 内部运算走内部构造器，不入账）。
const counter = vi.hoisted(() => ({ constructions: 0 }));
vi.mock("bignumber.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("bignumber.js")>();
  class CountedBigNumber extends actual.default {
    constructor(...args: ConstructorParameters<typeof actual.default>) {
      counter.constructions += 1;
      super(...args);
    }
  }
  return { ...actual, default: CountedBigNumber, BigNumber: CountedBigNumber };
});

// ② 夹具的构造在计数清零之前完成——只量被测那一段。
function countConstructions(run: () => void): number {
  counter.constructions = 0;
  run();
  return counter.constructions;
}

describe("<被测函数> 的复杂度阶", () => {
  it("构造次数与市场数无关（1 个市场 vs 500 个市场）", () => {
    const few = countConstructions(<run with 1 market>);
    const many = countConstructions(<run with 500 markets>);
    expect(many).toBe(few);
  });
  // …其余判据都是「两组入参对比」：按 dex 数线性（增量恒定）、按身份缓存（同一身份只解一次）……
});
```

**已落地的计数单测**（新增派生点照这组抄）：

- `contexts/portfolio/src/domain/AccountModeSummary.complexity.test.ts`：`buildAccountModeSummary`
  的 BigNumber 构造次数与市场数无关、按 dex / balance 数线性、aggregate 单趟遍历、估值查表次数
  = distinct collateral token 数。
- `contexts/spot/src/domain/valuation/SpotUsdcValuation.test.ts`：`markFor` 查表次数只随 distinct
  token 增长，不随市场数增长；`SpotUsdcMarketIndex` 同一拓扑快照构造一次。
- `contexts/spot/src/headless/hooks/balance/useSpotLendingSupplies.complexity.test.ts`：`decodeOnce`
  同一 wire 快照身份只解码一次（render 次数不影响解码次数），解码次数随身份数线性。

**选层**：复杂度计数属单元层（ADR-0051）。被测函数在 `domain/`（React-free）或 headless 的纯 helper
（如 `decodeOnce`）上都可测；hook 函数体本身不在单元层断言（那是 ESLint 闸 `headless-render-derivation/*`
罩的面，见 ADR-0131 决策 2）。

## 运行

日常只需记住仓库根目录的统一命令：

```bash
pnpm test:evidence
```

默认真实执行 `kernel,web`；按需缩小或加入需要已启动 iOS Simulator 与 dev client 的 Mobile：

```bash
pnpm test:evidence -- --suites=kernel
pnpm test:evidence -- --suites=kernel,web,mobile
```

统一命令复用现有 runner 配置，并在 `.test-evidence/current/` 一次生成 canonical snapshot、
CLI summary 与静态首页。每个已选择 runner 的 raw result、artifact 与 Allure 详情仍留在
`.test-evidence/kernel|web|mobile/`；任一选择项失败时命令返回非零，但会继续写出已有结果，
并将失败或未执行 scope 如实保留。未选择的 suite 记录为 `omitted`。

Kernel runner 会真实运行指定的 Perps PnL Vitest scenario，并生成：

- `.test-evidence/kernel/snapshot.json`：版本化 canonical evidence；
- `.test-evidence/kernel/summary.txt`：终端内容的可保存副本；
- `.test-evidence/kernel/index.html`：无需服务、可直接打开的 capability × 六类证据页面；
- `.test-evidence/kernel/vitest.json`：本次 runner raw result，供追溯。

`.test-evidence/` 全部是当前工作区生成物，默认不进 Git。页面会显示 commit SHA、clean/dirty、生成时间以及 suite scope；dirty 的绿色只证明当前未提交工作区。Kernel tracer 只选择一条 PnL scenario，因此明确记录为 `partial`，其他 suite 为 `omitted`，不会把局部执行伪装成全量通过。

每次运行会覆盖对应 suite 与 `current/` 的本次生成物；Allure history 单独稳定保存在
`.test-evidence/history/` 并持续追加。需要完全清理时可删除明确的 `.test-evidence/` 目录，
下次运行会重新创建。该目录已被 Git 忽略，raw results、snapshot、report、trace 与截图都不提交。

## 资产盘点与失败

同一 snapshot 会扫描当前 worktree 中的 Vitest、Playwright 与 Maestro 测试载体（排除 `.worktrees`、`.scratch`、依赖与生成物），并按 workspace、runner、source、layer、platform 记录稳定 file-level identity。

- `explicit`：命中版本化 designation 的指定 evidence；只有这类 real result 可以满足 required scenario。
- `inferred`：命中少量高信号路径规则，页面展示规则解释，但不增加可靠 capability coverage。
- `unmapped`：普通未标注资产；Vault、Staking、Portfolio、普通导航、格式化和低风险 helper 默认留在这里。

CLI 与页面共用同一个 snapshot summary，展示总资产、三类 mapping 数量、所有已执行失败 attempts 和 suite scope。页面可按 failure、mapping、suite 与 workspace 过滤；未执行、部分选择或 adapter 不可用只作为 scope 展示，不会转换为通过。

Web Journey tracer 真实执行现有的确定性撤单流程，并在 `.test-evidence/web/` 生成同样的
canonical snapshot、CLI 摘要和 capability 首页，另包含：

- `playwright.json` 与 `playwright-artifacts/`：全部 attempt、截图和 trace；
- `allure-results/`：Allure Playwright adapter 的原始结果；
- `allure-report/index.html`：可直接 `file://` 打开的 Allure 3 单文件详情报告。

capability 首页中的 `Allure details` 会打开对应的测试详情，而非报告首页。Allure history
固定写入 `.test-evidence/history/allure-web.jsonl`；连续运行同一命令会自动累积，无需复制
上一次报告目录。


### Mobile Journey tracer

🔴 mobile 新增的设备回归写 agent-device 回放脚本 `apps/mobile/.agent-device/*.ad`（先例 `earn-navigation.ad`）。Maestro 已冻结（ADR-0116 文末补记）：下面的存量 flow 照常能跑，但不再新增。

先用 `pnpm --filter mobile ios` 启动已安装的 dev client 并连接 Metro，再在仓库根目录执行：

```bash
pnpm test:evidence:mobile
```

命令在当前 booted iOS simulator 上真实运行 `markets-nav.devclient.yaml`，并生成：

- `.test-evidence/mobile/maestro-junit.xml`：Maestro 原始 JUnit；
- `.test-evidence/mobile/maestro-artifacts/`：runner manifest、commands、log 与截图；
- `.test-evidence/mobile/snapshot.json`：由 JUnit 与 Flow metadata 转换的 canonical evidence；
- `.test-evidence/mobile/index.html`：capability 薄首页；
- `.test-evidence/mobile/allure-report/index.html`：单文件 Allure 详情页，可查看 Flow、截图和日志；
- `.test-evidence/history/allure-mobile.jsonl`：Allure 管理的本地历史，不复制旧 report 目录。

Flow 顶层 `env` 必须声明 `SIGLA_CAPABILITY`、`SIGLA_EVIDENCE_KIND`、`SIGLA_SCENARIOS` 与 `SIGLA_PLATFORM`；人类可读的 `name` 不放 ID。真实运行写 `evidenceSource: real`；合成 fixture 只能写 `synthetic`，永远不能满足 required evidence。

## 状态语义

- `passed / complete`：本次已执行范围内，required scenarios 都有 explicit + real 证据，且没有失败 attempt。
- `failed / failed-attempt`：任一 required attempt 失败；retry 后成功也不会抹掉风险。
- `missing / missing-scenarios`：相关 suite 跑过，但 required scenarios 不齐。
- `missing / suite-not-executed`：负责该证据类的 suite 没有执行。
- `missing / synthetic-only` 或 `inferred-only`：只有 fixture 或推断映射，不能填绿。
- `optional`：不构成 required 缺口。
- `not-applicable`：该 capability 明确不需要这类证据。

## 指定证据测试

只给 catalog required scenarios 对应的少量指定测试添加结构化 metadata。Vitest 使用 `@sigla/test-evidence/vitest` 发布的 helper，在 native `meta` 中声明 capability、evidence kind、scenario、platform 与 layer；不要把 ID 塞进测试标题。

普通测试无需迁移。后续全仓资产盘点会将它们归为 inferred 或 unmapped，但只有 explicit + real evidence 可以满足 required scenario。

Playwright 使用 `@sigla/test-evidence/playwright` 的 helper，将相同 metadata 写入 native
annotation。测试标题保留用户行为描述，不放 capability/scenario ID；fixture 仅在
`pnpm test:evidence:web` 时把 annotation 翻译成 Allure behavior labels，普通 E2E 命令与既有
`apps/web/playwright.config.ts` 仍是唯一权威配置。

Maestro Flow 在顶层 `env` 声明同一组 metadata；scenario 必须先出现在 catalog 的 required
列表中。颜色来自 catalog evaluator：先看首页的 `Largest gaps`，再点 capability cell 的
`Allure details` 查看 attempt、retry、trace、截图或 Maestro artifact。映射来源显示为
`explicit` 才能满足 required scenario；`inferred` 仅解释高信号路径，`unmapped` 只是资产盘点。

## 时间盒

薄首页沿用 #75–#80 已交付的 catalog、validator、adapter 与 renderer；本票只增加统一编排和
风险过滤，没有重做 Allure 已负责的详情能力。实现与整体验收均发生在同一工作日，未触发
ADR-0091 的三工作日退出条件。

## 架构边界

所有 runner adapter 只产出 `EvidenceSnapshot`。Catalog evaluator、validator、CLI 与静态页面只消费该 snapshot，不读取 Vitest、Playwright、Maestro 或 Allure 的私有 result shape。Allure 按 ADR-0091 负责详情、artifact、trace 和本地 history；薄首页只负责 capability completeness。
