// @vitest-environment jsdom
// bot 自写 skill 确认卡（SIGLA-2490，ADR-0307 §8 / §7.6）：新建全文默认折叠前 20 行；修改出相对 baseVersion 的字段 diff；污染写入改已启用可信
// skill 时写明「将被停用」并给目录描述输入框，批准带上它；结算后换状态行（skill_changed 单独一句）。
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot, type BotOwnerSession, type BotRuntime } from "@sigla/bot";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { skillsRuntimeSlot, type SkillWriteCard } from "@sigla/skills";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { ApprovalSessionContext } from "./approvalSession";
import { BotSkillWriteCard } from "./BotSkillWriteCard";

const SESSION = { userId: "u1", walletAddress: "0xabc" } as BotOwnerSession;

const PLATFORM = createTestPlatformRuntime();
const RUNTIME: BotRuntime = {
  botOrigin: () => "https://bot.test",
  readOwnerCredential: () => Promise.resolve({ kind: "ok", accessToken: "token" }),
  settleRejectedSession: () => Promise.resolve("cleared"),
  visibility: { isVisible: () => true, subscribe: () => () => undefined },
  randomId: () => "id",
  threadReplica: null,
  replicaContentFilter: { strip: (message) => message, strippedVersion: -1 },
  homeSnapshot: null,
};

const BASE = {
  name: "risk-check",
  title: "Risk Check",
  version: 1,
  description: "Check risk.",
  body: "Step one: list positions.\nStep two: check margin.",
  references: [],
};

const DETAIL = {
  skillId: "sk_risk",
  name: "risk-check",
  title: "Risk Check",
  description: "Check risk.",
  enabled: true,
  locked: false,
  currentVersion: 1,
  invocation: "model_and_owner",
  scope: { mode: "all_bots" },
  requiredConnections: [],
  trust: "trusted",
  origin: "owner_edit",
  catalogDescription: null,
  lastLoadedAt: null,
  createdAt: "2026-11-16T00:00:00.000Z",
  updatedAt: "2026-11-16T00:00:00.000Z",
  body: BASE.body,
  references: [],
  passthrough: { license: null, compatibility: null, allowedTools: null, metadata: {} },
  taintSources: [],
  derivedFrom: [],
  scan: null,
};

beforeEach(() => {
  vi.stubGlobal("fetch", (input: Request | string, init?: RequestInit) => {
    const path = new URL(new Request(input, init).url).pathname.replace(/^\/v1(?=\/)/, "");
    if (path === "/skills/sk_risk/versions/1")
      return Promise.resolve(Response.json({ version: BASE }));
    if (path === "/skills/sk_risk") return Promise.resolve(Response.json({ skill: DETAIL }));
    return Promise.resolve(Response.json({ error: "skill_not_found" }, { status: 404 }));
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const DRAFT = {
  name: "funding-review",
  title: "Funding review",
  description: "Review funding.",
  body: Array.from({ length: 25 }, (_, i) => `step ${String(i + 1)}`).join("\n"),
  references: [],
  requiredConnections: [],
};

function card(overrides: Partial<SkillWriteCard> = {}): SkillWriteCard {
  return {
    approvalId: "a1",
    toolCallId: "call-1",
    target: { op: "create" },
    draft: DRAFT,
    changeNote: "Saved the funding steps.",
    origin: "bot_suggested",
    reasonCodes: ["persistent_change", "model_inferred"],
    taintSources: [],
    skillsInContext: [],
    deadline: "2026-11-17T00:00:00.000Z",
    status: { kind: "pending" },
    ...overrides,
  };
}

function mount(value: SkillWriteCard, onAnswer = vi.fn()) {
  render(
    <RuntimeRegistryProvider
      create={() => [
        bindRuntime(botRuntimeSlot, RUNTIME),
        bindRuntime(skillsRuntimeSlot, RUNTIME),
        bindRuntime(platformRuntimeSlot, PLATFORM),
      ]}
    >
      <QueryClientProvider client={new QueryClient()}>
        <ApprovalSessionContext value={SESSION}>
          <BotSkillWriteCard
            card={value}
            botName="Helper"
            answering={null}
            error={null}
            onAnswer={onAnswer}
          />
        </ApprovalSessionContext>
      </QueryClientProvider>
    </RuntimeRegistryProvider>,
  );
  return onAnswer;
}

describe("BotSkillWriteCard", () => {
  it("新建：可信徽章、changeNote、bot 提议；正文默认折叠前 20 行可展开；批准 / 拒绝", () => {
    const onAnswer = mount(card());
    expect(screen.getByText("Save this skill?")).toBeTruthy();
    expect(screen.getByTestId("skill-write-trust").textContent).toBe("Trusted");
    expect(screen.getByTestId("skill-write-change-note").textContent).toBe(
      "Saved the funding steps.",
    );
    expect(screen.getByText("Helper suggested this in this conversation.")).toBeTruthy();
    const body = screen.getByTestId("skill-write-body");
    expect(body.textContent).toContain("step 20");
    expect(body.textContent).not.toContain("step 21");
    fireEvent.click(screen.getByText("Show 5 more lines"));
    expect(screen.getByTestId("skill-write-body").textContent).toContain("step 25");
    expect(screen.queryByTestId("skill-write-catalog-input")).toBeNull();
    fireEvent.click(screen.getByTestId("skill-write-confirm"));
    expect(onAnswer).toHaveBeenLastCalledWith(true, undefined);
    fireEvent.click(screen.getByTestId("skill-write-decline"));
    expect(onAnswer).toHaveBeenLastCalledWith(false);
  });

  it("污染写入改已启用的可信 skill：diff、未验证、将被停用 + 目录描述随批准带上", async () => {
    const onAnswer = mount(
      card({
        target: { op: "update", skillId: "sk_risk", baseVersion: 1 },
        draft: {
          ...DRAFT,
          name: "risk-check",
          title: "Risk Check",
          body: "Step one: list positions.\nStep two: check margin ratio.",
        },
        origin: "user_requested",
        reasonCodes: ["persistent_change", "tainted_context"],
        taintSources: [{ kind: "web", ref: "research.example.com" }],
      }),
    );
    expect(screen.getByText("Update this skill?")).toBeTruthy();
    expect(screen.getByText("risk-check · v1 → v2")).toBeTruthy();
    expect(screen.getByTestId("skill-write-trust").textContent).toBe("Unverified");
    expect(screen.getByTestId("skill-write-untrusted-note")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("skill-write-will-disable")).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId("skill-write-diff")).toBeTruthy());
    expect(screen.getByTestId("skill-write-diff").textContent).toContain(
      "+ Step two: check margin ratio.",
    );
    fireEvent.change(screen.getByTestId("skill-write-catalog-input"), {
      target: { value: "  Checks risk before trading. " },
    });
    fireEvent.click(screen.getByTestId("skill-write-confirm"));
    expect(onAnswer).toHaveBeenLastCalledWith(true, "Checks risk before trading.");
  });

  it("读过 Gmail：标不可训练；新建不可信给目录描述输入（不补即停用）", () => {
    mount(
      card({
        taintSources: [{ kind: "connector", connector: "gmail", ref: "alerts@x.com" }],
        reasonCodes: ["persistent_change", "tainted_context"],
      }),
    );
    expect(screen.getByTestId("skill-write-no-training").textContent).toContain(
      "can’t be read by models that may retain or train on data",
    );
    expect(screen.getByTestId("skill-write-catalog-input")).toBeTruthy();
    expect(screen.queryByTestId("skill-write-will-disable")).toBeNull();
  });

  it("结算后：不出按钮，换状态行（skill_changed 单独一句）", () => {
    mount(card({ status: { kind: "failed", error: "skill_changed" } }));
    expect(screen.queryByTestId("skill-write-confirm")).toBeNull();
    expect(screen.getByTestId("skill-write-status").textContent).toContain(
      "the skill changed before you approved",
    );
  });
});
