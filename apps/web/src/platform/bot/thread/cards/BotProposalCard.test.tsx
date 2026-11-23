// @vitest-environment jsdom
// 画像确认卡（SIGLA-2023，稿 `web-bot-chat` memory=mixed / edge）：为什么要确认——读过第三方文本（来源域名）/ 是 bot 的推断——一块，
// 加一行「还没保存」的说明；没有理由码的卡不出这两块。
import { describe, expect, it } from "vitest";

import type { ProfileProposalCard } from "@sigla/bot";
import type { ConnectionGrantProposalCard } from "@sigla/connectors";
import type { RoutineUpdateProposalCard } from "@sigla/routines";

import { render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { BotProposalCard } from "./BotProposalCard";

const CARD: ProfileProposalCard = {
  tool: "save_profile_entry",
  toolCallId: "call-1",
  approvalId: "a-1",
  status: "pending",
  readThirdPartyText: false,
  taintSources: [],
  skillsInContext: [],
  inferred: false,
  body: "Tends to close winning trades early",
  before: null,
};

function renderCard(card: ProfileProposalCard, untrustedDomains: readonly string[] | null = null) {
  return render(
    <BotProposalCard
      card={card}
      botName="Morning Brief"
      ownerId="u-1"
      untrustedDomains={untrustedDomains}
      answering={null}
      error={null}
      onAnswer={() => undefined}
      onEditFirst={() => undefined}
    />,
  );
}

describe("画像确认卡的原因", () => {
  it("推断：「<bot>’s guess」+「You didn’t say this directly」+ 推断说明行", () => {
    renderCard({ ...CARD, inferred: true });
    const reason = screen.getByTestId("proposal-reason");
    expect(reason.textContent).toContain("Morning Brief’s guess");
    expect(reason.textContent).toContain("You didn’t say this directly");
    expect(screen.getByText("Not saved yet. Bots ask before saving what they infer.")).toBeTruthy();
  });

  it("读过网页：「Read third-party text」+ 来源域名 + 网页说明行（同时是推断也按网页写说明）", () => {
    renderCard({ ...CARD, inferred: true, readThirdPartyText: true }, ["blockworks.co"]);
    const reason = screen.getByTestId("proposal-reason");
    expect(reason.textContent).toContain("Read third-party text");
    expect(reason.textContent).toContain("blockworks.co");
    expect(reason.textContent).toContain("Morning Brief’s guess");
    expect(
      screen.getByText("Not saved yet. This reply read a web page, so it needs your OK."),
    ).toBeTruthy();
  });

  it("污染来源（ADR-0292 §1）：持久变更卡列「本次读过：…」", () => {
    renderCard({
      ...CARD,
      readThirdPartyText: true,
      taintSources: [
        { kind: "connector", connector: "gmail", connection: "work", ref: "alerts@x.com" },
      ],
    });
    expect(screen.getByTestId("proposal-reason").textContent).toContain(
      "Read in this run: Connection · gmail · work · alerts@x.com",
    );
  });

  it("没有理由码：不出原因块与说明行；结算后不再出说明行", () => {
    const { rerender } = renderCard(CARD);
    expect(screen.queryByTestId("proposal-reason")).toBeNull();
    expect(screen.queryByText(/Not saved yet/)).toBeNull();
    rerender(
      <BotProposalCard
        card={{ ...CARD, inferred: true, status: "saved" }}
        botName="Morning Brief"
        ownerId="u-1"
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={() => undefined}
        onEditFirst={() => undefined}
      />,
    );
    expect(screen.queryByText(/Not saved yet/)).toBeNull();
    expect(screen.getByText("Saved to your profile")).toBeTruthy();
  });
});

describe("升连接授予卡（SIGLA-2396，ADR-0295 §9）", () => {
  const GRANT_CARD: ConnectionGrantProposalCard = {
    tool: "propose_connection_grant",
    toolCallId: "call-g",
    approvalId: "g-1",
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

  function renderGrant(card: ConnectionGrantProposalCard) {
    return render(
      <BotProposalCard
        card={card}
        botName="Morning Brief"
        ownerId="u-1"
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={() => undefined}
        onEditFirst={() => undefined}
      />,
    );
  }

  it("「Let <bot> write to <connector> · <alias>?」+ 外部账号 + 模型的理由 + 逐次确认说明；按钮 Decline / Allow writing", () => {
    renderGrant(GRANT_CARD);
    expect(screen.getByTestId("proposal-connection-grant-title").textContent).toBe(
      "Let Morning Brief write to Google Calendar · work?",
    );
    expect(screen.getByText("alice@corp.com")).toBeTruthy();
    expect(screen.getByTestId("proposal-connection-grant-reason").textContent).toBe(
      "To add the standup to your calendar",
    );
    expect(screen.getByText("Each change still needs your OK on a card.")).toBeTruthy();
    expect(screen.getByTestId("proposal-confirm").textContent).toBe("Allow writing");
    expect(screen.getByTestId("proposal-decline").textContent).toBe("Decline");
  });

  it("切 auto_own：标题带「without asking」、说明写自有空间不再问；被拒按原因码", () => {
    const { rerender } = renderGrant({
      ...GRANT_CARD,
      grant: { ...GRANT_CARD.grant, upgrade: false, autoOwn: true },
    });
    expect(screen.getByTestId("proposal-connection-grant-title").textContent).toBe(
      "Let Morning Brief write to Google Calendar · work without asking?",
    );
    rerender(
      <BotProposalCard
        card={{ ...GRANT_CARD, status: "rejected", rejection: "connection_unavailable" }}
        botName="Morning Brief"
        ownerId="u-1"
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={() => undefined}
        onEditFirst={() => undefined}
      />,
    );
    expect(
      screen.getByText("Not changed: this connection needs attention. Check it in Connectors."),
    ).toBeTruthy();
  });
});
