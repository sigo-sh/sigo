import { CoreSessions, type CoreSession } from "@sigo/environment/server";
import type { LayoutDocument } from "@sigo/layout/contract";
import { closingTerminals } from "@sigo/layout/server";
import { TerminalControl } from "@sigo/terminals/server";
import { describe, expect, test, vi } from "vitest";

import { handleWorkbenchApi, TerminalReruns } from "../src/workbench.ts";
import { memoryDocuments } from "./memory-documents.ts";

// 关窗格/标签后的终端收尾（SIGO-197 review H1/H3/H5）：只处理目标标签里的终端，写完后只释放不再出现在
// 文档里的地址；请求方断开也要收尾；结束终端要求接管权限。

const pane = (id: string, terminal: string) => ({
  id,
  type: "block" as const,
  content: { terminal },
});
const tab = (id: string, ...terminals: string[]) => ({
  id,
  name: id,
  root:
    terminals.length === 1
      ? pane(`p-${id}`, terminals[0]!)
      : {
          id: `g-${id}`,
          type: "row" as const,
          children: terminals.map((terminal, index) => pane(`p-${id}-${index}`, terminal)),
        },
});

function seed(): LayoutDocument {
  return {
    spaces: [
      { id: "sp-a", name: "sigo", folder: "", tabs: [tab("tb-a", "t1"), tab("tb-b", "t2")] },
    ],
  };
}

describe("closingTerminals", () => {
  test("close-tab 只取这个标签里的终端，不碰同一 Space 的其它标签", () => {
    expect(closingTerminals(seed(), { kind: "close-tab", spaceId: "sp-a", tabId: "tb-a" })).toEqual(
      ["t1"],
    );
  });

  test("close-pane 只取目标窗格的终端", () => {
    const document = {
      spaces: [{ id: "sp-a", name: "sigo", folder: "", tabs: [tab("tb-a", "t1", "t2")] }],
    } as LayoutDocument;
    expect(
      closingTerminals(document, {
        kind: "close-pane",
        spaceId: "sp-a",
        tabId: "tb-a",
        paneId: "p-tb-a-0",
      }),
    ).toEqual(["t1"]);
  });
});

interface ReleaseFakes {
  labels: { address: string; labels: Record<string, string> }[];
  kills: string[];
  active: () => boolean;
  mayControl: () => boolean;
}

async function close(
  intent: Record<string, unknown>,
  { labels, kills, active, mayControl }: ReleaseFakes,
) {
  const layout = memoryDocuments(seed());
  const documents = layout.documents;
  const fake = {
    coreId: "core-1",
    name: "core",
    directory: { cores: [] },
    documents: () => documents,
    terminal: async () => undefined,
    observe: () => {
      throw new Error("unused");
    },
    run: async () => "t9",
    kill: async (address: string) => {
      kills.push(address);
    },
    label: async (address: string, value: Record<string, string>) => {
      labels.push({ address, labels: value });
    },
    screen: async () => undefined,
    openActive: () => {
      throw new Error("unused");
    },
    input: async () => {},
  } as unknown as CoreSession;
  const coreSessions = new CoreSessions([]);
  vi.spyOn(coreSessions, "find").mockResolvedValue(fake);
  const response = await handleWorkbenchApi(
    {
      method: "POST",
      path: "/api/layout/edit",
      json: async () => ({ coreId: "core-1", version: 1, intent }),
    },
    {
      coreSessions,
      environmentId: "env-1",
      terminalControl: new TerminalControl(coreSessions, "env-1"),
      reruns: new TerminalReruns(coreSessions, "env-1"),
    },
    {
      controlScopeId: "scope",
      mayControl,
      holder: () => ({ kind: "computer" }),
      active,
      authorize: () => undefined,
      watch: () => () => {},
    },
  );
  return {
    status: response.status,
    body: await response.json(),
    layout,
    labels,
    kills,
  };
}

describe("关窗格/标签后的收尾", () => {
  test("keep 关标签 A：只清 A 的终端，标签 B 的终端留在文档、标签不变", async () => {
    const labels: ReleaseFakes["labels"] = [];
    const kills: string[] = [];
    const result = await close(
      { kind: "close-tab", spaceId: "sp-a", tabId: "tb-a", disposition: "keep" },
      { labels, kills, active: () => true, mayControl: () => true },
    );
    expect(result.status).toBe(200);
    expect(kills).toEqual([]);
    expect(labels).toEqual([
      {
        address: "t1",
        labels: { "herdr.space": "", "herdr.tab": "", "sigo.name": "" },
      },
    ]);
    const value = result.layout.current().value;
    expect(value.spaces[0]?.tabs.map(({ id }) => id)).toEqual(["tb-b"]);
    expect(JSON.stringify(value)).toContain('"terminal":"t2"');
  });

  test("end 关标签 A：只结束 A 的终端", async () => {
    const result = await close(
      { kind: "close-tab", spaceId: "sp-a", tabId: "tb-a", disposition: "end" },
      { labels: [], kills: [], active: () => true, mayControl: () => true },
    );
    expect(result.status).toBe(200);
    expect(result.kills).toEqual(["t1"]);
    expect(result.labels).toEqual([]);
  });

  test("同一终端还 split 在别的窗格：清标签只作用于已不再被引用的终端", async () => {
    const layout = memoryDocuments({
      spaces: [
        {
          id: "sp-a",
          name: "sigo",
          folder: "",
          tabs: [tab("tb-a", "t1"), tab("tb-b", "t1", "t2")],
        },
      ],
    });
    const labels: ReleaseFakes["labels"] = [];
    const kills: string[] = [];
    const fake = {
      coreId: "core-1",
      name: "core",
      directory: { cores: [] },
      documents: () => layout.documents,
      terminal: async () => undefined,
      run: async () => "t9",
      kill: async (address: string) => {
        kills.push(address);
      },
      label: async (address: string, value: Record<string, string>) => {
        labels.push({ address, labels: value });
      },
    } as unknown as CoreSession;
    const coreSessions = new CoreSessions([]);
    vi.spyOn(coreSessions, "find").mockResolvedValue(fake);
    const response = await handleWorkbenchApi(
      {
        method: "POST",
        path: "/api/layout/edit",
        json: async () => ({
          coreId: "core-1",
          version: 1,
          intent: { kind: "close-tab", spaceId: "sp-a", tabId: "tb-a", disposition: "keep" },
        }),
      },
      {
        coreSessions,
        environmentId: "env-1",
        terminalControl: new TerminalControl(coreSessions, "env-1"),
        reruns: new TerminalReruns(coreSessions, "env-1"),
      },
      {
        controlScopeId: "scope",
        mayControl: () => true,
        holder: () => ({ kind: "computer" }),
        active: () => true,
        authorize: () => undefined,
        watch: () => () => {},
      },
    );
    expect(response.status).toBe(200);
    // t1 还在 tb-b 的窗格里：不清标签、不结束；t2 完全不涉及。
    expect(labels).toEqual([]);
    expect(kills).toEqual([]);
  });

  test("写入后另一客户端把同一终端 split 回来：重读最新文档，不清共享标签（SIGO-195 review C4）", async () => {
    const layout = memoryDocuments(seed());
    // 本次关闭写入成功后，另一端立刻在新标签里放回 t1。
    layout.afterWrite.push((value) => ({
      spaces: value.spaces.map((space) => ({
        ...space,
        tabs: [...space.tabs, tab("tb-again", "t1")],
      })),
    }));
    const labels: ReleaseFakes["labels"] = [];
    const kills: string[] = [];
    const fake = {
      coreId: "core-1",
      name: "core",
      directory: { cores: [] },
      documents: () => layout.documents,
      terminal: async () => undefined,
      run: async () => "t9",
      kill: async (address: string) => {
        kills.push(address);
      },
      label: async (address: string, value: Record<string, string>) => {
        labels.push({ address, labels: value });
      },
    } as unknown as CoreSession;
    const coreSessions = new CoreSessions([]);
    vi.spyOn(coreSessions, "find").mockResolvedValue(fake);
    const response = await handleWorkbenchApi(
      {
        method: "POST",
        path: "/api/layout/edit",
        json: async () => ({
          coreId: "core-1",
          version: 1,
          intent: { kind: "close-tab", spaceId: "sp-a", tabId: "tb-a", disposition: "keep" },
        }),
      },
      {
        coreSessions,
        environmentId: "env-1",
        terminalControl: new TerminalControl(coreSessions, "env-1"),
        reruns: new TerminalReruns(coreSessions, "env-1"),
      },
      {
        controlScopeId: "scope",
        mayControl: () => true,
        holder: () => ({ kind: "computer" }),
        active: () => true,
        authorize: () => undefined,
        watch: () => () => {},
      },
    );
    expect(response.status).toBe(200);
    // 最新文档里 t1 又出现了：保留它的标签和程序。
    expect(labels).toEqual([]);
    expect(kills).toEqual([]);
  });

  test("布局已写成功后请求方断开（access 失效）：仍然清掉标签", async () => {
    let calls = 0;
    const labels: ReleaseFakes["labels"] = [];
    const kills: string[] = [];
    const result = await close(
      { kind: "close-tab", spaceId: "sp-a", tabId: "tb-a", disposition: "keep" },
      {
        labels,
        kills,
        // 第一次检查（请求开始）仍有效，写完后再查已经失效。
        active: () => calls++ === 0,
        mayControl: () => true,
      },
    );
    expect(result.status).toBe(401);
    expect(labels.map(({ address }) => address)).toEqual(["t1"]);
    expect(result.layout.current().value.spaces[0]?.tabs.map(({ id }) => id)).toEqual(["tb-b"]);
  });

  test("end 需要接管权限：无权限回 403，布局和终端都不动", async () => {
    const labels: ReleaseFakes["labels"] = [];
    const kills: string[] = [];
    const result = await close(
      { kind: "close-tab", spaceId: "sp-a", tabId: "tb-a", disposition: "end" },
      { labels, kills, active: () => true, mayControl: () => false },
    );
    expect(result.status).toBe(403);
    expect(result.body).toEqual({ error: "control_denied" });
    expect(kills).toEqual([]);
    expect(result.layout.current().version).toBe(1);
  });
});
