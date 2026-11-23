// SIGLA-2479 M3 / H2：库页 Select 的批量操作条——split 栏每格是竖向槽，按钮须 `full`（不是 `flex-1`，后者竖向 flex-basis 0 把按钮压成 0 高，
// 实测整条不在屏上也不在 a11y 树）；筛选走 `skillMatchesLibraryFilter`（与 web 同一份，官方组同样受筛选）。真实布局待编排者模拟器复测。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { skillsRuntimeSlot, type OfficialSkillEntry, type SkillSummary } from "@sigla/skills";

import { SkillsScreen } from "./SkillsScreen";

/** `GET /skills` 的库快照外壳：列表之外的目录 / 用量 / 开关按线上形状补齐。 */
const wireSkillLibrary = (overrides: Record<string, unknown>) => ({
  skills: [],
  official: [],
  officialCatalog: [],
  usage: { count: 0, countLimit: 50, contentChars: 0, contentCharsLimit: 200_000 },
  botWritesEnabled: true,
  ...overrides,
});

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NOW = Date.parse("2026-11-17T00:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

const skill = (name: string, overrides: Partial<SkillSummary> = {}): SkillSummary =>
  ({
    skillId: `id-${name}`,
    name,
    title: null,
    description: "",
    enabled: true,
    locked: false,
    invocation: "model_and_owner",
    scope: { mode: "all_bots" },
    requiredConnections: [],
    trust: "trusted",
    origin: "owner_edit",
    catalogDescription: null,
    currentVersion: 1,
    lastLoadedAt: new Date(NOW - DAY).toISOString(),
    createdAt: new Date(NOW - 90 * DAY).toISOString(),
    updatedAt: new Date(NOW - DAY).toISOString(),
    ...overrides,
  }) as SkillSummary;

const SKILLS = [
  skill("fresh"),
  skill("old", { lastLoadedAt: new Date(NOW - 40 * DAY).toISOString() }),
];
const OFFICIAL = [
  {
    skillId: "official-risk-check",
    key: "risk-check",
    enabled: true,
    retired: false,
    invocation: "model_and_owner",
    scope: { mode: "all_bots" },
    latestVersion: 1,
    lastLoadedAt: null,
    createdAt: new Date(NOW - 2 * DAY).toISOString(),
    updatedAt: new Date(NOW - 2 * DAY).toISOString(),
  } as OfficialSkillEntry,
];

vi.mock("react-native", () => ({ ScrollView: "ScrollView", Text: "Text", View: "View" }));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({}),
  useRouter: () => ({ push: vi.fn(), setParams: vi.fn() }),
}));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }) };
});
vi.mock("../../../../platform/feedback/feedback", () => ({ notify: vi.fn() }));
vi.mock("../../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../useBotOwnerSession", () => ({
  useBotOwnerSession: () => createTestBotOwnerSession(),
}));
vi.mock("./SkillsLibraryFooter", () => ({ SkillsLibraryFooter: () => null }));
vi.mock("./SkillsLibraryGroups", () => ({
  OwnedSkillsGroup: ({ skills }: { skills: readonly SkillSummary[] }) =>
    createElement("Owned", { names: skills.map((item) => item.name) }),
  OfficialSkillsGroup: ({ entries }: { entries: readonly OfficialSkillEntry[] }) =>
    createElement("Official", { keys: entries.map((item) => item.key) }),
}));
vi.mock("../../../../ui", () => {
  const passthrough = (type: string) => {
    function Passthrough({
      children,
      ...props
    }: { children?: ReactNode } & Record<string, unknown>) {
      return createElement(
        type,
        props,
        // react-doctor-disable-next-line react-doctor/no-polymorphic-children -- 测试替身：把 RN 壳件的裸字符串子节点包进 Text，复刻真组件行为
        typeof children === "string" ? createElement("Text", null, children) : children,
      );
    }
    return Passthrough;
  };
  return {
    Screen: passthrough("Screen"),
    Header: passthrough("Header"),
    BottomActionBar: passthrough("BottomActionBar"),
    Button: passthrough("Button"),
    Chip: passthrough("Chip"),
    LoadingPanel: passthrough("LoadingPanel"),
    SettingsGroup: passthrough("SettingsGroup"),
    SettingsRow: passthrough("SettingsRow"),
    StatePanel: passthrough("StatePanel"),
  };
});

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：`GET /skills` 返回 Skill 库线上 JSON，`GET /bots` 返回空列表。
const fake = createTestBotRuntime({
  routes: {
    "GET /skills": () => wireSkillLibrary({ skills: SKILLS, official: OFFICIAL }),
    "GET /bots": { bots: [] },
  },
});
let restoreFetch: () => void = () => undefined;
beforeEach(() => {
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

async function render(): Promise<TestInstance> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => {
    await Promise.resolve(
      renderer.render(
        <QueryClientProvider client={client}>
          <RuntimeRegistryProvider
            create={() => [
              bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
              bindRuntime(botRuntimeSlot, fake.runtime),
              bindRuntime(skillsRuntimeSlot, fake.runtime),
            ]}
          >
            {createElement(SkillsScreen)}
          </RuntimeRegistryProvider>
        </QueryClientProvider>,
      ),
    );
  });
  // 等库列表落定（屏在加载中只出占位）
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(
      client
        .getQueryCache()
        .getAll()
        .some((query) => query.state.status === "success"),
    ).toBe(true);
  });
  return renderer.container;
}

const one = (root: TestInstance, predicate: (node: TestInstance) => boolean) => {
  const found = root.queryAll(predicate)[0];
  if (found === undefined) throw new Error("node not found");
  return found;
};

describe("SkillsScreen（SIGLA-2479）", () => {
  it("M3：Select 后批量操作条出现，两颗按钮 `full` 撑满各自槽，不用会压成 0 高的 flex-1", async () => {
    const root = await render();
    expect(root.queryAll((node) => node.type === "BottomActionBar")).toHaveLength(0);
    const header = one(root, (node) => node.type === "Header");
    await act(async () => (header.props.onRightLabelPress as () => void)());
    for (const testID of ["bot-skills-batch-off", "bot-skills-batch-on"]) {
      const button = one(root, (node) => node.props.testID === testID);
      expect(button.props.full).toBe(true);
      expect(String(button.props.className ?? "")).not.toContain("flex-1");
    }
  });

  it("H2：「30 天未用」按共享口径同时筛所有者 skill 与官方条目", async () => {
    const root = await render();
    const stale = one(root, (node) => node.props.testID === "bot-skills-filter-stale");
    await act(async () => (stale.props.onPress as () => void)());
    expect(one(root, (node) => node.type === "Owned").props.names).toEqual(["old"]);
    expect(root.queryAll((node) => node.type === "Official")).toHaveLength(0);
  });
});
