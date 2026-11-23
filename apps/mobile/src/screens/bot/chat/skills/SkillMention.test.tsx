// `/` 点名 skill（SIGLA-2496）：候选（本 bot 可见、启用的，置灰项说明与跳连接页）、chip（≤ 3、可移除）、线程回放里点名 chip（钉住版本、已删占位）。
import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import {
  createTestBotOwnerSession,
  createTestBotRuntime,
  testBotResponse,
} from "@sigla/bot/testing";
import { connectorsRuntimeSlot } from "@sigla/connectors";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { skillsRuntimeSlot } from "@sigla/skills";

import { wireSkillDetail, wireSkillLibrary, wireSkillVersion } from "../skillWireFixtures";
import { SkillRefChips } from "./SkillMention";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  skills: undefined as unknown,
  connections: undefined as unknown,
  glass: false,
}));

vi.mock("react-native", () => ({
  Text: "Text",
  View: "View",
  Pressable: "Pressable",
  Platform: { OS: "ios", Version: 26 },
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
  useThemeColors: () => ({ text3: "#888" }),
}));
vi.mock("../../../../ui", () => ({
  Button: "Button",
  Icon: "Icon",
  GlassBackdrop: "GlassBackdrop",
  RAD: { lg: 10 },
  supportsLiquidGlass: () => mocks.glass,
  Sheet: "Sheet",
  SheetHeader: "SheetHeader",
  SheetScrollView: "SheetScrollView",
  useSheet: () => ({ present: vi.fn() }),
  sheetBodyListMaxHeight: (height: number) => height * 0.7,
}));
vi.mock("../../../../platform/theme/useThemeElevation", () => ({
  useThemeElevation: () => ({ control: "c", overlay: "overlay-shadow", modal: "none" }),
}));

// 真 `useBotSkills` / `useConnections` / `useBotSkillVersion` 跑在假 apps/bot 上（ADR-0323 §5）：库列表与连接由 `mocks` 摆线上 JSON；
// 钉住版本：skillId 为 `gone` 的取不到（404 = 已删），其它取得到。
const fake = createTestBotRuntime({
  routes: {
    "GET /skills": () => wireSkillLibrary({ skills: mocks.skills }),
    "GET /connections": () => ({ connections: mocks.connections }),
    "GET /skills/:skillId/versions/:version": (request) =>
      request.params["skillId"] === "gone"
        ? testBotResponse(404, { error: "SKILL_NOT_FOUND" })
        : {
            version: wireSkillVersion({
              name: "morning-brief",
              title: "Morning brief",
              version: 2,
            }),
          },
  },
});
let restoreFetch: () => void = () => undefined;

const SESSION = createTestBotOwnerSession() as never;
const DEMAND = { data: true, display: true } as never;

/** 套上 Query / runtime，挂载并等请求落定。 */
async function mount(node: ReactNode): Promise<Root> {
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
            bindRuntime(connectorsRuntimeSlot, fake.runtime),
            bindRuntime(skillsRuntimeSlot, fake.runtime),
          ]}
        >
          {node}
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return renderer;
}

function skill(name: string, extra: Record<string, unknown> = {}) {
  return wireSkillDetail({
    skillId: `id-${name}`,
    name,
    description: "d",
    currentVersion: 2,
    ...extra,
  });
}

function flatten(node: TestInstance | string): string {
  return typeof node === "string" ? node : node.children.map(flatten).join("");
}

beforeEach(() => {
  mocks.glass = false;
  mocks.skills = [skill("morning-brief"), skill("risk-check", { enabled: false })];
  mocks.connections = [];
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

describe("SkillRefChips", () => {
  it("线程回放：按钉住版本显示名字与 vN；skill 已删显示占位且不可点开", async () => {
    const renderer = await mount(
      <SkillRefChips session={SESSION} demand={DEMAND} refs={[{ skillId: "s1", version: 2 }]} />,
    );
    const chip = renderer.container.queryAll(
      (element) => element.props.testID === "bot-chat-skill-chip",
    )[0]!;
    expect(flatten(chip)).toContain("Morning brief");
    expect(flatten(chip)).toContain("v2");
    // 版本被删 / 裁剪：取不到 ⇒ 占位
    const gone = await mount(
      <SkillRefChips session={SESSION} demand={DEMAND} refs={[{ skillId: "gone", version: 2 }]} />,
    );
    const removed = gone.container.queryAll(
      (element) => element.props.testID === "bot-chat-skill-chip",
    )[0]!;
    expect(flatten(removed)).toContain("[skill removed]");
    expect(removed.props.disabled).toBe(true);
  });
});
