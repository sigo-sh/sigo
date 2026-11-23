// Routine 提议卡（SIGLA-1681，稿 `mobile-bot-chat`）：眉标 + 闹钟 + 名字 + 「频率 · 首次检查 / 运行时间」+ 任务说明，
// 「Not now」/「Set up」两键。频率与首次时间都从提议的触发器推出，不写死。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type Trigger } from "@sigla/routines";

import { type ApprovalReceiptCard, type ProposalCard } from "../proposalCards";
import { BotApprovalReceipt, BotProposalCard } from "./BotProposalCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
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
    Trans: (props: {
      message?: string;
      id?: string;
      values?: Record<string, string>;
      children?: ReactNode;
    }) => createElement("Trans", null, translate(props) || props.children),
  };
});
// 认证会话端口只在升连接授予卡有会话时用（本文件不给会话）：不拉 expo 原生模块
vi.mock("../../../../platform/bot/connectAuthSession", () => ({ MOBILE_CONNECT_AUTH_PORT: {} }));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "#fff", text3: "#888", long: "#0f0", warning: "#fa0" }),
}));
vi.mock("../../../../ui", () => ({
  Icon: "Ionicons",
  Button: "Button",
  FieldError: "FieldError",
  Spinner: "Spinner",
}));

const DEVICE_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

function routineCard(trigger: Trigger): ProposalCard {
  return {
    toolCallId: "call-1",
    approvalId: "a-1",
    tool: "propose_routine",
    status: "pending",
    readThirdPartyText: false,
    taintSources: [],
    skillsInContext: [],
    inferred: false,
    routine: {
      name: "HYPE margin watch",
      task: "Check my HYPE position and warn me when margin ratio passes 60%.",
      trigger,
      modelSlot: "check",
      desktopNodeId: null,
      desktopNodeName: null,
      desktopNodeTrusted: false,
    },
  };
}

async function render(
  card: ProposalCard,
  onAnswer = vi.fn(),
  untrustedDomains: readonly string[] | null = null,
): Promise<Root> {
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <BotProposalCard
        card={card}
        botName="Morning Brief"
        ownerId="user-a"
        untrustedDomains={untrustedDomains}
        answering={null}
        error={null}
        onAnswer={onAnswer}
      />,
    ),
  );
  return renderer;
}

function texts(renderer: Root): string[] {
  return renderer.container
    .queryAll((element) => element.type === "Text")
    .map((element) => flatten(element));
}

function byTestID(renderer: Root, testID: string): TestInstance[] {
  return renderer.container.queryAll((element) => element.props.testID === testID);
}

function flatten(element: TestInstance | string): string {
  if (typeof element === "string") return element;
  return element.children.map(flatten).join("");
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // 设备本地 2026-10-26 08:00
  vi.setSystemTime(new Date(2026, 9, 26, 8, 0));
});
afterEach(() => vi.useRealTimers());

describe("BotProposalCard · Routine 提议", () => {
  it("条件触发器：眉标 + 名字 + 「每 N 分钟 · 首次检查 HH:mm」+ 任务", async () => {
    const renderer = await render(
      routineCard({
        type: "condition",
        v: 1,
        intervalMin: 15,
        conditions: [{ kind: "margin_ratio", v: 1, threshold: "0.6" }],
      }),
    );
    const lines = texts(renderer);
    expect(lines).toContain("Set up this routine?");
    expect(lines).toContain("HYPE margin watch");
    expect(
      lines.some((line) => /^Every 15 minutes · first check 08:(0\d|1[0-5])$/.test(line)),
    ).toBe(true);
    expect(lines).toContain("Check my HYPE position and warn me when margin ratio passes 60%.");
    await act(async () => renderer.unmount());
  });

  it("定时触发器：频率取时间表，首次运行取下一个触发时刻（今天只印时分）", async () => {
    const renderer = await render(
      routineCard({ type: "schedule", v: 1, cadence: "daily", time: "10:15", tz: DEVICE_TZ }),
    );
    expect(texts(renderer)).toContain(`Every day 10:15 · ${DEVICE_TZ} · first run 10:15`);
    await act(async () => renderer.unmount());
  });

  it("绑定的电脑：出「Can use your computer · <名字>」+ 信任说明（SIGLA-2265）", async () => {
    const card = routineCard({
      type: "schedule",
      v: 1,
      cadence: "daily",
      time: "10:15",
      tz: DEVICE_TZ,
    }) as Extract<ProposalCard, { tool: "propose_routine" }>;
    const renderer = await render({
      ...card,
      routine: {
        ...card.routine,
        desktopNodeId: "n1",
        desktopNodeName: "MacBook Air",
        desktopNodeTrusted: false,
      },
    });
    const lines = texts(renderer);
    expect(lines).toContain("Can use your computer · MacBook Air");
    expect(
      lines.some((line) =>
        line.includes(
          "MacBook Air isn’t trusted, so each step waits for your approval on your phone.",
        ),
      ),
    ).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("「Not now」拒绝、「Set up」确认", async () => {
    const onAnswer = vi.fn();
    const renderer = await render(
      routineCard({ type: "schedule", v: 1, cadence: "daily", time: "10:15", tz: DEVICE_TZ }),
      onAnswer,
    );
    const [decline] = byTestID(renderer, "bot-proposal-call-1-decline");
    const [confirm] = byTestID(renderer, "bot-proposal-call-1-confirm");
    if (decline === undefined || confirm === undefined) throw new Error("buttons missing");
    expect(flatten(decline)).toBe("Not now");
    expect(flatten(confirm)).toBe("Set up");
    (decline.props as { onPress: () => void }).onPress();
    (confirm.props as { onPress: () => void }).onPress();
    expect(onAnswer.mock.calls).toEqual([[false], [true]]);
    await act(async () => renderer.unmount());
  });
});

describe("BotProposalCard · 结算态 / 回执（SIGLA-1831）", () => {
  it("上下文读过第三方文本（tainted_context，SIGLA-1834）→ 卡上标「读过第三方文本」", async () => {
    const renderer = await render({
      ...routineCard({ type: "schedule", v: 1, cadence: "daily", time: "10:15", tz: DEVICE_TZ }),
      readThirdPartyText: true,
      taintSources: [],
      skillsInContext: [],
    });
    expect(texts(renderer)).toContain("Read third-party text");
    await act(async () => renderer.unmount());
  });

  it("过期：不出按钮、状态行写明过期未改动", async () => {
    const card = {
      ...routineCard({ type: "schedule", v: 1, cadence: "daily", time: "10:15", tz: DEVICE_TZ }),
      status: "expired",
    } as const;
    const renderer = await render(card);
    expect(byTestID(renderer, "bot-proposal-call-1-confirm")).toEqual([]);
    expect(texts(renderer)).toContain("Expired. Nothing was changed.");
    await act(async () => renderer.unmount());
  });

  it("回执行：「Routine · 名字」+ 结论（被拒按原因码）；画像回执带正文", async () => {
    const renderer = createRoot();
    const routine: ApprovalReceiptCard = {
      approvalId: "a-1",
      tool: "propose_routine",
      status: "rejected",
      rejection: "unknown_coin",
      routine: {
        name: "BTC 60k",
        task: "t",
        trigger: { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: DEVICE_TZ },
        modelSlot: "chat",
        desktopNodeId: null,
        desktopNodeName: null,
        desktopNodeTrusted: false,
      },
      webhookAddressRoutineId: null,
    };
    const profile: ApprovalReceiptCard = {
      approvalId: "a-2",
      tool: "save_profile_entry",
      status: "saved",
      body: "Likes BTC",
      before: null,
    };
    await act(async () =>
      renderer.render(
        <>
          <BotApprovalReceipt card={routine} onOpenRoutine={() => undefined} />
          <BotApprovalReceipt card={profile} onOpenRoutine={() => undefined} />
        </>,
      ),
    );
    const lines = texts(renderer);
    expect(lines).toContain("Routine · BTC 60k");
    expect(
      lines.some((line) => line !== "" && line !== "Routine · BTC 60k" && /coin/i.test(line)),
    ).toBe(true);
    expect(lines).toContain("Profile update · Likes BTC");
    expect(lines).toContain("Saved to your profile");
    expect(byTestID(renderer, "bot-approval-receipt-a-2-status")).toHaveLength(1);
    expect(byTestID(renderer, "bot-approval-receipt-a-1-generate-address")).toEqual([]);
    await act(async () => renderer.unmount());
  });

  it("建成 webhook Routine 的回执带「Generate address」，点了打开那条 Routine（ADR-0305 §10）", async () => {
    const renderer = createRoot();
    const opened: string[] = [];
    const card: ApprovalReceiptCard = {
      approvalId: "a-3",
      tool: "propose_routine",
      status: "saved",
      routine: {
        name: "TV alert",
        task: "t",
        trigger: { type: "webhook", v: 1 },
        modelSlot: "chat",
        desktopNodeId: null,
        desktopNodeName: null,
        desktopNodeTrusted: false,
      },
      webhookAddressRoutineId: "rt-9",
    };
    await act(async () =>
      renderer.render(<BotApprovalReceipt card={card} onOpenRoutine={(id) => opened.push(id)} />),
    );
    const [button] = byTestID(renderer, "bot-approval-receipt-a-3-generate-address");
    expect(button).toBeDefined();
    await act(async () => (button?.props as { onPress: () => void }).onPress());
    expect(opened).toEqual(["rt-9"]);
    await act(async () => renderer.unmount());
  });
});

describe("画像确认卡（SIGLA-2024，稿 `mobile-bot-chat` memory=mixed / edge）", () => {
  function profileCard(overrides: Partial<Extract<ProposalCard, { tool: "save_profile_entry" }>>) {
    return {
      toolCallId: "call-p",
      approvalId: "a-p",
      tool: "save_profile_entry",
      status: "pending",
      readThirdPartyText: false,
      taintSources: [],
      skillsInContext: [],
      inferred: false,
      body: "Keep ETH out of trade ideas",
      before: null,
      ...overrides,
    } as const satisfies ProposalCard;
  }

  it("读过网页：眉标 + 原因（读过第三方文本 · 来源域名）+ 正文 + 「还没保存」说明", async () => {
    const renderer = await render(profileCard({}), vi.fn(), ["blockworks.co"]);
    const lines = texts(renderer);
    expect(lines.slice(0, 5)).toEqual([
      "Save to your profile?",
      "Read third-party text",
      "blockworks.co",
      "Keep ETH out of trade ideas",
      "Not saved yet. This reply read a web page, so it needs your OK.",
    ]);
    expect(lines).not.toContain("Shared with all your bots");
  });

  it("推断：<bot> 的推断 + 你没直接说 + 推断说明", async () => {
    const renderer = await render(
      profileCard({ inferred: true, body: "Tends to close winning trades early" }),
    );
    expect(texts(renderer).slice(0, 5)).toEqual([
      "Save to your profile?",
      "Morning Brief’s guess",
      "You didn’t say this directly",
      "Tends to close winning trades early",
      "Not saved yet. Bots ask before saving what they infer.",
    ]);
  });

  it("替换：旧正文划线在上；答过之后不再出「还没保存」", async () => {
    const renderer = await render(
      profileCard({
        before: "Never above 5× leverage",
        body: "Never above 3× leverage",
        status: "saved",
        inferred: true,
      }),
    );
    const lines = texts(renderer);
    expect(lines).toContain("Never above 5× leverage");
    expect(lines).not.toContain("Not saved yet. Bots ask before saving what they infer.");
    expect(byTestID(renderer, "bot-proposal-call-p-before")).toHaveLength(1);
  });
});

describe("升连接授予卡（SIGLA-2396，ADR-0295 §9）", () => {
  const GRANT_CARD: ProposalCard = {
    toolCallId: "call-g",
    approvalId: "g-1",
    tool: "propose_connection_grant",
    status: "pending",
    readThirdPartyText: false,
    taintSources: [],
    skillsInContext: [],
    inferred: false,
    grant: {
      connectionId: "c-1",
      connectorId: "google_calendar",
      title: "Google Calendar",
      alias: "work",
      externalAccount: "alice@corp.com",
      upgrade: true,
      autoOwn: false,
      reason: "To add the standup to your calendar",
    },
  };

  it("「Let <bot> write to <connector> · <alias>?」+ 外部账号 + 理由 + 逐次确认说明；没有会话时两键照常答卡", async () => {
    const onAnswer = vi.fn();
    const renderer = await render(GRANT_CARD, onAnswer);
    expect(flatten(byTestID(renderer, "bot-proposal-call-g-grant-title")[0]!)).toBe(
      "Let Morning Brief write to Google Calendar · work?",
    );
    expect(texts(renderer)).toEqual(
      expect.arrayContaining([
        "Allow writing?",
        "alice@corp.com",
        "To add the standup to your calendar",
        "Each change still needs your OK on a card.",
      ]),
    );
    const confirm = byTestID(renderer, "bot-proposal-call-g-confirm")[0]!;
    expect(flatten(confirm)).toBe("Allow writing");
    act(() => (confirm.props as { onPress: () => void }).onPress());
    expect(onAnswer).toHaveBeenCalledWith(true);
  });
});
