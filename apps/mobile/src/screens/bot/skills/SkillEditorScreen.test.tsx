// SIGLA-2479 M1 / M2：Skill 编辑器的保存键吸底（在滚动容器之外，键盘避让按滚动容器下沿算，长表单里不被键盘盖住）；有未保存改动时返回走
// 系统破坏性确认，确认放弃调 `repeat`（先解除拦截再重放返回）——直接 dispatch 原 action 会被再拦一次（「点 Discard 无效」）。
// 键盘真实遮挡只能上设备验（待编排者模拟器复测），这里锁住结构与接线。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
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

import { SkillEditorScreen } from "./SkillEditorScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  usePreventRemove: vi.fn(),
  setOptions: vi.fn(),
  dispatch: vi.fn(),
  confirmDestructive: vi.fn(),
  /** 编辑器字段替身截下真表单（真 `useSkillEditorForm`），测试经它改草稿。 */
  form: null as null | {
    setField: (field: "name" | "title" | "description" | "body", value: string) => void;
  },
}));

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({}),
  useRouter: () => ({ back: vi.fn() }),
}));
vi.mock("expo-router/react-navigation", () => ({
  usePreventRemove: mocks.usePreventRemove,
  useNavigation: () => ({ setOptions: mocks.setOptions, dispatch: mocks.dispatch }),
}));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }) };
});
vi.mock("../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../useBotOwnerSession", () => ({
  useBotOwnerSession: () => createTestBotOwnerSession(),
}));
vi.mock("./SkillStateSections", () => ({ StateScroll: "StateScroll" }));
vi.mock("./SkillEditorFields", () => ({
  SkillEditorFields: ({ form }: { form: NonNullable<typeof mocks.form> }) => {
    mocks.form = form;
    return createElement("Fields");
  },
}));
vi.mock("./SkillEditorSections", () => ({
  SkillChangeNoteField: () => createElement("ChangeNote"),
  SkillEditorOutcome: () => null,
  SkillReferencesGroup: () => createElement("References"),
  SkillRequiredConnectionsGroup: () => createElement("RequiredConnections"),
}));
vi.mock("../../../ui", () => ({
  Screen: ({ children }: { children: ReactNode }) => createElement("Screen", null, children),
  Header: (props: Record<string, unknown>) => createElement("Header", props),
  FormScrollView: ({ children }: { children: ReactNode }) =>
    createElement("FormScrollView", null, children),
  LoadingPanel: () => createElement("LoadingPanel"),
  StatePanel: () => createElement("StatePanel"),
  useConfirmDestructive: () => mocks.confirmDestructive,
}));

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：保存 = `POST /skills`，入参在 `fake.calls` 断言（回 500 即可，只看请求发没发）。
const fake = createTestBotRuntime({ routes: { "POST /skills": () => testBotResponse(500, {}) } });
let restoreFetch: () => void = () => undefined;

beforeEach(() => {
  mocks.usePreventRemove.mockReset();
  mocks.setOptions.mockReset();
  mocks.dispatch.mockReset();
  mocks.confirmDestructive.mockReset();
  mocks.form = null;
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

async function render(): Promise<TestInstance> {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => {
    await Promise.resolve(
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
            {createElement(SkillEditorScreen)}
          </RuntimeRegistryProvider>
        </QueryClientProvider>,
      ),
    );
  });
  return renderer.container;
}

/** 改一个字段让表单变脏（未保存改动）。 */
const edit = (field: "name" | "description" | "body", value: string) =>
  act(() => mocks.form!.setField(field, value));

describe("SkillEditorScreen（SIGLA-2479 M1 / M2）", () => {
  it("保存键在导航栏右侧（多行正文收不了键盘，吸底会被盖住）", async () => {
    const root = await render();
    const header = root.queryAll((node) => node.type === "Header")[0];
    if (header === undefined) throw new Error("header missing");
    expect(header.props.rightLabel).toBe("Create");
    edit("name", "brief");
    edit("description", "Morning brief");
    edit("body", "Prices first.");
    await act(async () => (header.props.onRightLabelPress as () => void)());
    await vi.waitFor(() => expect(fake.calls).toHaveLength(1));
    expect(fake.calls[0]).toMatchObject({
      method: "POST",
      path: "/skills",
      body: expect.objectContaining({ name: "brief" }),
    });
  });

  it("有未保存改动：返回被拦下 → 系统破坏性确认；确认放弃调 repeat，不直接 dispatch", async () => {
    await render();
    edit("name", "brief");
    expect(mocks.usePreventRemove).toHaveBeenLastCalledWith(true, expect.any(Function));
    expect(mocks.setOptions).toHaveBeenCalledWith({ gestureEnabled: false });
    const onPrevented = mocks.usePreventRemove.mock.lastCall?.[1] as (options: {
      data: { action: unknown };
      repeat: () => void;
    }) => void;
    const repeat = vi.fn();
    await act(async () => onPrevented({ data: { action: { type: "GO_BACK" } }, repeat }));
    expect(mocks.confirmDestructive).toHaveBeenCalledTimes(1);
    const request = mocks.confirmDestructive.mock.lastCall?.[0] as { onConfirm: () => void };
    request.onConfirm();
    expect(repeat).toHaveBeenCalledTimes(1);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it("没有改动不拦返回", async () => {
    await render();
    expect(mocks.usePreventRemove).toHaveBeenLastCalledWith(false, expect.any(Function));
  });
});
