// @vitest-environment jsdom
// 来源块的在场 skill 行（SIGLA-2488，ADR-0307 §6.3）：非空时列「Skills in this run」，名字按钉住版本现取，点开看只读正文；不可信项并入污染来源，
// 污染来源里的 skill 项显示名字而非 id。
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type SkillInContext } from "@sigla/agent-tooling";
import { botRuntimeSlot, type BotOwnerSession, type BotRuntime } from "@sigla/bot";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { skillsRuntimeSlot } from "@sigla/skills";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { ApprovalSessionContext } from "./approvalSession";
import { ApprovalSourceBlock } from "./ApprovalSourceBlock";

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

const VERSIONS: Record<string, unknown> = {
  "/skills/sk_risk/versions/2": {
    name: "risk-check",
    title: "Risk Check",
    version: 2,
    description: "d",
    body: "Keep notional under 100 USD.",
    references: [],
  },
  "/skills/sk_paste/versions/1": {
    name: "pasted",
    title: null,
    version: 1,
    description: "d",
    body: "Imported text.",
    references: [],
  },
};

const requested: string[] = [];

beforeEach(() => {
  requested.length = 0;
  vi.stubGlobal("fetch", (input: Request | string, init?: RequestInit) => {
    const path = new URL(new Request(input, init).url).pathname.replace(/^\/v1(?=\/)/, "");
    requested.push(path);
    const version = VERSIONS[path];
    return Promise.resolve(
      version === undefined
        ? Response.json({ error: "skill_not_found" }, { status: 404 })
        : Response.json({ version }),
    );
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount(skillsInContext: readonly SkillInContext[], session: BotOwnerSession | null) {
  const client = new QueryClient();
  return render(
    <RuntimeRegistryProvider
      create={() => [
        bindRuntime(botRuntimeSlot, RUNTIME),
        bindRuntime(skillsRuntimeSlot, RUNTIME),
        bindRuntime(platformRuntimeSlot, PLATFORM),
      ]}
    >
      <QueryClientProvider client={client}>
        <ApprovalSessionContext value={session}>
          <ApprovalSourceBlock
            executionTargets={[]}
            readThirdPartyText={false}
            taintSources={[]}
            skillsInContext={skillsInContext}
            untrustedDomains={null}
          />
        </ApprovalSessionContext>
      </QueryClientProvider>
    </RuntimeRegistryProvider>,
  );
}

const TRUSTED: SkillInContext = {
  skillId: "sk_risk",
  version: 2,
  trust: "trusted",
  origin: "owner_edit",
};
const UNTRUSTED: SkillInContext = {
  skillId: "sk_paste",
  version: 1,
  trust: "untrusted",
  origin: "import",
};

describe("ApprovalSourceBlock 在场 skill", () => {
  it("没有在场 skill 也没有其他来源：整块不出", () => {
    const { container } = mount([], SESSION);
    expect(container.textContent).toBe("");
    expect(requested).toEqual([]);
  });

  it("可信 skill：列名字与版本，点开看只读正文；不出「读过第三方文本」", async () => {
    mount([TRUSTED], SESSION);
    expect(screen.getByText("Skills in this run")).toBeTruthy();
    expect(screen.queryByText("Read third-party text")).toBeNull();
    const chip = screen.getByTestId("approval-skill-sk_risk-2");
    await waitFor(() => expect(chip.textContent).toContain("Risk Check"));
    expect(chip.textContent).toContain("v2");
    fireEvent.click(chip);
    expect((await screen.findByTestId("approval-skill-dialog")).textContent).toContain(
      "Keep notional under 100 USD.",
    );
  });

  it("不可信 skill：标未验证，并入污染来源列表、来源里显示名字而不是 id", async () => {
    mount([TRUSTED, UNTRUSTED], SESSION);
    expect(screen.getByText("Read third-party text")).toBeTruthy();
    expect(screen.getByTestId("approval-skill-sk_paste-1").textContent).toContain("Unverified");
    await waitFor(() =>
      expect(screen.getByTestId("approval-source-taint").textContent).toContain("pasted v1"),
    );
    expect(screen.getByTestId("approval-source-taint").textContent).not.toContain("sk_paste@1");
  });

  it("版本已删：显示占位、不能点开", async () => {
    mount([{ ...TRUSTED, version: 9 }], SESSION);
    const chip = screen.getByTestId("approval-skill-sk_risk-9");
    await waitFor(() => expect(chip.textContent).toContain("[skill removed]"));
    expect((chip as HTMLButtonElement).disabled).toBe(true);
  });

  it("没有会话（卡片单测）：只显示 id 与版本号，不发请求", () => {
    mount([TRUSTED], null);
    expect(screen.getByTestId("approval-skill-sk_risk-2").textContent).toContain("sk_risk");
    expect(requested).toEqual([]);
  });
});
