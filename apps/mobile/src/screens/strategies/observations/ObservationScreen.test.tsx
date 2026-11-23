// 观察点详情（SIG-213）：Used by 只有「策略最新版本落后」那行给 Update（部署所在的旧版本不给）；确认 sheet 以新版本号结算后屏顶出
// 成功提示；库里已没有这一条时给一句话。真 hook 跑在 fake strategy runtime 上，sheet 由替身直接结算。
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotRuntime } from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { strategyRuntimeSlot, type CustomObservationListItem } from "@sigla/strategy";
import { createTestStrategyOwnerSession, createTestStrategyRuntime } from "@sigla/strategy/testing";

import { ObservationScreen } from "./ObservationScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  id: "obs-volume",
  present: vi.fn(),
  push: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("@lingui/react", () => {
  const translate = (
    d: { message?: string; id?: string; values?: Record<string, unknown> } | string,
  ) =>
    typeof d === "string"
      ? d
      : (d.message ?? d.id ?? "").replace(/\{(\w+)\}/g, (_, key: string) =>
          String(d.values?.[key] ?? ""),
        );
  const Trans = ({
    message,
    id,
    values,
  }: {
    message?: string;
    id?: string;
    values?: Record<string, number>;
  }) =>
    (message ?? id ?? "").replace(
      /\{(\w+), plural, one \{([^}]*)\} other \{([^}]*)\}\}/g,
      (_match, key: string, one: string, other: string) =>
        (values?.[key] === 1 ? one : other).replace("#", String(values?.[key])),
    );
  return {
    Trans,
    useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" }, t: translate }),
  };
});
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: mocks.push, navigate: mocks.navigate }),
  useLocalSearchParams: () => ({ id: mocks.id }),
}));
vi.mock("../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ACTIVE_MARKET_DATA_DEMAND,
}));
vi.mock("../../bot/useBotOwnerSession", () => ({
  useBotOwnerSession: () => SESSION,
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888", foreground: "#fff", warning: "#fa0" }),
}));
vi.mock("./ObservationSheets", () => ({
  ObservationCodeSheet: "ObservationCodeSheet",
  UpdateObservationSheet: "UpdateObservationSheet",
}));
vi.mock("../../../ui", () => ({
  ActionMenu: "ActionMenu",
  BottomActionBar: "BottomActionBar",
  Button: "Button",
  Callout: "Callout",
  Card: "Card",
  Header: "Header",
  Icon: "Icon",
  LoadingPanel: "LoadingPanel",
  Row: "Row",
  Screen: "Screen",
  SectionTitle: "SectionTitle",
  StatePanel: "StatePanel",
  Tag: "Tag",
  useSheetWith: () => ({ present: mocks.present, controller: { cancel: vi.fn() }, subject: null }),
}));

const SESSION = createTestStrategyOwnerSession();

const usage = (
  versionNumber: number,
  revision: number,
  behind: boolean,
  latestVersion: boolean,
) => ({
  scriptId: "script-a",
  scriptName: "BTC trend rider",
  versionId: `v-${versionNumber}`,
  versionNumber,
  revision,
  behind,
  latestVersion,
  deployments: [],
});

const VOLUME: CustomObservationListItem = {
  id: "obs-volume",
  revision: 3,
  createdAt: Date.UTC(2026, 10, 1),
  updatedAt: Date.UTC(2026, 10, 18),
  provenance: { kind: "user" },
  name: "Volume surge",
  description: "True when volume is more than twice its average.",
  output: "boolean",
  inputs: [],
  reads: ["volume", "close"],
  usedBy: [usage(7, 2, true, true), usage(6, 1, true, false)],
};

async function flush() {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

let renderer: Root;
async function render(items: readonly CustomObservationListItem[]) {
  const runtime = createTestStrategyRuntime({
    api: { listObservations: () => Promise.resolve(items) },
  });
  renderer = createRoot({
    textComponentTypes: ["Text", "Tag", "Button", "Callout", "StatePanel", "SectionTitle"],
  });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(strategyRuntimeSlot, runtime),
            bindRuntime(
              botRuntimeSlot,
              createTestBotRuntime({ routes: { "GET /bots": () => ({ bots: [] }) } }).runtime,
            ),
          ]}
        >
          <ObservationScreen />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  await flush();
}

const byTestId = (testID: string) =>
  renderer.container.queryAll((element) => element.props.testID === testID);
const flatten = (node: TestInstance | string): string =>
  typeof node === "string" ? node : node.children.map(flatten).join("");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.id = "obs-volume";
});

describe("ObservationScreen", () => {
  it("说明与 Gives / Reads 装得起来，只有落后的最新版本给 Update", async () => {
    await render([VOLUME]);
    const text = flatten(renderer.container);
    expect(text).toContain("Volume surge");
    const rows = renderer.container.queryAll((element) => element.type === "Row");
    expect(rows.map((row) => [row.props.label, row.props.value])).toEqual([
      ["Gives", "True or false"],
      ["Reads", "Volume, Price"],
    ]);
    expect(text).toContain("v7 uses v2");
    expect(text).toContain("Deployment on v6 uses v1");
    expect(byTestId("observation-update")).toHaveLength(1);
  });

  it("确认 sheet 以新版本号结算后给成功提示", async () => {
    mocks.present.mockResolvedValue({ status: "confirmed", value: 8 });
    await render([VOLUME]);
    expect(byTestId("observation-saved")).toHaveLength(0);
    await act(async () => byTestId("observation-update")[0]!.props.onPress());
    await flush();
    expect(mocks.present).toHaveBeenCalledWith({ observation: VOLUME, use: VOLUME.usedBy[0] });
    expect(flatten(byTestId("observation-saved")[0]!)).toContain("Saved BTC trend rider as v8");
  });

  it("库里已没有这一条：给一句话", async () => {
    mocks.id = "obs-gone";
    await render([VOLUME]);
    expect(byTestId("observation-missing")).toHaveLength(1);
  });
});
