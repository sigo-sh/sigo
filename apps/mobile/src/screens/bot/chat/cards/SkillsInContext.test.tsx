// 在场 skill 行（SIGLA-2496，ADR-0307 §6.3）：确认卡「Skills in this run」列版本名、vN 与不可信标记；不可信项并入污染来源且显示 skill 名字；没有在场 skill 不出这一行。
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type SkillInContext } from "@sigla/agent-tooling";
import { botRuntimeSlot } from "@sigla/bot";
import {
  createTestBotOwnerSession,
  createTestBotRuntime,
  testBotResponse,
} from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { skillsRuntimeSlot } from "@sigla/skills";

import type { UserSessionMetadata } from "../../../../platform/users/userSessionAccess";
import { ApprovalSessionContext } from "./approvalSession";
import { ApprovalSourceBlock } from "./ApprovalSourceBlock";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Text: "Text",
  View: "View",
  Pressable: "Pressable",
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));
vi.mock("@lingui/react", () => {
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, string> } | string,
  ) =>
    typeof message === "string"
      ? message
      : (message.message ?? message.id ?? "").replace(
          /\{(\w+)\}/g,
          (_match, key: string) => message.values?.[key] ?? `{${key}}`,
        );
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }) };
});
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888", warning: "#fa0" }),
}));
vi.mock("../../../../ui", () => ({
  Icon: "Icon",
  Sheet: "Sheet",
  SheetHeader: "SheetHeader",
  SheetScrollView: "SheetScrollView",
  useSheet: () => ({ present: vi.fn() }),
  sheetBodyListMaxHeight: (height: number) => height * 0.7,
}));

// 真 `useBotSkillVersionLookups` 跑在假 apps/bot 上（ADR-0323 §5）：s1@2 取得到，s2@1 已被删（404）。
const fake = createTestBotRuntime({
  routes: {
    "GET /skills/:skillId/versions/:version": (request) =>
      request.params["skillId"] === "s1"
        ? {
            version: {
              name: "morning-brief",
              title: "Morning brief",
              version: 2,
              description: "d",
              body: "b",
              references: [],
            },
          }
        : testBotResponse(404, { error: "SKILL_NOT_FOUND" }),
  },
});
let restoreFetch: () => void = () => undefined;
const SESSION = createTestBotOwnerSession() as unknown as UserSessionMetadata;

beforeEach(() => {
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

function flatten(node: TestInstance | string): string {
  return typeof node === "string" ? node : node.children.map(flatten).join("");
}

async function render(skills: SkillInContext[]): Promise<Root> {
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(botRuntimeSlot, fake.runtime),
            bindRuntime(skillsRuntimeSlot, fake.runtime),
          ]}
        >
          <ApprovalSessionContext.Provider
            value={{ session: SESSION, demand: ACTIVE_MARKET_DATA_DEMAND }}
          >
            <ApprovalSourceBlock
              executionTargets={[]}
              readThirdPartyText={false}
              taintSources={[]}
              skillsInContext={skills}
              untrustedDomains={null}
              testID="card"
            />
          </ApprovalSessionContext.Provider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  if (skills.length > 0) {
    await act(async () => {
      await vi.waitFor(() => expect(fake.calls).toHaveLength(skills.length));
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  return renderer;
}

function textOf(renderer: Root, testID: string): string {
  const found = renderer.container.queryAll((element) => element.props.testID === testID)[0];
  if (found === undefined) throw new Error(`no ${testID}`);
  return flatten(found);
}

describe("在场 skill 行", () => {
  it("列名字与版本；不可信版本带 Unverified，并入污染来源且用 skill 名字", async () => {
    const renderer = await render([
      { skillId: "s1", version: 2, trust: "untrusted" },
      { skillId: "s2", version: 1, trust: "trusted" },
    ] as SkillInContext[]);
    const chip = textOf(renderer, "card-skill-s1-2");
    expect(chip).toContain("Morning brief");
    expect(chip).toContain("v2");
    expect(chip).toContain("Unverified");
    // 已删版本只显示占位且不挂 Unverified
    expect(textOf(renderer, "card-skill-s2-1")).toContain("[skill removed]");
    expect(textOf(renderer, "card-source-taint")).toContain("Morning brief v2");
  });

  it("没有在场 skill：整块不出", async () => {
    const renderer = await render([]);
    expect(renderer.container.queryAll((e) => e.props.testID === "card-source")).toEqual([]);
  });
});
