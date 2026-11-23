// 自写 skill 回执行（SIGLA-2496，同 web SIGLA-2489）：Saved / Updated 标题与字段摘要、Undo / View / Run it on a schedule、撤销后与已被改过的结果行。
import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotRuntime } from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { skillsRuntimeSlot, type SkillWriteNote } from "@sigla/skills";

import { BotSkillNotes, type SkillWriteUndo } from "./BotSkillNote";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  setParams: vi.fn(),
}));

vi.mock("react-native", () => ({ Text: "Text", View: "View", Pressable: "Pressable" }));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: mocks.push, setParams: mocks.setParams }),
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
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }),
    Trans: ({ message, id }: { message?: string; id: string }): ReactNode => message ?? id,
  };
});
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888" }),
}));
vi.mock("../../../../ui", () => ({ Icon: "Icon", Spinner: "Spinner" }));

const fake = createTestBotRuntime();

const noUndo: SkillWriteUndo = { approvalId: null, onUndo: () => undefined };

function note(
  overrides: Partial<Omit<SkillWriteNote, "change">> & { change?: Record<string, unknown> } = {},
): SkillWriteNote {
  const { change, ...rest } = overrides;
  return {
    approvalId: "a1",
    toolCallId: "call-a1",
    state: "live",
    change: {
      kind: "updated",
      skillId: "s1",
      name: "funding-review",
      version: 4,
      parentVersion: 3,
      changeNote: "Added a liquidation check",
      fields: [{ field: "body", path: null, added: 2, removed: 1 }],
      ...change,
    } as unknown as SkillWriteNote["change"],
    ...rest,
  };
}

async function render(notes: SkillWriteNote[], undo: SkillWriteUndo = noUndo): Promise<Root> {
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
          <BotSkillNotes notes={notes} undo={undo} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  return renderer;
}

function flatten(node: TestInstance | string): string {
  return typeof node === "string" ? node : node.children.map(flatten).join("");
}

function textOf(renderer: Root): string {
  return renderer.container
    .queryAll((element) => element.type === "Text")
    .filter((element) => element.parent?.type !== "Text")
    .map(flatten)
    .join(" | ");
}

function press(renderer: Root, testID: string): void {
  const target = renderer.container.queryAll((element) => element.props.testID === testID)[0];
  if (target === undefined) throw new Error(`no ${testID}`);
  act(() => (target.props.onPress as () => void)());
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("BotSkillNotes", () => {
  it("可撤销：标题带名字与版本、变更说明、字段 diff 摘要；Undo / View / 定期执行三个入口", async () => {
    const onUndo = vi.fn();
    const renderer = await render([note()], { approvalId: null, onUndo });
    const text = textOf(renderer);
    expect(text).toContain("Updated skill · funding-review v4");
    expect(text).toContain("— Added a liquidation check");
    expect(text).toContain("Instructions +2 −1");
    press(renderer, "bot-skill-note-a1-undo");
    expect(onUndo).toHaveBeenCalledWith("a1");
    press(renderer, "bot-skill-note-a1-view");
    expect(mocks.push).toHaveBeenCalledWith({ pathname: "/bot-skill", params: { skill: "s1" } });
  });

  it("Run it on a schedule：本线程只预填 task 文案 + 一次性序号", async () => {
    const renderer = await render([note()]);
    press(renderer, "bot-skill-note-a1-schedule");
    expect(mocks.setParams).toHaveBeenCalledWith({
      draft: "Run this on a schedule: funding-review",
      p: expect.any(String),
    });
  });

  it("已撤销：整行换成结果说明；新建被撤销 = 技能被删", async () => {
    const renderer = await render([
      note({ state: "undone" }),
      note({ approvalId: "a2", toolCallId: "c2", state: "undone", change: { kind: "created" } }),
    ]);
    const text = textOf(renderer);
    expect(text).toContain("Undone. “funding-review” is back to v3.");
    expect(text).toContain("Undone. Skill “funding-review” deleted.");
  });

  it("已被改过：不再给撤销，指向版本历史", async () => {
    const renderer = await render([note({ state: "changed" })]);
    expect(textOf(renderer)).toContain("Changed since");
    expect(renderer.container.queryAll((e) => e.props.testID === "bot-skill-note-a1-undo")).toEqual(
      [],
    );
    press(renderer, "bot-skill-note-a1-history");
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/bot-skill",
      params: { skill: "s1", tab: "history" },
    });
  });
});
