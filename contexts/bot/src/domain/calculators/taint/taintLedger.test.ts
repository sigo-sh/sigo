import { describe, expect, it } from "vitest";

import { taintsContext, wrapUntrustedContent, type TaintSource } from "@sigla/agent-tooling";

import { EMPTY_APPROVAL_LEDGER } from "../approvalLedger";
import {
  archivedSpanTaintSources,
  foldToolTaint,
  loadedMcpTaintSources,
  modelContextTaintSources,
  routineTaskTaintSources,
  routineViewTaintSources,
  toolTaintSources,
  turnTaintSources,
  webTaintSources,
  writeIntentTaintSources,
  type ModelContextTaint,
} from "./taintLedger";

// 每条用例标注它对齐的 apps/bot 集成测（chat / externalWrite / desktopBrowserRead / connector），见 SIG-146 证据 comment 的对照表。

const WEB: TaintSource = { kind: "web", ref: "coindesk.com" };
const CALENDAR: TaintSource = {
  kind: "connector",
  connector: "google_calendar",
  ref: "standup20261114",
};
const DESKTOP: TaintSource = { kind: "desktop", ref: "desktop__browser_read" };
const UNATTRIBUTED: TaintSource = { kind: "unattributed", ref: "" };

const text = (id: string, body: string) => ({
  id,
  role: "user",
  parts: [{ type: "text", text: body }],
});

function context(overrides: Partial<ModelContextTaint> = {}): ModelContextTaint {
  return {
    summary: null,
    archived: [],
    messages: [text("m1", "hi")],
    sourcesByOutputMessageId: new Map(),
    ...overrides,
  };
}

describe("tool 事件（afterToolCall）", () => {
  it("chat: web_search 结果 untrusted 包装进上下文 → 按来源域名记 web（去重、保序）", () => {
    expect(
      toolTaintSources({
        web: {
          untrusted: true,
          sourceUrls: ["https://coindesk.com/a", "https://www.coindesk.com/b", "https://x.com/c"],
        },
      }),
    ).toEqual([WEB, { kind: "web", ref: "x.com" }]);
  });

  it("chat: 没读进 untrusted 内容（失败 / 无结果 / 配额拒）→ 不记；认不出 URL 的网页读记一条无域名来源", () => {
    expect(
      toolTaintSources({ web: { untrusted: false, sourceUrls: ["https://coindesk.com"] } }),
    ).toEqual([]);
    expect(webTaintSources(["not a url"])).toEqual([{ kind: "web", ref: "" }]);
  });

  it("chat: 读不可信 skill → read_skill 报来的 skill / skill_import 来源原样按序并入", () => {
    const skill: TaintSource = { kind: "skill", ref: "sk_1@1" };
    const imported: TaintSource = { kind: "skill_import", ref: `paste ${"a".repeat(64)}` };
    expect(toolTaintSources({ reported: [skill, imported] })).toEqual([skill, imported]);
  });

  it("connector: 读结果带第三方内容 → connector 来源；干净的读（只回时间窗）不记", () => {
    expect(toolTaintSources({ reported: [CALENDAR] })).toEqual([CALENDAR]);
    expect(toolTaintSources({ reported: [] })).toEqual([]);
  });

  it("desktopBrowserRead: 事实表声明调用即污染的执行端 tool → 该 tool 一条 desktop 来源（Run 打 readUntrusted）", () => {
    expect(toolTaintSources({ reported: [DESKTOP] })).toEqual([DESKTOP]);
  });

  it("同 Run 多次调用累计：首次出现保序去重，有具体出处时不留兜底项", () => {
    expect(
      foldToolTaint([
        { web: { untrusted: true, sourceUrls: ["https://coindesk.com"] } },
        { reported: [UNATTRIBUTED] },
        { reported: [CALENDAR, WEB] },
        { reported: [DESKTOP] },
      ]),
    ).toEqual([WEB, CALENDAR, DESKTOP]);
  });
});

describe("每次模型调用前（beforeTurn）", () => {
  it("chat 共享 session: 前一 Run 读进的网页还在上下文里 → 后一 Run 经产出消息传递污染", () => {
    expect(
      turnTaintSources({
        mentioned: [],
        routineView: [],
        chatContext: context({
          messages: [text("m1", "search"), text("m2", "summary of the page")],
          sourcesByOutputMessageId: new Map([["m2", [WEB]]]),
        }),
      }),
    ).toEqual([WEB]);
  });

  it("chat: 上下文里还有 untrusted 包装却追不到出处 → 兜底项（非空即污染）", () => {
    const page = {
      id: "m2",
      role: "assistant",
      parts: [{ type: "text", text: wrapUntrustedContent("x", "n", 50) }],
    };
    const sources = turnTaintSources({
      mentioned: [],
      routineView: [],
      chatContext: context({ messages: [page] }),
    });
    expect(sources).toEqual([UNATTRIBUTED]);
    expect(taintsContext(sources)).toBe(true);
  });

  it("chat Routine 来源: 隔离关着时聊天上下文照样计入；隔离开着只看窄视图", () => {
    const chat = context({ sourcesByOutputMessageId: new Map([["m1", [WEB]]]) });
    expect(turnTaintSources({ mentioned: [], routineView: [], chatContext: chat })).toEqual([WEB]);
    expect(turnTaintSources({ mentioned: [], routineView: [], chatContext: null })).toEqual([]);
  });

  it("chat: 点名的不可信 skill 与窄视图来源并入", () => {
    const skill: TaintSource = { kind: "skill", ref: "sk_1@2" };
    expect(
      turnTaintSources({ mentioned: [skill], routineView: [CALENDAR], chatContext: context() }),
    ).toEqual([skill, CALENDAR]);
  });

  it("摘要接住被压缩内容的污染；没有压缩记录时看归档状态", () => {
    expect(modelContextTaintSources(context({ archived: [WEB] }))).toEqual([WEB]);
    expect(
      modelContextTaintSources(
        context({
          archived: [WEB],
          summary: {
            summary: "clean",
            approvalLedger: EMPTY_APPROVAL_LEDGER,
            taintSources: [CALENDAR],
          },
        }),
      ),
    ).toEqual([CALENDAR]);
    expect(
      modelContextTaintSources(
        context({
          summary: {
            summary: wrapUntrustedContent("x", "n", 50),
            approvalLedger: EMPTY_APPROVAL_LEDGER,
            taintSources: [],
          },
        }),
      ),
    ).toEqual([UNATTRIBUTED]);
  });
});

describe("Routine 窄视图", () => {
  it("task 可信 → 空；不可信 → 来源 Run 的来源；Routine 已删 / 追不到 → 兜底项", () => {
    expect(routineTaskTaintSources("trusted")).toEqual([]);
    expect(routineTaskTaintSources({ sourceRunTaints: [[WEB], []] })).toEqual([WEB]);
    expect(routineTaskTaintSources({ sourceRunTaints: [[], []] })).toEqual([UNATTRIBUTED]);
    expect(routineTaskTaintSources(null)).toEqual([UNATTRIBUTED]);
  });

  it("webhook 来件 / 照带的历史产出 / 包装段各自并入，干净视图为空", () => {
    const delivery: TaintSource = { kind: "webhook", ref: "dlv_1" };
    const own = { messages: [text("m9", "task")], sourcesByOutputMessageId: new Map() };
    const clean = {
      task: [],
      delivery: null,
      summaryWrapped: false,
      outputs: [],
      contextWrapped: false,
      own,
    };
    expect(routineViewTaintSources(clean)).toEqual([]);
    expect(
      routineViewTaintSources({
        ...clean,
        delivery,
        outputs: [{ sources: [CALENDAR], wrapped: false }],
      }),
    ).toEqual([delivery, CALENDAR]);
    expect(
      routineViewTaintSources({ ...clean, outputs: [{ sources: [], wrapped: true }] }),
    ).toEqual([UNATTRIBUTED]);
  });
});

describe("写意图（审批带的来源）", () => {
  it("externalWrite / chat: 污染 Run 的写意图带上 Run 的来源（tainted_context）；干净 Run 为空", () => {
    expect(
      writeIntentTaintSources({ taintSources: [CALENDAR], customEndpointProvider: null }),
    ).toEqual([CALENDAR]);
    expect(writeIntentTaintSources({ taintSources: [], customEndpointProvider: null })).toEqual([]);
  });

  it("端点来源位开着：并一条 custom_endpoint 只上卡，不单独判污染", () => {
    const sources = writeIntentTaintSources({ taintSources: [], customEndpointProvider: "my-llm" });
    expect(sources).toEqual([{ kind: "custom_endpoint", ref: "my-llm" }]);
    expect(taintsContext(sources)).toBe(false);
  });
});

describe("加载与归档", () => {
  it("自加 MCP 的 tool 在已加载集里即污染；官方 connector 不算", () => {
    expect(
      loadedMcpTaintSources([
        { name: "mcp_abc__search", ownerServerId: "mcp_abc" },
        { name: "google_calendar__list_events", ownerServerId: null },
      ]),
    ).toEqual([{ kind: "mcp", connector: "mcp_abc", ref: "mcp_abc__search" }]);
  });

  it("搬进冷归档的行：产出消息的来源合并；只有包装段追不到出处 → 兜底项；干净 → 空", () => {
    expect(archivedSpanTaintSources([[WEB], [WEB, CALENDAR]], () => true)).toEqual([WEB, CALENDAR]);
    expect(archivedSpanTaintSources([], () => true)).toEqual([UNATTRIBUTED]);
    expect(archivedSpanTaintSources([], () => false)).toEqual([]);
  });
});
