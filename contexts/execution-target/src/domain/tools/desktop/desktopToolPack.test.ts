import { describe, expect, it } from "vitest";

import type { DesktopNodeView } from "../../value-objects/desktop/desktopNodeSettingsProtocol";
import { COMPUTER_GATE } from "../computer/computerToolPack";
import {
  browserActAction,
  browserReadAction,
  browserScreenshotAction,
  browserTabsAction,
  decodeBrowserActParams,
  desktopActionCanonical,
  desktopActionHash,
} from "./desktopActions";
import {
  DESKTOP_COMMAND_LIST_TOOL,
  DESKTOP_COMMAND_OUTPUT_TOOL,
  DESKTOP_COMMAND_STOP_TOOL,
} from "./desktopBackgroundCommands";
import { DESKTOP_BROWSER_ACT_TOOL, DesktopBrowserActInputSchema } from "./desktopBrowserAct";
import {
  clipDesktopText,
  DESKTOP_BROWSER_READ_TOOL,
  DESKTOP_SNAPSHOT_MAX_CHARS,
  DesktopBrowserReadInputSchema,
  desktopBrowserReadOutput,
  desktopConfirmationCardsOf,
  truncateDesktopSnapshot,
} from "./desktopBrowserRead";
import {
  decodeDesktopScreenshot,
  DESKTOP_BROWSER_SCREENSHOT_TOOL,
  DesktopBrowserScreenshotInputSchema,
  desktopBrowserScreenshotOutput,
} from "./desktopBrowserScreenshot";
import {
  decodeDesktopTabs,
  DESKTOP_BROWSER_TABS_TOOL,
  DesktopBrowserTabsInputSchema,
} from "./desktopBrowserTabs";
import { DESKTOP_RUN_TOOL } from "./desktopCommands";
import {
  DESKTOP_CARD_ERROR_CODES,
  DESKTOP_ERROR_CODES,
  desktopErrorPresentation,
  desktopNodeErrorOf,
  desktopToolError,
} from "./desktopErrors";
import {
  DESKTOP_COPY_TO_COMPUTER_TOOL,
  DESKTOP_LIST_FILES_TOOL,
  DESKTOP_READ_FILE_TOOL,
  DESKTOP_WRITE_FILE_TOOL,
} from "./desktopFiles";
import {
  desktopNodeCandidates,
  desktopPackVisible,
  selectDesktopNode,
} from "./desktopNodeSelection";
import { DESKTOP_CARD_KINDS, DESKTOP_GATE, DESKTOP_TOOL_PACK } from "./desktopToolPack";

const node = (overrides: Partial<DesktopNodeView> = {}): DesktopNodeView => ({
  nodeId: "n1",
  name: "MacBook Pro",
  online: true,
  lastSeenAt: "2026-11-10T00:00:00.000Z",
  enabled: true,
  disabledRemotely: false,
  trusted: false,
  approvers: [],
  commands: [],
  activity: [],
  ...overrides,
});

describe("desktop 包契约（SIGLA-2246，规格 §3.1）", () => {
  it("浏览器四件 + 文件四件 + 命令与后台命令三件齐备：execution 层 / desktop_action / 恒污染 / 聊天、后台命令与 Routine 来源", () => {
    expect(DESKTOP_TOOL_PACK.layer).toBe("execution");
    expect(DESKTOP_TOOL_PACK.tools.map((tool) => tool.name)).toEqual([
      DESKTOP_BROWSER_TABS_TOOL,
      DESKTOP_BROWSER_READ_TOOL,
      DESKTOP_BROWSER_SCREENSHOT_TOOL,
      DESKTOP_BROWSER_ACT_TOOL,
      DESKTOP_LIST_FILES_TOOL,
      DESKTOP_READ_FILE_TOOL,
      DESKTOP_WRITE_FILE_TOOL,
      DESKTOP_COPY_TO_COMPUTER_TOOL,
      DESKTOP_RUN_TOOL,
      DESKTOP_COMMAND_OUTPUT_TOOL,
      DESKTOP_COMMAND_STOP_TOOL,
      DESKTOP_COMMAND_LIST_TOOL,
    ]);
    for (const tool of DESKTOP_TOOL_PACK.tools) {
      expect(tool.facts).toMatchObject({
        layer: "execution",
        effect: "unattended",
        taintSource: { kind: "desktop" },
        requires: expect.arrayContaining([DESKTOP_GATE]),
      });
      expect(tool.facts.sources).toContain("user");
      expect(tool.facts.sources).toContain("desktop_command");
      expect(tool.facts.cardKinds.every((kind) => DESKTOP_CARD_KINDS.kinds.includes(kind))).toBe(
        true,
      );
    }
    // 常驻集定额（ADR-0294 §2，SIGLA-2388）：读页 / 读文件 / 跑命令常驻，其余 deferred。
    expect(
      DESKTOP_TOOL_PACK.tools
        .filter((tool) => tool.facts.exposure === "direct")
        .map((tool) => tool.name),
    ).toEqual([DESKTOP_BROWSER_READ_TOOL, DESKTOP_READ_FILE_TOOL, DESKTOP_RUN_TOOL]);
    // Routine 能用浏览器 / 文件 / 前台命令；后台命令三件与 `copy_to_computer` 不在它的可见集里（SIGLA-2259，规格 §6）。
    expect(
      DESKTOP_TOOL_PACK.tools
        .filter((tool) => tool.facts.sources.includes("routine"))
        .map((tool) => tool.name),
    ).toEqual([
      DESKTOP_BROWSER_TABS_TOOL,
      DESKTOP_BROWSER_READ_TOOL,
      DESKTOP_BROWSER_SCREENSHOT_TOOL,
      DESKTOP_BROWSER_ACT_TOOL,
      DESKTOP_LIST_FILES_TOOL,
      DESKTOP_READ_FILE_TOOL,
      DESKTOP_WRITE_FILE_TOOL,
      DESKTOP_RUN_TOOL,
    ]);
    // 只有 `copy_to_computer` 另需云电脑权益（ADR-0266 §3，SIGLA-2257）。
    expect(
      DESKTOP_TOOL_PACK.tools
        .filter((tool) => (tool.facts.requires ?? []).includes(COMPUTER_GATE))
        .map((tool) => tool.name),
    ).toEqual([DESKTOP_COPY_TO_COMPUTER_TOOL]);
  });

  it("标签 / 截图入参：tabId 必填；tabs 只有 node", () => {
    expect(DesktopBrowserTabsInputSchema.safeParse({}).success).toBe(true);
    expect(DesktopBrowserTabsInputSchema.safeParse({ node: "Mac" }).success).toBe(true);
    expect(DesktopBrowserTabsInputSchema.safeParse({ tabId: "1" }).success).toBe(false);
    expect(DesktopBrowserScreenshotInputSchema.safeParse({ tabId: "3" }).success).toBe(true);
    expect(DesktopBrowserScreenshotInputSchema.safeParse({}).success).toBe(false);
  });

  it("act 入参：六种动作；navigate 只收 http(s)；press 只收封闭键集；多余字段拒收", () => {
    for (const action of [
      { type: "navigate", url: "https://x.com/a" },
      { type: "click", ref: "1" },
      { type: "type", ref: "2", text: "hello" },
      { type: "press", key: "Enter" },
      { type: "scroll", dy: -300 },
      { type: "select", ref: "3", value: "ca" },
    ]) {
      expect(
        DesktopBrowserActInputSchema.safeParse({ tabId: "3", action }).success,
        JSON.stringify(action),
      ).toBe(true);
    }
    for (const bad of [
      { tabId: "3", action: { type: "navigate", url: "file:///etc/passwd" } },
      { tabId: "3", action: { type: "navigate", url: "chrome://settings" } },
      { tabId: "3", action: { type: "press", key: "F1" } },
      { tabId: "3", action: { type: "scroll", dy: 0 } },
      { tabId: "3", action: { type: "click", ref: "abc" } },
      { tabId: "3", action: { type: "click", ref: "1", text: "x" } },
      { action: { type: "click", ref: "1" } },
    ]) {
      expect(DesktopBrowserActInputSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("入参 zod：tabId 与 url 二选一；url 只收 http(s)；node 可选", () => {
    expect(DesktopBrowserReadInputSchema.safeParse({ tabId: "3" }).success).toBe(true);
    expect(
      DesktopBrowserReadInputSchema.safeParse({ url: "https://x.com/a", node: "Mac" }).success,
    ).toBe(true);
    for (const bad of [
      {},
      { tabId: "3", url: "https://x.com" },
      { url: "file:///etc/passwd" },
      { tabId: "" },
      { url: "https://x.com", extra: true },
    ]) {
      expect(DesktopBrowserReadInputSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("结构化动作与 actionHash（规格 §3.1 / §4.3）", () => {
  const action = browserReadAction({ tabId: "3", nodeId: "n1", toolCallId: "c1" });

  it("同一动作稳定；规范字节含类别 / 节点 / 工具调用 id / 排序后的参数", () => {
    expect(desktopActionCanonical(action)).toBe(
      'sigla-desktop-action/v1\nbrowser_read\nn1\nc1\n{"tabId":"3","url":null}',
    );
  });

  it("任一参数变即变（参数、nodeId、toolCallId）", async () => {
    const base = await desktopActionHash(action);
    const variants = [
      browserReadAction({ tabId: "4", nodeId: "n1", toolCallId: "c1" }),
      browserReadAction({ url: "https://x.com", nodeId: "n1", toolCallId: "c1" }),
      browserReadAction({ tabId: "3", nodeId: "n2", toolCallId: "c1" }),
      browserReadAction({ tabId: "3", nodeId: "n1", toolCallId: "c2" }),
    ];
    for (const variant of variants) expect(await desktopActionHash(variant)).not.toBe(base);
    expect(
      await desktopActionHash(browserReadAction({ tabId: "3", nodeId: "n1", toolCallId: "c1" })),
    ).toBe(base);
    expect(base).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("结构化动作：act 的参数与复验（SIGLA-2250）", () => {
  it("参数把该类型用到的字段写全、其余 null；与 decodeBrowserActParams 严格互逆", () => {
    const cases = [
      { type: "navigate", url: "https://x.com/a" },
      { type: "click", ref: "1" },
      { type: "type", ref: "2", text: "" },
      { type: "press", key: "Enter" },
      { type: "scroll", dy: 400 },
      { type: "select", ref: "3", value: "ca" },
    ] as const;
    for (const action of cases) {
      const built = browserActAction({
        tabId: "3",
        action,
        nodeId: "n1",
        toolCallId: "c1",
      });
      expect(built.category).toBe("browser_act");
      expect(built.params["kind"]).toBe(action.type);
      expect(decodeBrowserActParams(built.params)).toEqual({ tabId: "3", action });
    }
  });

  it("act 的规范字节含动作类型与字段；不同动作 / 不同文字 → 不同哈希", async () => {
    const build = (action: Parameters<typeof browserActAction>[0]["action"]) =>
      browserActAction({ tabId: "3", action, nodeId: "n1", toolCallId: "c1" });
    expect(desktopActionCanonical(build({ type: "type", ref: "1", text: "hi" }))).toBe(
      'sigla-desktop-action/v1\nbrowser_act\nn1\nc1\n{"dy":null,"key":null,"kind":"type","ref":"1","tabId":"3","text":"hi","url":null,"value":null}',
    );
    const hashes = await Promise.all(
      [
        { type: "type", ref: "1", text: "hi" },
        { type: "type", ref: "1", text: "ho" },
        { type: "click", ref: "1" },
        { type: "navigate", url: "https://x.com" },
      ].map((action) => desktopActionHash(build(action as never))),
    );
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it("tabs / screenshot 的规范字节", () => {
    expect(browserTabsAction({ nodeId: "n1", toolCallId: "c1" }).params).toEqual({});
    expect(
      desktopActionCanonical(
        browserScreenshotAction({ tabId: "3", nodeId: "n1", toolCallId: "c1" }),
      ),
    ).toBe('sigla-desktop-action/v1\nbrowser_screenshot\nn1\nc1\n{"tabId":"3"}');
  });
});

describe("输出解码：标签 / 截图（SIGLA-2250）", () => {
  it("标签列表：坏条目丢弃、形状不对整包 none；上限 200", () => {
    expect(
      decodeDesktopTabs([
        { tabId: "1", url: "https://a.test", title: "A", active: true },
        { tabId: 2, url: "https://b.test", title: "B" },
        { tabId: "3", url: "https://c.test", title: "C", active: false },
      ]),
    ).toEqual([
      { tabId: "1", url: "https://a.test", title: "A", active: true },
      { tabId: "3", url: "https://c.test", title: "C", active: false },
    ]);
    expect(decodeDesktopTabs("nope")).toBeNull();
  });

  it("截图输出只带元信息（字节不进模型上下文）", () => {
    const output = desktopBrowserScreenshotOutput({
      screenshot: {
        tabId: "3",
        url: "https://a.test/x?q=1",
        title: "A",
        capturedAt: "2026-11-11T00:00:00.000Z",
        mediaType: "image/jpeg",
        data: "A".repeat(4_000),
      },
      node: { nodeId: "n1", name: "MacBook Pro" },
      asOf: "2026-11-11T00:00:01.000Z",
    });
    expect(output.snapshot).toEqual({
      tabId: "3",
      url: "https://a.test/x?q=1",
      title: "A",
      capturedAt: "2026-11-11T00:00:00.000Z",
      image: { mediaType: "image/jpeg", sizeBytes: 3_000 },
    });
    // 输出里不含 base64 本体
    expect(JSON.stringify(output)).not.toContain("AAAAAAAA");
    expect(output.cards).toMatchObject([{ kind: "desktop.browser", tabId: "3" }]);
  });

  it("截图：只收 jpeg / png 且 base64 非空", () => {
    const shot = {
      tabId: "3",
      url: "https://a.test",
      title: "A",
      capturedAt: "2026-11-11T00:00:00.000Z",
      mediaType: "image/jpeg",
      data: "AAAA",
    };
    expect(decodeDesktopScreenshot(shot)).toEqual(shot);
    expect(decodeDesktopScreenshot({ ...shot, mediaType: "image/gif" })).toBeNull();
    expect(decodeDesktopScreenshot({ ...shot, data: "" })).toBeNull();
  });
});

describe("包可见性与选电脑（规格 §3.2–§3.4）", () => {
  it("至少一台开着开关即整包可见；在线 / 停用 / 信任都不改", () => {
    expect(desktopPackVisible([])).toBe(false);
    expect(desktopPackVisible([node({ enabled: false })])).toBe(false);
    expect(
      desktopPackVisible([node({ enabled: false }), node({ nodeId: "n2", online: false })]),
    ).toBe(true);
    expect(desktopPackVisible([node({ trusted: true })])).toBe(true);
    expect(desktopNodeCandidates([node({ enabled: false })])).toEqual([]);
  });

  it("没传 node：单台自动选；多台 node_ambiguous 并附候选", () => {
    const single = selectDesktopNode([node({ enabled: false }), node()], undefined);
    expect(single).toMatchObject({ ok: true, node: { nodeId: "n1" } });

    const many = selectDesktopNode([node(), node({ nodeId: "n2", name: "Studio" })], undefined);
    expect(many).toMatchObject({
      ok: false,
      error: "node_ambiguous",
      candidates: [
        {
          name: "MacBook Pro",
          online: true,
          lastSeenAt: "2026-11-10T00:00:00.000Z",
          trusted: false,
        },
        { name: "Studio", online: true, trusted: false },
      ],
    });
  });

  it("传了 node：名字不分大小写匹配；对不上 node_not_found；关着开关的节点不匹配", () => {
    const nodes = [node(), node({ nodeId: "n2", name: "Studio" })];
    expect(selectDesktopNode(nodes, " studio ")).toMatchObject({
      ok: true,
      node: { nodeId: "n2" },
    });
    expect(selectDesktopNode(nodes, "n1")).toMatchObject({ ok: true, node: { nodeId: "n1" } });
    expect(selectDesktopNode(nodes, "Linux")).toMatchObject({
      ok: false,
      error: "node_not_found",
    });
    expect(selectDesktopNode([node({ enabled: false })], "MacBook Pro")).toMatchObject({
      ok: false,
      error: "node_not_found",
    });
  });

  it("Routine 只解析到绑定的那一台", () => {
    const nodes = [node(), node({ nodeId: "n2", name: "Studio" })];
    expect(selectDesktopNode(nodes, undefined, "n2")).toMatchObject({
      ok: true,
      node: { nodeId: "n2" },
    });
    expect(selectDesktopNode(nodes, "MacBook Pro", "n2")).toMatchObject({
      ok: false,
      error: "node_not_found",
    });
  });
});

describe("错误码封闭清单与呈现二分（规格 §7）", () => {
  it("清单封闭；出卡 / 靠模型 / 确认终态三分", () => {
    expect(DESKTOP_CARD_ERROR_CODES.every((code) => DESKTOP_ERROR_CODES.includes(code))).toBe(true);
    expect(desktopErrorPresentation("desktop_offline")).toBe("card");
    expect(desktopErrorPresentation("blocked_finance_site")).toBe("card");
    expect(desktopErrorPresentation("node_ambiguous")).toBe("model");
    expect(desktopErrorPresentation("element_not_found")).toBe("model");
    expect(desktopErrorPresentation("confirmation_denied")).toBe("confirmation");
    expect(desktopErrorPresentation("user_away")).toBe("confirmation");
    expect(desktopToolError("desktop_offline").message).toMatch(/not queued/i);
    expect(desktopToolError("desktop_offline", { name: "Mac" })).toMatchObject({ name: "Mac" });
  });

  it("节点错误：未知码归 internal；多余字段丢掉，只留白名单", () => {
    expect(desktopNodeErrorOf({ error: "browser_unavailable" })).toMatchObject({
      error: "browser_unavailable",
    });
    expect(desktopNodeErrorOf({ error: "nope", message: "x", secret: "y" })).toEqual({
      error: "internal",
      message: "x",
    });
    expect(
      desktopNodeErrorOf({ error: "element_not_found", name: "Mac", url: "https://x" }),
    ).toEqual({
      error: "element_not_found",
      message: expect.any(String) as unknown as string,
      name: "Mac",
    });
  });
});

describe("快照与输出（规格 §5.1 / §11）", () => {
  it("16,000 字符保头截尾，按码点，不切代理对", () => {
    const text = `${"a".repeat(DESKTOP_SNAPSHOT_MAX_CHARS - 1)}🚀尾`;
    const clipped = truncateDesktopSnapshot(text);
    // 16,000 个码点（emoji 占两个 UTF-16 单元，但不切开）
    expect(Array.from(clipped.text)).toHaveLength(DESKTOP_SNAPSHOT_MAX_CHARS);
    expect(clipped.text.endsWith("🚀")).toBe(true);
    expect(clipped.truncated).toEqual({
      shownChars: DESKTOP_SNAPSHOT_MAX_CHARS,
      totalChars: Array.from(text).length,
    });
    expect(truncateDesktopSnapshot("short").truncated).toBeNull();
    expect(clipDesktopText("abcdef", 3)).toBe("abc");
  });

  it("输出：正文 nonce 包裹、卡片只带展示字段、执行端标电脑名", () => {
    const output = desktopBrowserReadOutput({
      snapshot: {
        tabId: "3",
        url: "https://example.com/post",
        title: "A post",
        capturedAt: "2026-11-10T00:00:00.000Z",
        text: "visible text",
      },
      node: { nodeId: "n1", name: "MacBook Pro" },
      asOf: "2026-11-10T00:00:01.000Z",
      nonce: "n-1",
    });
    expect(output.snapshot.text).toBe(
      '<<<untrusted_content id="n-1">>>\nvisible text\n<<<end_untrusted_content id="n-1">>>',
    );
    expect(output.cards).toEqual([
      {
        kind: "desktop.browser",
        url: "https://example.com/post",
        title: "A post",
        tabId: "3",
        capturedAt: "2026-11-10T00:00:00.000Z",
        executionTarget: { kind: "desktop", nodeId: "n1", name: "MacBook Pro" },
      },
    ]);
  });

  it("确认终态码出确认卡，其余码不出", () => {
    const target = { kind: "desktop", nodeId: "n1", name: "Mac" } as const;
    expect(
      desktopConfirmationCardsOf("confirmation_denied", DESKTOP_BROWSER_READ_TOOL, target),
    ).toEqual([
      {
        kind: "desktop.confirmation",
        state: "denied",
        by: null,
        action: DESKTOP_BROWSER_READ_TOOL,
        executionTarget: target,
      },
    ]);
    expect(
      desktopConfirmationCardsOf("desktop_offline", DESKTOP_BROWSER_READ_TOOL, target),
    ).toEqual([]);
  });
});
