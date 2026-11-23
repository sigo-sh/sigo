// 未登录 Bot tab（SIGLA-1953，ADR-0239 §9 懒登录）：可打字 / 点建议问题 / 看模板示例，不发 bot 请求；
// 点发送 / 启用模板才开登录门——点下即记意图，关掉登录门作废（草稿留着），去建钱包页继续则保留。
import { act, type ReactNode } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { usePendingBotIntent } from "@sigla/bot";
import { clearPendingBotIntent, setGuestDraft, takePendingBotIntent } from "@sigla/bot/shell";

import type { AccountGateOutcome } from "../../platform/trading-write-intent/accountGate";
import { BotGuestHome } from "./BotGuestHome";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  requestLogin: vi.fn<() => Promise<AccountGateOutcome>>(),
  presentExample: vi.fn<(key: string) => Promise<unknown>>(),
}));

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => {
  const translate = (message: { message?: string; id?: string } | string) =>
    typeof message === "string" ? message : (message.message ?? message.id ?? "");
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../../platform/trading-write-intent/accountGate", () => ({
  useAccountGate: () => ({ requestLogin: mocks.requestLogin, requestTradingAccess: vi.fn() }),
}));
vi.mock("./TemplateExampleSheet", () => ({ TemplateExampleSheet: "TemplateExampleSheet" }));
vi.mock("./BotAvatar", () => ({ BotAvatar: "BotAvatar" }));
vi.mock("../../ui", () => ({
  Button: "Button",
  Card: "Card",
  ChatComposer: "ChatComposer",
  Chip: "Chip",
  Sheet: ({ children }: { children: ReactNode }) => children,
  useSheetWith: () => ({ controller: {}, subject: null, present: mocks.presentExample }),
}));

function byTestID(renderer: Root, testID: string): TestInstance {
  const [found] = renderer.container.queryAll((element) => element.props.testID === testID);
  if (found === undefined) throw new Error(`no ${testID}`);
  return found;
}

async function render(): Promise<Root> {
  const renderer = createRoot({ textComponentTypes: ["Text", "Chip", "Button"] });
  await act(async () => renderer.render(<BotGuestHome />));
  return renderer;
}

async function press(renderer: Root, testID: string) {
  await act(async () => {
    (byTestID(renderer, testID).props as { onPress: () => void }).onPress();
  });
}

async function send(renderer: Root) {
  await act(async () => {
    (byTestID(renderer, "bot-guest-composer").props as { onSend: () => void }).onSend();
  });
}

// 意图 store 是模块级单例：读当前意图用一只探针 hook，免得 take 掉它
const intentProbe = vi.fn<(intent: ReturnType<typeof usePendingBotIntent>) => void>();
function IntentProbe() {
  intentProbe(usePendingBotIntent());
  return null;
}

beforeEach(() => {
  vi.clearAllMocks();
  clearPendingBotIntent();
  setGuestDraft("");
});
afterEach(() => {
  clearPendingBotIntent();
});

describe("BotGuestHome（懒登录门）", () => {
  it("点建议问题 = 填进输入框，不登录", async () => {
    const renderer = await render();
    await press(renderer, "bot-guest-suggestion-1");
    expect(byTestID(renderer, "bot-guest-composer").props.value).toBe("What moved overnight?");
    expect(mocks.requestLogin).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("关掉登录门 ⇒ 意图作废，草稿仍在输入框", async () => {
    mocks.requestLogin.mockResolvedValue({ status: "cancelled" });
    const renderer = await render();
    await act(async () => setGuestDraft("  How are my positions doing?  "));
    await send(renderer);
    expect(mocks.requestLogin).toHaveBeenCalledOnce();
    expect(takePendingBotIntent()).toBeNull();
    expect(byTestID(renderer, "bot-guest-composer").props.value).toBe(
      "  How are my positions doing?  ",
    );
    await act(async () => renderer.unmount());
  });

  it("去建钱包页继续 / 登录完成 ⇒ 意图保留（去掉首尾空白），等会话就绪补发", async () => {
    mocks.requestLogin.mockResolvedValue({
      status: "confirmed",
      value: { kind: "navigate", href: "/wallet/create" },
    });
    const renderer = createRoot({ textComponentTypes: ["Text", "Chip", "Button"] });
    await act(async () =>
      renderer.render(
        <>
          <BotGuestHome />
          <IntentProbe />
        </>,
      ),
    );
    await act(async () => setGuestDraft("  What moved overnight?  "));
    await send(renderer);
    expect(intentProbe).toHaveBeenLastCalledWith({ kind: "send", text: "What moved overnight?" });
    await act(async () => renderer.unmount());
  });

  it("空白草稿不开登录门", async () => {
    const renderer = await render();
    await act(async () => setGuestDraft("   "));
    await send(renderer);
    expect(mocks.requestLogin).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("启用模板 ⇒ 记模板意图并开登录门", async () => {
    mocks.requestLogin.mockResolvedValue({ status: "confirmed", value: { kind: "completed" } });
    const renderer = await render();
    await press(renderer, "bot-guest-template-risk_watch-use");
    expect(takePendingBotIntent()).toEqual({ kind: "template", templateKey: "risk_watch" });
    await act(async () => renderer.unmount());
  });

  it("看示例：示例 sheet 里点「Use template」才走登录门；只看不用不登录", async () => {
    mocks.requestLogin.mockResolvedValue({ status: "confirmed", value: { kind: "completed" } });
    mocks.presentExample.mockResolvedValueOnce({ status: "cancelled" });
    const renderer = await render();
    await press(renderer, "bot-guest-template-morning_brief-example");
    expect(mocks.presentExample).toHaveBeenCalledWith("morning_brief");
    expect(mocks.requestLogin).not.toHaveBeenCalled();

    mocks.presentExample.mockResolvedValueOnce({ status: "confirmed", value: "use" });
    await press(renderer, "bot-guest-template-trade_review-example");
    expect(mocks.requestLogin).toHaveBeenCalledOnce();
    expect(takePendingBotIntent()).toEqual({ kind: "template", templateKey: "trade_review" });
    await act(async () => renderer.unmount());
  });
});
