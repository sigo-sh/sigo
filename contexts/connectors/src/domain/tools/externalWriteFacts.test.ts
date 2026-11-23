import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  createToolRegistry,
  type ConnectorManifest,
  type ToolContract,
  type ToolFacts,
} from "@sigla/agent-tooling";
import { fakeCorePack, fakeTool } from "@sigla/agent-tooling/testing";

import { EXTERNAL_WRITE_FACTS_EXTENSION, externalWriteFactsOf } from "./externalWriteFacts";

// connectors 提供的对外写事实扩展（ADR-0327 §3）：原注册表里按能力名写死的断言，报错文案逐字不变。原住 bot 的 `botToolFacts.test.ts`。

const OPTIONS = { extensions: [EXTERNAL_WRITE_FACTS_EXTENSION] } as const;
const tool = (name: string, facts: Partial<ToolFacts>): ToolContract => fakeTool(name, facts);
const registry = (...registrations: Parameters<typeof createToolRegistry>[0]) =>
  createToolRegistry(registrations, OPTIONS);

const NOTION_FACTS = { layer: "connector", connector: "notion", exposure: "deferred" } as const;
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

const externalWrite = (name: string, ext: Record<string, unknown> = {}) =>
  tool(name, {
    ...NOTION_FACTS,
    effect: { approval: "external_write" },
    ext: { externalWriteClass: "own", taintedAuto: "additive", ...ext },
  });

describe("对外写（ADR-0290 §2 §5 §6 / ADR-0292 §6）", () => {
  it("对外写必须带 externalWriteClass，其余影响不得带", () => {
    expect(() => registry(service([externalWrite("notion__create_page")]))).not.toThrow();
    expect(() =>
      registry(
        service([
          tool("notion__create_page", { ...NOTION_FACTS, effect: { approval: "external_write" } }),
        ]),
      ),
    ).toThrow(/"notion__create_page" is external_write without an externalWriteClass/);
    expect(() =>
      registry(
        service([
          tool("notion__get_page", { ...NOTION_FACTS, ext: { externalWriteClass: "send" } }),
        ]),
      ),
    ).toThrow(/"notion__get_page" declares externalWriteClass but is read/);
  });

  it("自有写必带 taintedAuto；发出与其余影响不得带；自加的只能 never", () => {
    expect(() =>
      registry(
        service([
          tool("notion__create_page", {
            ...NOTION_FACTS,
            effect: { approval: "external_write" },
            ext: { externalWriteClass: "own" },
          }),
        ]),
      ),
    ).toThrow(/"notion__create_page" is an own external write without taintedAuto/);
    expect(() =>
      registry(service([externalWrite("notion__share_page", { externalWriteClass: "send" })])),
    ).toThrow(/"notion__share_page" declares taintedAuto but is not an own external write/);
    expect(() =>
      registry(service([externalWrite("notion__create_page")], { source: "owner" })),
    ).toThrow(/"notion__create_page" is additive but connector "notion" is owner-added/);
    expect(() =>
      registry(
        service([externalWrite("notion__create_page", { taintedAuto: "never" })], {
          source: "owner",
        }),
      ),
    ).not.toThrow();
  });

  it("可编辑字段须是入参顶层键、只给对外写；审批时长为正", () => {
    expect(() =>
      registry(service([externalWrite("notion__create_page", { editableFields: ["nope"] })])),
    ).toThrow(/"notion__create_page" editable field "nope" is not an input field/);
    expect(() =>
      registry(
        service([tool("notion__get_page", { ...NOTION_FACTS, ext: { approvalTtlMs: 1000 } })]),
      ),
    ).toThrow(
      /"notion__get_page" declares editableFields \/ approvalTtlMs but is not external_write/,
    );
    expect(() =>
      registry(service([externalWrite("notion__create_page", { approvalTtlMs: 0 })])),
    ).toThrow(/"notion__create_page" approvalTtlMs must be positive/);
  });

  it("附件契约（ADR-0300 §5）：官方 connector 的写 tool 带文件只能经 artifactIds", () => {
    const withInput = (input: z.ZodType) => ({ ...externalWrite("notion__create_page"), input });
    expect(() =>
      registry(
        service([
          withInput(z.strictObject({ title: z.string(), artifactIds: z.array(z.string()) })),
        ]),
      ),
    ).not.toThrow();
    for (const field of ["filePath", "attachments", "images"]) {
      expect(() => registry(service([withInput(z.strictObject({ [field]: z.string() }))]))).toThrow(
        new RegExp(`takes files via ${field}; attachments must be "artifactIds"`),
      );
    }
  });

  it("访问器：对外写读 ext，其余影响回 null", () => {
    const write = externalWrite("notion__create_page", { editableFields: ["title"] });
    expect(externalWriteFactsOf(write.facts)).toEqual({
      externalWriteClass: "own",
      taintedAuto: "additive",
      editableFields: ["title"],
    });
    expect(externalWriteFactsOf(tool("lookup", {}).facts)).toBeNull();
  });
});
