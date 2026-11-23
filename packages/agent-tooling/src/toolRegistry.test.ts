import { describe, expect, it } from "vitest";
import { z } from "zod";

import { registerCardKinds } from "./cardKinds";
import type { ConnectorManifest } from "./connectorManifest";
import { structuredText } from "./textTrust";
import {
  capabilityGate,
  type BuiltinToolPack,
  type ToolContract,
  type ToolFacts,
} from "./toolFacts";
import { createToolRegistry, ToolRegistryError } from "./toolRegistry";
import { TOOL_SEARCH_NAME } from "./toolSearch";

const READ_FACTS: ToolFacts = {
  layer: "core",
  effect: "read",
  concurrency: "parallel",
  networks: ["mainnet", "testnet"],
  exposure: "direct",
  sources: ["user", "routine"],
  taintSource: false,
  cardKinds: [],
};

function tool(name: string, facts: Partial<ToolFacts> = {}): ToolContract {
  return { name, description: name, input: z.strictObject({}), facts: { ...READ_FACTS, ...facts } };
}

const core = (...tools: ToolContract[]): BuiltinToolPack => ({ id: "core", layer: "core", tools });
const HL_MANIFEST = {
  id: "hl",
  title: "Hyperliquid",
  kind: "venue",
  source: "catalog",
  implementation: "native",
  auth: "delegation",
  egress: [],
  dataUse: "standard",
  cardKinds: [],
  policyDimensions: ["notional"],
} as const satisfies Omit<ConnectorManifest, "tools">;
const hl = (...tools: ToolContract[]): ConnectorManifest => ({ ...HL_MANIFEST, tools });
const hlFacts = { layer: "connector", connector: "hl" } as const;
const HL_ON = { hl: { level: "write", aliases: ["hl"], writeAliases: ["hl"] } } as const;
const NO_GATES: ReadonlySet<never> = new Set();
// 测试 fixture 用的能力门与审批种类（真实能力各自声明）。
const COMPUTER = capabilityGate("execution-target.computer");
const DESKTOP = capabilityGate("execution-target.desktop");
const VENUE_WRITE = { approval: "venue_write" } as const;
const PERSISTENT_CHANGE = { approval: "persistent_change" } as const;

describe("createToolRegistry 装配期断言", () => {
  it("名字跨包重复即失败", () => {
    expect(() =>
      createToolRegistry([hl(tool("hl__get_lookup", hlFacts)), core(tool("hl__get_lookup"))]),
    ).toThrow(/"hl__get_lookup" is core-layer and must not carry a namespace prefix/);
    expect(() =>
      createToolRegistry([
        hl(tool("hl__get_lookup", hlFacts)),
        { ...hl(tool("hl__get_lookup", hlFacts)), id: "hl2" },
      ]),
    ).toThrow(/"hl__get_lookup" declares layer connector\/hl but connector "hl2"/);
    expect(() =>
      createToolRegistry([hl(tool("hl__get_lookup", hlFacts), tool("hl__get_lookup", hlFacts))]),
    ).toThrow(/duplicate tool name "hl__get_lookup"/);
  });

  it("名字含非法字符即失败", () => {
    expect(() => createToolRegistry([core(tool("web search"))])).toThrow(
      /invalid tool name "web search"/,
    );
  });

  it("注册项 id 重复即失败", () => {
    expect(() => createToolRegistry([hl(), hl()])).toThrow(/duplicate registration id "hl"/);
  });

  it("connector 层 tool 不带 `<connectorId>__` 前缀即失败", () => {
    expect(() => createToolRegistry([hl(tool("get_account", hlFacts))])).toThrow(
      /"get_account" must be prefixed "hl__"/,
    );
  });

  it("connector 层出参有没声明信任级的字符串字段即失败（ADR-0220 漏声明闸）", () => {
    const output = z.strictObject({ note: z.string(), coin: structuredText() });
    expect(() => createToolRegistry([hl({ ...tool("hl__peek_book", hlFacts), output })])).toThrow(
      /"hl__peek_book" output has text fields without a trust tier: note/,
    );
    expect(() =>
      createToolRegistry([
        hl({
          ...tool("hl__peek_book", hlFacts),
          output: z.strictObject({ coin: structuredText() }),
        }),
      ]),
    ).not.toThrow();
  });

  it("核心层 tool 带命名空间前缀即失败", () => {
    expect(() => createToolRegistry([core(tool("hl__peek_book"))])).toThrow(
      /"hl__peek_book" is core-layer and must not carry a namespace prefix/,
    );
  });

  it("tool 的层 / connector 与所在注册项不一致即失败", () => {
    expect(() => createToolRegistry([hl(tool("hl__get_account"))])).toThrow(
      /"hl__get_account" declares layer core\/- but connector "hl" is connector\/hl/,
    );
    expect(() => createToolRegistry([core(tool("lookup", hlFacts))])).toThrow(
      /"lookup" declares layer connector\/hl but pack "core" is core/,
    );
  });

  it("非 read 的 tool 带 rerun 即失败", () => {
    expect(() =>
      createToolRegistry([
        core(
          tool("propose_x", {
            effect: PERSISTENT_CHANGE,
            recovery: "rerun",
          }),
        ),
      ]),
    ).toThrow(/"propose_x" has effect persistent_change and cannot be rerun/);
  });

  it("卡片 kind 未登记即失败", () => {
    expect(() =>
      createToolRegistry([core(tool("lookup", { cardKinds: ["core.mystery"] }))], {
        cardKinds: [registerCardKinds("core", ["core.settings"])],
      }),
    ).toThrow(/"lookup" emits unregistered card kind "core.mystery"/);
  });

  it("全部通过时按包序登记、恢复策略由 effect 推导", () => {
    const registry = createToolRegistry([
      core(tool("lookup"), tool("propose_x", { effect: PERSISTENT_CHANGE, sources: ["user"] })),
    ]);
    expect(registry.names).toEqual(["lookup", "propose_x"]);
    expect(registry.recovery("lookup")).toBe("rerun");
    expect(registry.recovery("propose_x")).toBe("report");
    expect(registry.approvalKind("lookup")).toBeNull();
    expect(registry.approvalKind("propose_x")).toBe("persistent_change");
  });

  it("unattended（ADR-0327 §3）：只能在执行端层，推导 report、不建审批、不能声明 rerun", () => {
    const computerFacts = {
      layer: "execution",
      effect: "unattended",
      requires: [COMPUTER],
    } as const;
    const computer = (...tools: ToolContract[]): BuiltinToolPack => ({
      id: "computer",
      layer: "execution",
      tools,
    });
    const registry = createToolRegistry([computer(tool("computer__run", computerFacts))]);
    expect(registry.recovery("computer__run")).toBe("report");
    expect(registry.approvalKind("computer__run")).toBeNull();
    expect(() =>
      createToolRegistry([
        computer(tool("computer__run", { ...computerFacts, recovery: "rerun" })),
      ]),
    ).toThrow(/"computer__run" has effect unattended and cannot be rerun/);
    expect(() => createToolRegistry([core(tool("run_local", { effect: "unattended" }))])).toThrow(
      /"run_local" has effect unattended but is core-layer/,
    );
  });

  it("执行端层（ADR-0261 §1）：名字带 `<包 id>__` 前缀，且必须声明能力门（缺省不可见）", () => {
    const desktopFacts = { layer: "execution", effect: "unattended", requires: [DESKTOP] } as const;
    const desktop = (...tools: ToolContract[]): BuiltinToolPack => ({
      id: "desktop",
      layer: "execution",
      tools,
    });
    expect(() =>
      createToolRegistry([desktop(tool("desktop__browser_read", desktopFacts))]),
    ).not.toThrow();
    expect(() => createToolRegistry([desktop(tool("computer__lookalike", desktopFacts))])).toThrow(
      /"computer__lookalike" must be prefixed "desktop__"/,
    );
    expect(() =>
      createToolRegistry([
        desktop(tool("desktop__browser_read", { ...desktopFacts, requires: [] })),
      ]),
    ).toThrow(/"desktop__browser_read" is execution-layer and must require a capability gate/);
  });

  it("只读 tool 可声明 report 放弃重跑", () => {
    const registry = createToolRegistry([core(tool("lookup", { recovery: "report" }))]);
    expect(registry.recovery("lookup")).toBe("report");
  });

  it("断言失败抛 ToolRegistryError", () => {
    expect(() => createToolRegistry([core(tool("a b"))])).toThrow(ToolRegistryError);
  });
});

describe("Connector 清单断言（ADR-0288 §3 / §4，ADR-0290 §2）", () => {
  const service = (
    tools: ToolContract[],
    manifest: Partial<Omit<ConnectorManifest, "tools">> = {},
  ): ConnectorManifest => ({
    id: "notion",
    title: "Notion",
    kind: "service",
    source: "catalog",
    implementation: "native",
    auth: "oauth2",
    oauth: {
      provider: "google",
      readScopes: ["https://example.com/notion.read"],
      writeScopes: ["https://example.com/notion.write"],
    },
    egress: ["api.notion.com"],
    dataUse: "standard",
    cardKinds: [],
    tools,
    ...manifest,
  });
  const notionFacts = { layer: "connector", connector: "notion", exposure: "deferred" } as const;
  const ownWrite = (name: string) =>
    tool(name, { ...notionFacts, effect: { approval: "external_write" } });

  it("官方目录走 MCP 必须带叠加层，白名单与 tool 一一对应、哈希形状合法（SIGLA-2399）", () => {
    const mcpService = (tools: ToolContract[], overlay?: Record<string, string>) => ({
      ...service(tools),
      implementation: "mcp" as const,
      ...(overlay === undefined
        ? {}
        : {
            mcp: {
              serverUrl: "https://mcp.example/mcp",
              tools: Object.fromEntries(
                Object.entries(overlay).map(([name, hash]) => [
                  name,
                  { remote: name, schemaHash: hash },
                ]),
              ),
            },
          }),
    });
    const good = `sha256:${"b".repeat(64)}`;
    expect(() => createToolRegistry([mcpService([tool("notion__get_page", notionFacts)])])).toThrow(
      /must declare an mcp overlay/,
    );
    expect(() =>
      createToolRegistry([
        mcpService([tool("notion__get_page", notionFacts)], { notion__other_page: good }),
      ]),
    ).toThrow(/mcp overlay must list exactly its tools/);
    expect(() =>
      createToolRegistry([
        mcpService([tool("notion__get_page", notionFacts)], { notion__get_page: "sha256:nope" }),
      ]),
    ).toThrow(/bad schema hash/);
    expect(() =>
      createToolRegistry([
        mcpService([tool("notion__get_page", notionFacts)], { notion__get_page: good }),
      ]),
    ).not.toThrow();
  });

  it("有写 tool 的 oauth connector 须声明写 scope（ADR-0290 §4）", () => {
    expect(() => createToolRegistry([service([ownWrite("notion__create_page")])])).not.toThrow();
    expect(() =>
      createToolRegistry([
        {
          ...service([ownWrite("notion__create_page")]),
          oauth: { provider: "google", readScopes: ["https://example.com/notion.read"] },
        },
      ]),
    ).toThrow(/connector "notion" has write tools but no write scopes/);
  });

  it("目录 connector 的 tool 名必须是 `<connectorId>__<verb>_<noun>`", () => {
    expect(() => createToolRegistry([hl(tool("hl__lookup", hlFacts))])).toThrow(
      /"hl__lookup" must be named "hl__<verb>_<noun>"/,
    );
    expect(() => createToolRegistry([hl(tool("hl__Get_account", hlFacts))])).toThrow(
      /must be named "hl__<verb>_<noun>"/,
    );
    expect(() =>
      createToolRegistry([hl(tool("hl__get_portfolio_performance", hlFacts))]),
    ).not.toThrow();
  });

  it("闸维度全集只属于 venue 清单", () => {
    expect(() => createToolRegistry([service([], { policyDimensions: ["notional"] })])).toThrow(
      /connector "notion" is service and cannot declare policyDimensions/,
    );
  });

  it("卡片 kind 须在 `<connectorId>.` 命名空间、已登记，tool 只能出清单声明过的", () => {
    const cardKinds = [
      registerCardKinds("hl", ["hl.account"]),
      registerCardKinds("core", ["core.thing"]),
    ];
    expect(() =>
      createToolRegistry([{ ...hl(), cardKinds: ["core.thing"] }], { cardKinds }),
    ).toThrow(/connector "hl" card kind "core.thing" must be namespaced "hl."/);
    expect(() =>
      createToolRegistry([{ ...hl(), cardKinds: ["hl.mystery"] }], { cardKinds }),
    ).toThrow(/connector "hl" declares unregistered card kind "hl.mystery"/);
    expect(() =>
      createToolRegistry([hl(tool("hl__get_account", { ...hlFacts, cardKinds: ["hl.account"] }))], {
        cardKinds,
      }),
    ).toThrow(/"hl__get_account" emits card kind "hl.account" not declared by connector "hl"/);
  });

  it("非 venue 的 connector 不授予即不可见（fail-closed），授予后可加载", () => {
    const registry = createToolRegistry([service([tool("notion__get_page", notionFacts)])]);
    const scope = {
      source: "user",
      searchAllowed: true,
      connectorGrants: HL_ON,
      enabledGates: NO_GATES,
    } as const;
    expect(registry.activeToolNames(scope)).toEqual([]);
    expect(
      registry.loadableToolNames({
        ...scope,
        connectorGrants: {
          ...HL_ON,
          notion: { level: "read", aliases: ["work"], writeAliases: [] },
        },
      }),
    ).toEqual(["notion__get_page"]);
  });
});

describe("activeToolNames：可用集由事实表 sources / quota 推导", () => {
  const registry = createToolRegistry([
    core(
      tool("web_search", { quota: "search", taintSource: true }),
      tool("propose_x", { effect: PERSISTENT_CHANGE, sources: ["user"] }),
    ),
    hl(tool("hl__get_account", hlFacts)),
  ]);

  it("用户来源、可检索：全集", () => {
    expect(
      registry.activeToolNames({
        source: "user",
        searchAllowed: true,
        connectorGrants: HL_ON,
        enabledGates: NO_GATES,
      }),
    ).toEqual(["web_search", "propose_x", "hl__get_account"]);
  });

  it("用户来源、不可检索：去掉耗检索配额的", () => {
    expect(
      registry.activeToolNames({
        source: "user",
        searchAllowed: false,
        connectorGrants: HL_ON,
        enabledGates: NO_GATES,
      }),
    ).toEqual(["propose_x", "hl__get_account"]);
  });

  it("routine 来源：没有只给 user 的 propose", () => {
    expect(
      registry.activeToolNames({
        source: "routine",
        searchAllowed: true,
        connectorGrants: HL_ON,
        enabledGates: NO_GATES,
      }),
    ).toEqual(["web_search", "hl__get_account"]);
    expect(
      registry.activeToolNames({
        source: "routine",
        searchAllowed: false,
        connectorGrants: HL_ON,
        enabledGates: NO_GATES,
      }),
    ).toEqual(["hl__get_account"]);
  });

  it("能力门（ADR-0327 §3）：`requires` 全开才可见，缺省不可见；来源仍按 `sources` 收窄", () => {
    const withComputer = createToolRegistry([
      core(tool("web_search", { quota: "search", taintSource: true })),
      {
        id: "computer",
        layer: "execution",
        tools: [
          tool("computer__run", {
            layer: "execution",
            effect: "unattended",
            sources: ["user"],
            requires: [COMPUTER],
          }),
        ],
      },
    ]);
    const scope = {
      source: "user",
      searchAllowed: true,
      connectorGrants: HL_ON,
      enabledGates: NO_GATES,
    } as const;
    expect(withComputer.activeToolNames(scope)).toEqual(["web_search"]);
    expect(withComputer.activeToolNames({ ...scope, enabledGates: new Set([COMPUTER]) })).toEqual([
      "web_search",
      "computer__run",
    ]);
    expect(
      withComputer.activeToolNames({
        ...scope,
        source: "routine",
        enabledGates: new Set([COMPUTER]),
      }),
    ).toEqual(["web_search"]);
  });

  it("多道门（SIGLA-2257）：桌面 tool 落云电脑时两边都要（copy_to_computer）", () => {
    const registry = createToolRegistry([
      {
        id: "desktop",
        layer: "execution",
        tools: [
          tool("desktop__read_file", {
            layer: "execution",
            effect: "unattended",
            sources: ["user"],
            requires: [DESKTOP],
          }),
          tool("desktop__copy_to_computer", {
            layer: "execution",
            effect: "unattended",
            sources: ["user"],
            requires: [DESKTOP, COMPUTER],
          }),
        ],
      },
    ]);
    const scope = {
      source: "user",
      searchAllowed: false,
      connectorGrants: HL_ON,
      enabledGates: NO_GATES,
    } as const;
    expect(registry.activeToolNames(scope)).toEqual([]);
    expect(registry.activeToolNames({ ...scope, enabledGates: new Set([DESKTOP]) })).toEqual([
      "desktop__read_file",
    ]);
    expect(
      registry.activeToolNames({ ...scope, enabledGates: new Set([DESKTOP, COMPUTER]) }),
    ).toEqual(["desktop__read_file", "desktop__copy_to_computer"]);
  });

  it("venue 没启用：该 venue 的 tool 全不可用，核心层恒开（ADR-0221 §4）", () => {
    expect(
      registry.activeToolNames({
        source: "user",
        searchAllowed: true,
        connectorGrants: {},
        enabledGates: NO_GATES,
      }),
    ).toEqual(["web_search", "propose_x"]);
  });
});

describe("连接授予级别（ADR-0290 §3）", () => {
  const registry = createToolRegistry([
    hl(
      tool("hl__get_account", hlFacts),
      tool("hl__place_order", { ...hlFacts, effect: VENUE_WRITE, concurrency: "serial" }),
    ),
    core(tool("web_search")),
  ]);
  const scope = { source: "user", searchAllowed: true, enabledGates: NO_GATES } as const;
  const READ = { hl: { level: "read", aliases: ["hl"], writeAliases: [] } } as const;

  it("off 整组不可见；read 只放只读；write 读写都放；核心层恒开", () => {
    expect(registry.activeToolNames({ ...scope, connectorGrants: {} })).toEqual(["web_search"]);
    expect(registry.activeToolNames({ ...scope, connectorGrants: READ })).toEqual([
      "hl__get_account",
      "web_search",
    ]);
    expect(registry.activeToolNames({ ...scope, connectorGrants: HL_ON })).toEqual([
      "hl__get_account",
      "hl__place_order",
      "web_search",
    ]);
  });

  it("降到 read：已加载集里的写 tool 要移出，读 tool 留下", () => {
    expect(registry.ungrantedTools(["hl__get_account", "hl__place_order"], READ)).toEqual([
      "hl__place_order",
    ]);
  });
});

describe("visibleTools：exposure 恒生效（ADR-0294 §1）", () => {
  const registry = createToolRegistry([
    hl(
      tool("hl__get_account", hlFacts),
      tool("hl__get_candles", { ...hlFacts, exposure: "deferred" }),
      tool("hl__get_fills", { ...hlFacts, exposure: "deferred", sources: ["user"] }),
    ),
    core(tool("web_search", { quota: "search" }), tool(TOOL_SEARCH_NAME)),
  ]);
  const scope = {
    source: "user",
    searchAllowed: true,
    connectorGrants: HL_ON,
    enabledGates: NO_GATES,
  } as const;
  const visible = (loaded: readonly string[] = []) =>
    registry.visibleTools({ ...scope, loaded: new Set(loaded) });

  it("deferred 未加载不可见，延迟集非空时 tool_search 出现（不看模型窗口）", () => {
    expect(visible()).toEqual(["hl__get_account", "web_search", TOOL_SEARCH_NAME]);
  });

  it("已加载的按声明序放出", () => {
    expect(visible(["hl__get_candles"])).toEqual([
      "hl__get_account",
      "hl__get_candles",
      "web_search",
      TOOL_SEARCH_NAME,
    ]);
  });

  it("已加载但本 Run 来源 / 检索状态不可用的照旧不出现", () => {
    expect(
      registry.visibleTools({
        source: "routine",
        searchAllowed: false,
        connectorGrants: HL_ON,
        enabledGates: NO_GATES,
        loaded: new Set(["hl__get_fills"]),
      }),
    ).toEqual(["hl__get_account", TOOL_SEARCH_NAME]);
  });

  it("loadableToolNames：本 Run 可用的 deferred（tool_search 的检索范围）", () => {
    expect(registry.loadableToolNames(scope)).toEqual(["hl__get_candles", "hl__get_fills"]);
    expect(registry.loadableToolNames({ ...scope, source: "routine" })).toEqual([
      "hl__get_candles",
    ]);
  });

  it("延迟集为空（venue 关掉）：tool_search 不出现，不留任何该 venue 的 tool", () => {
    expect(
      registry.visibleTools({
        ...scope,
        connectorGrants: {},
        loaded: new Set(["hl__get_candles"]),
      }),
    ).toEqual(["web_search"]);
  });

  it("tool_search 的来源不含本 Run 来源：不出现", () => {
    const routineless = createToolRegistry([
      hl(tool("hl__get_candles", { ...hlFacts, exposure: "deferred" })),
      core(tool(TOOL_SEARCH_NAME, { sources: ["user"] })),
    ]);
    expect(routineless.visibleTools({ ...scope, source: "routine", loaded: new Set() })).toEqual(
      [],
    );
  });

  it("description(name, gates)：tool_search 按组内联门内的 deferred 名，其余同契约", () => {
    expect(
      registry.description(TOOL_SEARCH_NAME, { connectorGrants: HL_ON, enabledGates: NO_GATES }),
    ).toContain("hl (Hyperliquid): hl__get_candles, hl__get_fills");
    expect(
      registry.description(TOOL_SEARCH_NAME, { connectorGrants: {}, enabledGates: NO_GATES }),
    ).not.toContain("hl__");
    expect(
      registry.description("web_search", { connectorGrants: {}, enabledGates: NO_GATES }),
    ).toBe(registry.mustContract("web_search").description);
  });

  it("同一授予下名单逐字不变（与 venue 列举顺序无关）", () => {
    const first = registry.description(TOOL_SEARCH_NAME, {
      connectorGrants: HL_ON,
      enabledGates: NO_GATES,
    });
    expect(
      registry.description(TOOL_SEARCH_NAME, { connectorGrants: HL_ON, enabledGates: NO_GATES }),
    ).toBe(first);
    expect(registry.mustContract(TOOL_SEARCH_NAME).description).toBe(first);
  });

  it("ungrantedTools：授予外的与已不在注册表的", () => {
    expect(registry.ungrantedTools(["hl__get_candles", "web_search", "gone__tool"], {})).toEqual([
      "hl__get_candles",
      "gone__tool",
    ]);
    expect(registry.ungrantedTools(["hl__get_candles"], HL_ON)).toEqual([]);
  });
});

describe("暴露定额（ADR-0294 §2 / §3）：装配期断言", () => {
  const serviceManifest = (tools: ToolContract[]): ConnectorManifest => ({
    id: "gcal",
    title: "Google Calendar",
    kind: "service",
    source: "catalog",
    implementation: "native",
    auth: "oauth2",
    oauth: { provider: "google", readScopes: ["https://example.com/gcal.read"] },
    egress: ["www.googleapis.com"],
    dataUse: "no_training",
    cardKinds: [],
    tools,
  });
  const gcalFacts = { layer: "connector", connector: "gcal" } as const;

  it("venue 以外的 connector 声明 direct 即失败", () => {
    expect(() =>
      createToolRegistry([serviceManifest([tool("gcal__list_events", gcalFacts)])]),
    ).toThrow(/"gcal__list_events" belongs to service connector "gcal" and must be deferred/);
  });

  it("官方清单单个 tool 定义超 1k token 即失败", () => {
    const huge = {
      ...tool("gcal__list_events", { ...gcalFacts, exposure: "deferred" }),
      description: "x".repeat(4_100),
    };
    expect(() => createToolRegistry([serviceManifest([huge])])).toThrow(
      /"gcal__list_events" definition is ~[\d.]+ tokens, over the 1000-token limit/,
    );
  });

  it("常驻集超 30 个即失败", () => {
    const tools = Array.from({ length: 31 }, (_, index) => tool(`core_tool_${String(index)}`));
    expect(() => createToolRegistry([core(...tools)])).toThrow(
      /resident tool set is 31 tools .* over the 30 \/ 12250 budget/,
    );
    expect(() => createToolRegistry([core(...tools.slice(0, 30))])).not.toThrow();
  });

  it("常驻集定义合计超 12.25k token 即失败（tool_search 按名单写满计）", () => {
    // 每个 ≈ 1.2k token
    const heavy = Array.from({ length: 10 }, (_, index) => ({
      ...tool(`core_tool_${String(index)}`),
      description: "x".repeat(4_800),
    }));
    expect(() => createToolRegistry([core(...heavy)])).toThrow(/over the 30 \/ 12250 budget/);
    // 9 个 ≈ 10.9k 本身不超；加上按 6000 字符名单计的 tool_search（≈ 1.7k）就超了
    expect(() => createToolRegistry([core(...heavy.slice(0, 9))])).not.toThrow();
    expect(() => createToolRegistry([core(...heavy.slice(0, 9), tool(TOOL_SEARCH_NAME))])).toThrow(
      /over the 30 \/ 12250 budget/,
    );
  });
});

describe("开放契约（ADR-0327 §3）", () => {
  const writeTool = (ext?: Record<string, unknown>) =>
    tool("propose_x", { effect: PERSISTENT_CHANGE, sources: ["user"], ...(ext ? { ext } : {}) });
  const extension = {
    fields: { reviewWindowMs: z.number().int().positive() },
    assert: ({ contract }: { readonly contract: ToolContract }) =>
      contract.facts.ext?.["reviewWindowMs"] !== undefined && contract.facts.effect === "read"
        ? [`"${contract.name}" declares reviewWindowMs but is read`]
        : [],
  };

  it("`ext` 只放持有能力声明过的键，值过其 schema", () => {
    expect(() => createToolRegistry([core(writeTool({ reviewWindowMs: 1000 }))])).toThrow(
      /"propose_x" has undeclared ext fact "reviewWindowMs"/,
    );
    expect(() =>
      createToolRegistry([core(writeTool({ reviewWindowMs: -1 }))], { extensions: [extension] }),
    ).toThrow(/"propose_x" ext fact "reviewWindowMs" is malformed/);
    expect(() =>
      createToolRegistry([core(writeTool({ reviewWindowMs: 1000 }))], { extensions: [extension] }),
    ).not.toThrow();
  });

  it("能力的跨字段断言不过即失败；同一 ext 键两处声明即失败", () => {
    expect(() =>
      createToolRegistry([core(tool("lookup", { ext: { reviewWindowMs: 1000 } }))], {
        extensions: [extension],
      }),
    ).toThrow(/"lookup" declares reviewWindowMs but is read/);
    expect(() =>
      createToolRegistry([core(writeTool())], { extensions: [extension, extension] }),
    ).toThrow(/ext fact "reviewWindowMs" is declared twice/);
  });

  it("给了审批种类声明表：`{ approval: K }` 的 K 须已声明", () => {
    const spec = {
      kind: "persistent_change",
      ttlMs: () => 1000,
      settleOn: ["mobile"],
      editable: false,
    } as const;
    expect(() =>
      createToolRegistry([core(writeTool())], { approvalKinds: { persistent_change: spec } }),
    ).not.toThrow();
    expect(() => createToolRegistry([core(writeTool())], { approvalKinds: {} })).toThrow(
      /"propose_x" needs undeclared approval kind "persistent_change"/,
    );
  });

  it("卡片 kind 由各包登记：同一 kind 两处登记即失败", () => {
    expect(() =>
      createToolRegistry([core(tool("lookup", { cardKinds: ["core.settings"] }))], {
        cardKinds: [
          registerCardKinds("core", ["core.settings"]),
          registerCardKinds("core", ["core.settings"]),
        ],
      }),
    ).toThrow(/"core.settings" is registered by both "core" and "core"/);
    expect(() => registerCardKinds("hl", ["core.settings"])).toThrow(
      /"core.settings" must be namespaced "hl."/,
    );
  });

  it("description：`tool_search` 名单只按 listingGates 收窄，其余门不改名单", () => {
    const SKILL_WRITES = capabilityGate("skills.writes");
    const registry = createToolRegistry(
      [
        core(
          tool("save_note", { exposure: "deferred", requires: [SKILL_WRITES] }),
          tool(TOOL_SEARCH_NAME),
        ),
        {
          id: "computer",
          layer: "execution",
          tools: [
            tool("computer__run", {
              layer: "execution",
              effect: "unattended",
              exposure: "deferred",
              requires: [COMPUTER],
            }),
          ],
        },
      ],
      { listingGates: [COMPUTER] },
    );
    const closed = registry.description(TOOL_SEARCH_NAME, {
      connectorGrants: {},
      enabledGates: NO_GATES,
    });
    expect(closed).toContain("save_note");
    expect(closed).not.toContain("computer__run");
    expect(
      registry.description(TOOL_SEARCH_NAME, {
        connectorGrants: {},
        enabledGates: new Set([COMPUTER]),
      }),
    ).toContain("computer__run");
  });
});
