import { describe, expect, it } from "vitest";

import { createToolRegistry } from "@sigla/agent-tooling";
import { policyDimensionsOf } from "@sigla/bot/server";
import { COMPUTER_TOOL_PACK } from "@sigla/execution-target/server";
import { SKILL_WRITES_GATE, SKILLS_AVAILABLE_GATE } from "@sigla/skills/server";
import {
  HL_CONNECTOR,
  HlLeaderboardInputSchema,
  HlTraderInputSchema,
  VENUES,
} from "@sigla/trade-execution/server";

import { BOT_CORE_TOOL_PACK, BOT_REGISTRY_OPTIONS } from "./toolPacks";

const NO_GATES: ReadonlySet<never> = new Set();

// 期望值手写，不从事实表反推（SIGLA-1824 起 hl 包只剩 `hl__*`，旧名研究 tool 全部下线）。
const HL_WRITE = { hl: { level: "write", aliases: ["hl"], writeAliases: ["hl"] } } as const;

const RESEARCH = [
  "hl__get_account",
  "hl__get_markets",
  "hl__get_market",
  "hl__get_orders",
  "hl__get_trade_history",
  "hl__get_candles",
  "hl__get_portfolio_performance",
  "hl__get_trader",
  "hl__get_leaderboard",
];
/** venue 写（SIGLA-1832 / 1836 / 1837 / 1838 / 2209）：执行前一律过审批；除 `hl__set_leverage` 外 user / routine 两种来源都挂。 */
const ROUTINE_WRITE = [
  "hl__place_order",
  "hl__cancel_orders",
  "hl__close_position",
  "hl__modify_order",
  "hl__set_position_tpsl",
  "hl__adjust_isolated_margin",
  "hl__place_twap",
  "hl__place_orders",
];
/** 只 user 来源（spec §6.2：账户级设置、影响手动下单，不给 Routine）。 */
const USER_ONLY_WRITE = ["hl__set_leverage"];
const WRITE = [...ROUTINE_WRITE, ...USER_ONLY_WRITE];
const WEB = ["web_search", "fetch_url"];
const PROPOSE = [
  "save_profile_entry",
  "retire_profile_entry",
  "propose_routine",
  "propose_routine_update",
  "propose_connection_grant",
];
/** 列出本 bot 的 Routine（SIGLA-2018）：只读、只给 user 来源（同 propose 类）。 */
const ROUTINE_READ = ["list_routines"];
/** 策略脚本（SIGLA-1876，ADR-0231）：只读三个 + 免确认的两个写（借用 read，只写不可变产物）。 */
const STRATEGY_READ = ["get_strategy_guide", "list_strategies", "get_strategy"];
const STRATEGY_ARTIFACT_WRITE = ["save_strategy_version", "run_backtest"];
/** 观察点库（SIG-202）：列出 / 读一条只读，保存同存版本借用 read；三个都延迟加载。 */
const STRATEGY_LIBRARY_READ = ["list_custom_observations", "get_custom_observation"];
const STRATEGY_LIBRARY_WRITE = ["save_custom_observation"];
/** 模拟部署管理（SIGLA-1880）：persistent_change 建确认卡，user / routine 两种来源都挂。 */
const STRATEGY_DEPLOYMENT = [
  "start_paper_deployment",
  "pause_paper_deployment",
  "stop_paper_deployment",
  "switch_deployment_version",
];
/** 实盘部署管理（SIGLA-2056，spec §11.7）：开实盘只给 user 来源，暂停 / 停止两种来源都挂；同样建确认卡。 */
const STRATEGY_LIVE_START = ["start_live_deployment"];
const STRATEGY_LIVE_MANAGE = ["pause_live_deployment", "stop_live_deployment"];
const STRATEGY = [
  ...STRATEGY_READ,
  ...STRATEGY_ARTIFACT_WRITE,
  ...STRATEGY_LIBRARY_READ,
  ...STRATEGY_LIBRARY_WRITE,
  ...STRATEGY_DEPLOYMENT,
  ...STRATEGY_LIVE_START,
  ...STRATEGY_LIVE_MANAGE,
];
/** routine 来源看得到的策略 tool：没有开实盘（Routine 不能开实盘）。 */
const ROUTINE_STRATEGY = STRATEGY.filter((name) => !STRATEGY_LIVE_START.includes(name));
/** 线程回读（SIGLA-2020）：核心层只读、两种来源都挂、恒直出。 */
const THREAD = ["thread_search"];
const SEARCH = ["tool_search"];
/** 打开设置卡（SIGLA-1934）：核心层只读、两种来源都挂、生来延迟。 */
const SETTINGS = ["show_setting"];
/** hl 组的 deferred（清单序）。 */
const HL_DEFERRED = [
  "hl__get_trade_history",
  "hl__get_candles",
  "hl__get_portfolio_performance",
  "hl__get_trader",
  "hl__get_leaderboard",
  "hl__modify_order",
  "hl__set_position_tpsl",
  "hl__adjust_isolated_margin",
  "hl__place_twap",
  "hl__place_orders",
  "hl__set_leverage",
];
/** 核心层的 deferred（SIGLA-2388 常驻集定额降级的 + 策略指南），清单序。 */
const CORE_DEFERRED = [
  "retire_profile_entry",
  "propose_connection_grant",
  "get_strategy_guide",
  "get_strategy",
  "save_strategy_version",
  "run_backtest",
  ...STRATEGY_LIBRARY_READ,
  ...STRATEGY_LIBRARY_WRITE,
  ...STRATEGY_DEPLOYMENT,
  ...STRATEGY_LIVE_START,
  ...STRATEGY_LIVE_MANAGE,
  ...SETTINGS,
];
const DEFERRED = [...HL_DEFERRED, ...CORE_DEFERRED];

// 同 `apps/bot` 的装配（列包不列 tool）。
const BOT_TOOL_REGISTRY = createToolRegistry(
  [HL_CONNECTOR, BOT_CORE_TOOL_PACK],
  BOT_REGISTRY_OPTIONS,
);

describe("执行端层（SIGLA-2244，ADR-0261 §1）", () => {
  it("云电脑包改为 execution 层，现有工具的契约不变（效果档按 ADR-0327 §3 收为 unattended）", () => {
    expect(COMPUTER_TOOL_PACK.layer).toBe("execution");
    expect(
      COMPUTER_TOOL_PACK.tools.map((tool) => [tool.name, tool.facts.layer, tool.facts.effect]),
    ).toEqual([
      ["computer__exec", "execution", "unattended"],
      ["computer__read_file", "execution", "read"],
      ["computer__write_file", "execution", "unattended"],
      ["computer__edit_file", "execution", "unattended"],
      ["computer__export_artifact", "execution", "unattended"],
    ]);
    expect(() => createToolRegistry([COMPUTER_TOOL_PACK], BOT_REGISTRY_OPTIONS)).not.toThrow();
  });
});

describe("hl + core 两包装配", () => {
  it("每个 venue connector 的 id 都在 VENUES 里（bot 设置才开关得到它）", () => {
    for (const manifest of [HL_CONNECTOR]) {
      if (manifest.kind === "venue") expect(VENUES).toContain(manifest.id);
    }
  });

  it("hl 收编为官方目录 venue connector（ADR-0288 §3）：native、委托授权、不走 ConnectorHttp 出网", () => {
    expect(HL_CONNECTOR).toMatchObject({
      id: "hl",
      kind: "venue",
      source: "catalog",
      implementation: "native",
      auth: "delegation",
      egress: [],
    });
    for (const tool of HL_CONNECTOR.tools) {
      expect(tool.facts).toMatchObject({ layer: "connector", connector: "hl" });
    }
  });

  it("名字按包序：hl（读 + 写）、网页、propose、策略脚本、tool_search、read_skill、save_skill", () => {
    expect(BOT_TOOL_REGISTRY.names).toEqual([
      ...RESEARCH,
      ...WRITE,
      ...WEB,
      ...PROPOSE,
      ...ROUTINE_READ,
      ...STRATEGY,
      ...THREAD,
      ...SEARCH,
      "read_skill",
      "save_skill",
      ...SETTINGS,
    ]);
  });

  it("save_skill（ADR-0307 §8）只在所有者开着「允许 bot 写 skill」时可加载、延迟、持久变更；Routine 来源不挂", () => {
    const scope = {
      source: "user",
      searchAllowed: true,
      connectorGrants: HL_WRITE,
      enabledGates: NO_GATES,
    } as const;
    expect(BOT_TOOL_REGISTRY.loadableToolNames(scope)).not.toContain("save_skill");
    expect(
      BOT_TOOL_REGISTRY.loadableToolNames({ ...scope, enabledGates: new Set([SKILL_WRITES_GATE]) }),
    ).toContain("save_skill");
    expect(
      BOT_TOOL_REGISTRY.visibleTools({
        ...scope,
        enabledGates: new Set([SKILL_WRITES_GATE]),
        loaded: new Set(),
      }),
    ).not.toContain("save_skill");
    expect(
      BOT_TOOL_REGISTRY.loadableToolNames({
        ...scope,
        source: "routine",
        enabledGates: new Set([SKILL_WRITES_GATE]),
      }),
    ).not.toContain("save_skill");
    expect(BOT_TOOL_REGISTRY.approvalKind("save_skill")).toBe("persistent_change");
  });

  it("read_skill（ADR-0307 §4.2 / §9.3）只在有可用 skill 时可见、直出；Routine 来源只在有引用时可见", () => {
    const scope = {
      source: "user",
      searchAllowed: true,
      connectorGrants: HL_WRITE,
      enabledGates: NO_GATES,
    } as const;
    expect(BOT_TOOL_REGISTRY.activeToolNames(scope)).not.toContain("read_skill");
    expect(BOT_TOOL_REGISTRY.visibleTools({ ...scope, loaded: new Set() })).not.toContain(
      "read_skill",
    );
    expect(
      BOT_TOOL_REGISTRY.visibleTools({
        ...scope,
        enabledGates: new Set([SKILLS_AVAILABLE_GATE]),
        loaded: new Set(),
      }),
    ).toContain("read_skill");
    // Routine 封闭视图（SIGLA-2492）：`skillsAvailable` = 本 Run 预载非空
    expect(
      BOT_TOOL_REGISTRY.activeToolNames({
        ...scope,
        source: "routine",
        enabledGates: new Set([SKILLS_AVAILABLE_GATE]),
      }),
    ).toContain("read_skill");
    expect(
      BOT_TOOL_REGISTRY.activeToolNames({ ...scope, source: "routine", enabledGates: NO_GATES }),
    ).not.toContain("read_skill");
  });

  it("routine 来源：研究 + 网页 + 可给 Routine 的写 + 策略脚本，没有 propose / list_routines、没有 hl__set_leverage（tool_search 只归 visibleTools）", () => {
    expect(
      BOT_TOOL_REGISTRY.activeToolNames({
        source: "routine",
        searchAllowed: true,
        connectorGrants: HL_WRITE,
        enabledGates: NO_GATES,
      }).sort(),
    ).toEqual(
      [...RESEARCH, ...ROUTINE_WRITE, ...WEB, ...ROUTINE_STRATEGY, ...THREAD, ...SETTINGS].sort(),
    );
    expect(
      BOT_TOOL_REGISTRY.activeToolNames({
        source: "routine",
        searchAllowed: false,
        connectorGrants: HL_WRITE,
        enabledGates: NO_GATES,
      }).sort(),
    ).toEqual([...RESEARCH, ...ROUTINE_WRITE, ...ROUTINE_STRATEGY, ...THREAD, ...SETTINGS].sort());
    // 延迟加载集同样不含（tool_search 也搜不出来）
    expect(
      BOT_TOOL_REGISTRY.loadableToolNames({
        source: "routine",
        searchAllowed: true,
        connectorGrants: HL_WRITE,
        enabledGates: NO_GATES,
      }),
    ).not.toContain("hl__set_leverage");
  });

  it("hl__adjust_isolated_margin / hl__place_twap / hl__set_leverage：venue 写、deferred、策略维度照 spec §6.2（SIGLA-1838）", () => {
    for (const name of WRITE.slice(-3)) {
      expect(BOT_TOOL_REGISTRY.contract(name)?.facts).toMatchObject({
        effect: { approval: "venue_write" },
        concurrency: "serial",
        exposure: "deferred",
      });
      expect(BOT_TOOL_REGISTRY.approvalKind(name)).toBe("venue_write");
    }
    expect(BOT_TOOL_REGISTRY.contract("hl__set_leverage")?.facts.sources).toEqual(["user"]);
    expect(BOT_TOOL_REGISTRY.contract("hl__place_twap")?.facts.sources).toEqual([
      "user",
      "routine",
    ]);
    expect(
      policyDimensionsOf(BOT_TOOL_REGISTRY.mustContract("hl__adjust_isolated_margin").facts),
    ).toEqual(["liquidation_distance"]);
  });

  it("用户来源：可检索时全集，不可检索时去掉网页类", () => {
    expect(
      BOT_TOOL_REGISTRY.activeToolNames({
        source: "user",
        searchAllowed: true,
        connectorGrants: HL_WRITE,
        enabledGates: NO_GATES,
      }).sort(),
    ).toEqual(
      [
        ...RESEARCH,
        ...WRITE,
        ...WEB,
        ...PROPOSE,
        ...ROUTINE_READ,
        ...STRATEGY,
        ...THREAD,
        ...SETTINGS,
      ].sort(),
    );
    expect(
      BOT_TOOL_REGISTRY.activeToolNames({
        source: "user",
        searchAllowed: false,
        connectorGrants: HL_WRITE,
        enabledGates: NO_GATES,
      }).sort(),
    ).toEqual(
      [
        ...RESEARCH,
        ...WRITE,
        ...PROPOSE,
        ...ROUTINE_READ,
        ...STRATEGY,
        ...THREAD,
        ...SETTINGS,
      ].sort(),
    );
  });

  it("策略脚本 tool 核心层恒开：bot 关掉全部 venue 也看得到（用户故事 41）", () => {
    for (const source of ["user", "routine"] as const) {
      expect(
        BOT_TOOL_REGISTRY.activeToolNames({
          source,
          searchAllowed: false,
          connectorGrants: {},
          enabledGates: NO_GATES,
        }),
      ).toEqual(expect.arrayContaining(source === "user" ? STRATEGY : ROUTINE_STRATEGY));
    }
  });

  it("研究 / 网页类 / 策略只读可重跑，propose / 写 / 策略的免确认写只报告", () => {
    for (const name of [
      ...RESEARCH,
      ...WEB,
      ...SEARCH,
      ...STRATEGY_READ,
      ...STRATEGY_LIBRARY_READ,
      ...ROUTINE_READ,
    ])
      expect(BOT_TOOL_REGISTRY.recovery(name)).toBe("rerun");
    for (const name of [
      ...PROPOSE,
      ...WRITE,
      ...STRATEGY_ARTIFACT_WRITE,
      ...STRATEGY_LIBRARY_WRITE,
    ])
      expect(BOT_TOOL_REGISTRY.recovery(name)).toBe("report");
  });

  it("save_strategy_version / run_backtest / save_custom_observation：借用 read（ADR-0231 §1）——不建审批、驱逐不重跑，契约注明借用", () => {
    for (const name of [...STRATEGY_ARTIFACT_WRITE, ...STRATEGY_LIBRARY_WRITE]) {
      expect(BOT_TOOL_REGISTRY.contract(name)?.facts).toMatchObject({
        layer: "core",
        effect: "read",
        recovery: "report",
        sources: ["user", "routine"],
        taintSource: false,
      });
      expect(BOT_TOOL_REGISTRY.approvalKind(name)).toBeNull();
      expect(BOT_TOOL_REGISTRY.recovery(name)).toBe("report");
    }
    expect(BOT_TOOL_REGISTRY.contract("run_backtest")?.facts.cardKinds).toEqual([
      "strategy.backtest",
    ]);
    expect(BOT_TOOL_REGISTRY.contract("save_strategy_version")?.facts.cardKinds).toEqual([]);
  });

  it("策略只读三个：核心层、只读、不出卡；指南延迟加载，列表 / 详情直出", () => {
    for (const name of STRATEGY_READ) {
      expect(BOT_TOOL_REGISTRY.contract(name)?.facts).toMatchObject({
        layer: "core",
        effect: "read",
        sources: ["user", "routine"],
        taintSource: false,
        cardKinds: [],
      });
      expect(BOT_TOOL_REGISTRY.approvalKind(name)).toBeNull();
    }
    expect(BOT_TOOL_REGISTRY.contract("get_strategy_guide")?.facts.exposure).toBe("deferred");
    expect(BOT_TOOL_REGISTRY.contract("list_strategies")?.facts.exposure).toBe("direct");
    expect(BOT_TOOL_REGISTRY.contract("get_strategy")?.facts.exposure).toBe("deferred");
  });

  it("模拟部署管理四个（SIGLA-1880，ADR-0231 §1）：persistent_change 建确认卡、驱逐只报告；Routine 来源也挂（同样进确认卡）", () => {
    for (const name of STRATEGY_DEPLOYMENT) {
      expect(BOT_TOOL_REGISTRY.contract(name)?.facts).toMatchObject({
        layer: "core",
        effect: { approval: "persistent_change" },
        concurrency: "serial",
        exposure: "deferred",
        sources: ["user", "routine"],
        taintSource: false,
        cardKinds: ["strategy.deployment"],
      });
      expect(BOT_TOOL_REGISTRY.approvalKind(name)).toBe("persistent_change");
      expect(BOT_TOOL_REGISTRY.recovery(name)).toBe("report");
    }
  });

  it("实盘部署管理三个（SIGLA-2056）：同模拟建确认卡、驱逐只报告；开实盘只给 user 来源，暂停 / 停止 Routine 也挂", () => {
    for (const name of [...STRATEGY_LIVE_START, ...STRATEGY_LIVE_MANAGE]) {
      expect(BOT_TOOL_REGISTRY.contract(name)?.facts).toMatchObject({
        layer: "core",
        effect: { approval: "persistent_change" },
        concurrency: "serial",
        exposure: "deferred",
        taintSource: false,
        cardKinds: ["strategy.deployment"],
      });
      expect(BOT_TOOL_REGISTRY.approvalKind(name)).toBe("persistent_change");
      expect(BOT_TOOL_REGISTRY.recovery(name)).toBe("report");
    }
    expect(BOT_TOOL_REGISTRY.contract("start_live_deployment")?.facts.sources).toEqual(["user"]);
    for (const name of STRATEGY_LIVE_MANAGE)
      expect(BOT_TOOL_REGISTRY.contract(name)?.facts.sources).toEqual(["user", "routine"]);
  });

  it("hl__place_order：venue 写、按（venue, 网络）串行、直出、user / routine 都挂、声明策略维度（SIGLA-1832）", () => {
    expect(BOT_TOOL_REGISTRY.contract("hl__place_order")?.facts).toMatchObject({
      layer: "connector",
      connector: "hl",
      effect: { approval: "venue_write" },
      concurrency: "serial",
      exposure: "direct",
      sources: ["user", "routine"],
      ext: {
        policyDimensions: [
          "notional",
          "leverage",
          "market_allowlist",
          "price_protection",
          "reduce_only",
        ],
      },
    });
    expect(BOT_TOOL_REGISTRY.approvalKind("hl__place_order")).toBe("venue_write");
  });

  it("hl__cancel_orders / hl__close_position：venue 写、直出、无审批豁免，策略维度照 spec §6.2（SIGLA-1836）", () => {
    for (const name of ["hl__cancel_orders", "hl__close_position"]) {
      expect(BOT_TOOL_REGISTRY.contract(name)?.facts).toMatchObject({
        effect: { approval: "venue_write" },
        concurrency: "serial",
        exposure: "direct",
        sources: ["user", "routine"],
      });
      expect(BOT_TOOL_REGISTRY.approvalKind(name)).toBe("venue_write");
    }
    expect(policyDimensionsOf(BOT_TOOL_REGISTRY.mustContract("hl__cancel_orders").facts)).toEqual([
      "action_budget",
    ]);
    expect(policyDimensionsOf(BOT_TOOL_REGISTRY.mustContract("hl__close_position").facts)).toEqual([
      "price_protection",
    ]);
  });

  it("hl__modify_order / hl__set_position_tpsl：venue 写、deferred、策略维度照 spec §6.2（SIGLA-1837）", () => {
    for (const name of ["hl__modify_order", "hl__set_position_tpsl"]) {
      expect(BOT_TOOL_REGISTRY.contract(name)?.facts).toMatchObject({
        effect: { approval: "venue_write" },
        concurrency: "serial",
        exposure: "deferred",
        sources: ["user", "routine"],
      });
      expect(BOT_TOOL_REGISTRY.approvalKind(name)).toBe("venue_write");
    }
    expect(policyDimensionsOf(BOT_TOOL_REGISTRY.mustContract("hl__modify_order").facts)).toEqual([
      "notional",
      "leverage",
      "market_allowlist",
      "price_protection",
      "reduce_only",
    ]);
    expect(
      policyDimensionsOf(BOT_TOOL_REGISTRY.mustContract("hl__set_position_tpsl").facts),
    ).toEqual(["price_protection"]);
  });

  it("出确认卡的写 tool 都告诉模型：卡在当前会话直接确认，不说必须去手机批准（SIGLA-1832 实测）", () => {
    for (const name of [...WRITE, ...PROPOSE]) {
      expect(BOT_TOOL_REGISTRY.approvalKind(name)).not.toBeNull();
      expect(BOT_TOOL_REGISTRY.contract(name)?.description).toContain(
        "never tell them they must approve it on their phone",
      );
    }
  });

  it("研究 tool 归 hl 包，网页 / propose / 策略脚本归 core 包（ADR-0231 §2：并入，不新开包）", () => {
    for (const name of RESEARCH) expect(BOT_TOOL_REGISTRY.registrationOf(name)).toBe("hl");
    for (const name of [
      ...WEB,
      ...PROPOSE,
      ...ROUTINE_READ,
      ...STRATEGY,
      ...THREAD,
      ...SEARCH,
      ...SETTINGS,
    ])
      expect(BOT_TOOL_REGISTRY.registrationOf(name)).toBe("core");
  });

  it("show_setting（SIGLA-1934）：核心层只读、不建审批、生来延迟、只出 core.settings 卡", () => {
    expect(BOT_TOOL_REGISTRY.contract("show_setting")?.facts).toMatchObject({
      layer: "core",
      effect: "read",
      exposure: "deferred",
      sources: ["user", "routine"],
      taintSource: false,
      cardKinds: ["core.settings"],
    });
    expect(BOT_TOOL_REGISTRY.approvalKind("show_setting")).toBeNull();
  });

  it("hl__get_account：两网都可读、出 hl.account 卡（SIGLA-1821）", () => {
    expect(BOT_TOOL_REGISTRY.contract("hl__get_account")?.facts).toMatchObject({
      layer: "connector",
      connector: "hl",
      effect: "read",
      networks: ["mainnet", "testnet"],
      cardKinds: ["hl.account"],
    });
  });

  it("hl__get_markets / hl__get_market：两网都可读、直出、分别出 hl.markets / hl.market 卡（SIGLA-1822）", () => {
    for (const [name, kind] of [
      ["hl__get_markets", "hl.markets"],
      ["hl__get_market", "hl.market"],
    ] as const) {
      expect(BOT_TOOL_REGISTRY.contract(name)?.facts).toMatchObject({
        layer: "connector",
        connector: "hl",
        effect: "read",
        networks: ["mainnet", "testnet"],
        exposure: "direct",
        taintSource: false,
        cardKinds: [kind],
      });
    }
  });

  it("hl__get_orders 直出、hl__get_trade_history 延迟，两网都可读，分别出 hl.orders / hl.fills 卡（SIGLA-1823）", () => {
    for (const [name, exposure, kind] of [
      ["hl__get_orders", "direct", "hl.orders"],
      ["hl__get_trade_history", "deferred", "hl.fills"],
    ] as const) {
      expect(BOT_TOOL_REGISTRY.contract(name)?.facts).toMatchObject({
        layer: "connector",
        connector: "hl",
        effect: "read",
        concurrency: "parallel",
        sources: ["user", "routine"],
        networks: ["mainnet", "testnet"],
        exposure,
        taintSource: false,
        cardKinds: [kind],
      });
    }
  });

  it("hl__get_trader（SIGLA-2090）：纯读、延迟、不出卡、不挂审批——对任意地址不可能有写动作", () => {
    expect(BOT_TOOL_REGISTRY.contract("hl__get_trader")?.facts).toMatchObject({
      layer: "connector",
      connector: "hl",
      effect: "read",
      exposure: "deferred",
      taintSource: false,
      cardKinds: [],
    });
    // 行为：夹带任何下单字段的入参被拒（strict），合法入参只认地址 / 区间
    const address = "0x" + "a".repeat(40);
    expect(HlTraderInputSchema.safeParse({ address }).success).toBe(true);
    expect(
      HlTraderInputSchema.safeParse({ address, side: "buy", size: "1", price: "1" }).success,
    ).toBe(false);
  });

  it("hl__get_leaderboard（SIGLA-2109）：纯读、延迟、两网都可读，出 hl.traders 卡；入参只认窗口 / 指标 / 条数", () => {
    expect(BOT_TOOL_REGISTRY.contract("hl__get_leaderboard")?.facts).toMatchObject({
      layer: "connector",
      connector: "hl",
      effect: "read",
      concurrency: "parallel",
      sources: ["user", "routine"],
      networks: ["mainnet", "testnet"],
      exposure: "deferred",
      // 榜单名 / 用户名是第三方文本 (c)。
      taintSource: true,
      cardKinds: ["hl.traders"],
    });
    expect(HlLeaderboardInputSchema.safeParse({}).success).toBe(true);
    expect(
      HlLeaderboardInputSchema.safeParse({ window: "day", metric: "roi", limit: 3 }).success,
    ).toBe(true);
    // 币种不在参数里（HL stats leaderboard 没有币种维度，SIGLA-2109 拍板不做伪筛选）；夹带写字段也被 strict 拒。
    expect(HlLeaderboardInputSchema.safeParse({ coin: "ETH" }).success).toBe(false);
    expect(HlLeaderboardInputSchema.safeParse({ window: "year" }).success).toBe(false);
    expect(HlLeaderboardInputSchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(HlLeaderboardInputSchema.safeParse({ limit: 21 }).success).toBe(false);
    expect(HlLeaderboardInputSchema.safeParse({ side: "buy" }).success).toBe(false);
  });

  it("hl__get_candles / hl__get_portfolio_performance 延迟、两网都可读，分别出 hl.candles / hl.performance 卡（SIGLA-1824）", () => {
    for (const [name, kind] of [
      ["hl__get_candles", "hl.candles"],
      ["hl__get_portfolio_performance", "hl.performance"],
    ] as const) {
      expect(BOT_TOOL_REGISTRY.contract(name)?.facts).toMatchObject({
        layer: "connector",
        connector: "hl",
        effect: "read",
        concurrency: "parallel",
        sources: ["user", "routine"],
        networks: ["mainnet", "testnet"],
        exposure: "deferred",
        taintSource: false,
        cardKinds: [kind],
      });
    }
  });

  it("hl 包内全是 `hl__` 前缀的名字（旧名研究 tool 收口）", () => {
    for (const tool of HL_CONNECTOR.tools) expect(tool.name.startsWith("hl__")).toBe(true);
  });

  it("网页类污染上下文、耗检索配额", () => {
    for (const name of WEB) {
      expect(BOT_TOOL_REGISTRY.contract(name)?.facts).toMatchObject({
        taintSource: true,
        quota: "search",
      });
    }
  });

  it("延迟加载（ADR-0294 §1）：deferred 恒不直出，只放直出 + tool_search，不看模型窗口", () => {
    const scope = {
      source: "user",
      searchAllowed: true,
      connectorGrants: HL_WRITE,
      enabledGates: NO_GATES,
      loaded: new Set<string>(),
    } as const;
    const all = [
      ...RESEARCH,
      ...WRITE,
      ...WEB,
      ...PROPOSE,
      ...ROUTINE_READ,
      ...STRATEGY,
      ...THREAD,
      ...SETTINGS,
    ];
    expect(BOT_TOOL_REGISTRY.visibleTools(scope)).toEqual([
      ...all.filter((name) => !DEFERRED.includes(name)),
      ...SEARCH,
    ]);
    expect(BOT_TOOL_REGISTRY.loadableToolNames(scope)).toEqual(DEFERRED);
  });

  it("tool_search：核心层只读、三种来源（含后台命令唤起）、不出卡、description 按组内联延迟集", () => {
    const contract = BOT_TOOL_REGISTRY.mustContract("tool_search");
    expect(contract.facts).toMatchObject({
      layer: "core",
      effect: "read",
      sources: ["user", "routine", "desktop_command"],
      taintSource: false,
      cardKinds: [],
    });
    expect(contract.description).toContain(`hl (Hyperliquid): ${HL_DEFERRED.join(", ")}`);
    // 静态 description 按全部门都开列名单：包序上 `save_skill` 在 `show_setting` 之前。
    const coreListing = [
      ...CORE_DEFERRED.filter((name) => !SETTINGS.includes(name)),
      "save_skill",
      ...SETTINGS,
    ];
    expect(contract.description).toContain(`core: ${coreListing.join(", ")}`);
  });
});
