// bot 自写 skill 确认卡（SIGLA-2496，同 web SIGLA-2490）：新建 / 修改 / 将变不可信三形态、目录描述随批准、结算后的状态句。
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { skillsRuntimeSlot, type SkillWriteCard } from "@sigla/skills";

import type { UserSessionMetadata } from "../../../../platform/users/userSessionAccess";
import { wireSkillDetail, wireSkillVersion } from "../skillWireFixtures";
import { ApprovalSessionContext } from "./approvalSession";
import { BotSkillWriteCard } from "./BotSkillWriteCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({ current: undefined as unknown, base: undefined as unknown }));

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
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
    useLingui: () => ({
      _: translate,
      i18n: { _: translate, locale: "en-US", number: (value: number) => String(value) },
    }),
  };
});
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888", warning: "#fa0", foreground: "#000" }),
}));
vi.mock("../../../../ui", () => ({
  Button: "Button",
  FieldError: "FieldError",
  Icon: "Icon",
  Spinner: "Spinner",
  Tag: "Tag",
  TextareaField: "TextareaField",
}));
vi.mock("../../SkillDiffView", () => ({ SkillDiffView: "SkillDiffView" }));
vi.mock("./ApprovalSourceBlock", () => ({ ApprovalSourceBlock: "ApprovalSourceBlock" }));

// 真 `useBotSkill` / `useBotSkillVersion` 跑在假 apps/bot 上（ADR-0323 §5）：库里这份 skill 与 baseVersion 那一版由 `mocks` 决定；
// 没摆（undefined）的永不落定。
const fake = createTestBotRuntime({
  routes: {
    "GET /skills/:skillId": () =>
      mocks.current === undefined ? new Promise<never>(() => undefined) : { skill: mocks.current },
    "GET /skills/:skillId/versions/:version": () =>
      mocks.base === undefined ? new Promise<never>(() => undefined) : { version: mocks.base },
  },
});
let restoreFetch: () => void = () => undefined;
const SESSION = createTestBotOwnerSession() as unknown as UserSessionMetadata;

const CARD: SkillWriteCard = {
  approvalId: "a1",
  toolCallId: "call-1",
  target: { op: "create" },
  draft: {
    name: "morning-brief",
    title: "Morning brief",
    description: "",
    body: Array.from({ length: 25 }, (_, index) => `line ${String(index + 1)}`).join("\n"),
    references: [],
    requiredConnections: [],
  },
  changeNote: "Saved from this chat",
  origin: "bot_suggested",
  reasonCodes: [],
  taintSources: [],
  skillsInContext: [],
  deadline: null,
  status: { kind: "pending" },
};

function flatten(node: TestInstance | string): string {
  return typeof node === "string" ? node : node.children.map(flatten).join("");
}

async function render(card: SkillWriteCard, onAnswer = vi.fn()): Promise<Root> {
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
            <BotSkillWriteCard
              card={card}
              botName="Atlas"
              answering={null}
              error={null}
              onAnswer={onAnswer}
            />
          </ApprovalSessionContext.Provider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 让已发出的请求落定、界面跟上
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return renderer;
}

function byId(renderer: Root, testID: string): TestInstance {
  const found = renderer.container.queryAll((element) => element.props.testID === testID)[0];
  if (found === undefined) throw new Error(`no ${testID}`);
  return found;
}

beforeEach(() => {
  mocks.current = undefined;
  mocks.base = undefined;
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

describe("BotSkillWriteCard", () => {
  it("新建：全文默认折叠前 20 行，可展开；批准回 true，拒绝回 false", async () => {
    const onAnswer = vi.fn();
    const renderer = await render(CARD, onAnswer);
    const base = "bot-skill-write-card-call-1";
    expect(flatten(byId(renderer, `${base}-name`))).toBe("Morning brief");
    expect(flatten(byId(renderer, `${base}-body`))).not.toContain("line 25");
    act(() => (byId(renderer, `${base}-body-toggle`).props.onPress as () => void)());
    expect(flatten(byId(renderer, `${base}-body`))).toContain("line 25");
    act(() => (byId(renderer, `${base}-confirm`).props.onPress as () => void)());
    expect(onAnswer).toHaveBeenLastCalledWith(true, undefined);
    act(() => (byId(renderer, `${base}-decline`).props.onPress as () => void)());
    expect(onAnswer).toHaveBeenLastCalledWith(false);
  });

  it("修改：出相对 baseVersion 的字段 diff，标题行写 vN → vN+1", async () => {
    mocks.base = wireSkillVersion({ body: "old", version: 3 });
    const renderer = await render({
      ...CARD,
      target: { op: "update", skillId: "s1", baseVersion: 3 },
    });
    const base = "bot-skill-write-card-call-1";
    expect(byId(renderer, `${base}-diff`)).toBeDefined();
    const text = renderer.container
      .queryAll((element) => element.type === "Text")
      .map(flatten)
      .join(" | ");
    expect(text).toContain("morning-brief · v3 → v4");
  });

  it("将变不可信且没有目录描述：写明将被停用，目录描述随批准提交", async () => {
    mocks.current = wireSkillDetail();
    const onAnswer = vi.fn();
    const renderer = await render(
      {
        ...CARD,
        target: { op: "update", skillId: "s1", baseVersion: 3 },
        reasonCodes: ["tainted_context"],
        taintSources: [{ kind: "web", ref: "example.com" }],
      },
      onAnswer,
    );
    const base = "bot-skill-write-card-call-1";
    expect(byId(renderer, `${base}-untrusted-note`)).toBeDefined();
    expect(byId(renderer, `${base}-will-disable`)).toBeDefined();
    act(() =>
      (byId(renderer, `${base}-catalog-input`).props.onChangeText as (text: string) => void)(
        "Daily BTC funding summary",
      ),
    );
    act(() => (byId(renderer, `${base}-confirm`).props.onPress as () => void)());
    expect(onAnswer).toHaveBeenLastCalledWith(true, "Daily BTC funding summary");
  });

  it("结算后：不再有按钮，状态行写结论（含批准前 skill 被改过）", async () => {
    const renderer = await render({
      ...CARD,
      status: { kind: "failed", error: "skill_changed" } as never,
    });
    const base = "bot-skill-write-card-call-1";
    expect(flatten(byId(renderer, `${base}-status`))).toContain(
      "the skill changed before you approved",
    );
    expect(renderer.container.queryAll((e) => e.props.testID === `${base}-confirm`)).toEqual([]);
  });
});
