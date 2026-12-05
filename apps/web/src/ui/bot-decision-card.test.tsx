import type { BotDecisionCardView } from "@sigo/bots/contract";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { BotDecisionCard } from "./bot-decision-card.tsx";

const baseGuardrail: BotDecisionCardView = {
  id: "card_g_1",
  botId: "bot_1",
  taskId: "task_43",
  taskNumber: 43,
  kind: "guardrail",
  status: "pending",
  version: 1,
  payload: {
    taskId: "task_43",
    taskNumber: 43,
    title: "Add index to orders table",
    ruleId: "merge_main",
    ruleLabel: "No unapproved merge to main branch",
    actionCommand: "git merge origin/main && git push origin main",
  },
  createdAt: 1_000,
  updatedAt: 1_000,
};

describe("BotDecisionCard", () => {
  test("Guardrail approves on click or Cmd+Enter and never approves on bare Enter", () => {
    const onAnswer = vi.fn();
    render(
      <BotDecisionCard card={baseGuardrail} onAnswer={onAnswer} onOpenTerminal={() => undefined} />,
    );

    const cardEl = screen.getByRole("region", { name: /Guardrail/i });
    const approveBtn = screen.getByRole("button", { name: /Approve/i });

    // Bare Enter on card or Approve button must NEVER approve.
    fireEvent.keyDown(cardEl, { key: "Enter" });
    fireEvent.keyDown(approveBtn, { key: "Enter" });
    expect(onAnswer).not.toHaveBeenCalled();

    // Cmd+Enter (Meta+Enter) approves explicitly.
    fireEvent.keyDown(cardEl, { key: "Enter", metaKey: true });
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({ decision: "approve" });

    // Explicit click approves as well.
    fireEvent.click(approveBtn);
    expect(onAnswer).toHaveBeenCalledTimes(2);
  });

  test("Question card selects quick option and supports inline quoted reply", () => {
    const onAnswer = vi.fn();
    const onReply = vi.fn();
    const questionCard: BotDecisionCardView = {
      id: "card_q_1",
      botId: "bot_1",
      taskId: "task_41",
      taskNumber: 41,
      kind: "question",
      status: "pending",
      version: 1,
      payload: {
        taskId: "task_41",
        taskNumber: 41,
        title: "Safari pay button",
        prompt: "Fix Safari only or both?",
        options: [
          { key: "1", label: "Safari only" },
          { key: "2", label: "Both browsers" },
        ],
      },
      createdAt: 1_000,
      updatedAt: 1_000,
    };

    render(<BotDecisionCard card={questionCard} onAnswer={onAnswer} onReply={onReply} />);
    fireEvent.click(screen.getByRole("button", { name: /Safari only/i }));
    expect(onAnswer).toHaveBeenCalledWith({
      kind: "option",
      optionKey: "1",
      label: "Safari only",
    });

    fireEvent.click(screen.getByRole("button", { name: /^Reply$/i }));
    const input = screen.getByRole("textbox", { name: /Reply to decision/i });
    fireEvent.change(input, { target: { value: "Check Safari 17 first" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));
    expect(onReply).toHaveBeenCalledWith("Check Safari 17 first");
  });

  test("Collapsed resolvedElsewhere and Expired states render accurately with disabled actions", () => {
    const resolved: BotDecisionCardView = {
      ...baseGuardrail,
      status: "answered",
      version: 2,
      answer: { decision: "approve" },
      answeredBy: "iPhone",
      settledAt: 2_000,
    };

    const { rerender } = render(
      <BotDecisionCard card={resolved} currentDeviceLabel="MacBook Pro" timeLabel="2 min ago" />,
    );
    expect(screen.getByText(/Approved on iPhone/)).toBeDefined();

    const expired: BotDecisionCardView = {
      ...baseGuardrail,
      status: "expired",
      version: 2,
      staleReason: "Expired · task #43 was canceled",
      settledAt: 2_000,
    };
    rerender(<BotDecisionCard card={expired} onOpenTerminal={() => undefined} />);
    expect(screen.getByText(/Expired · task #43 was canceled/)).toBeDefined();
    expect(screen.getByRole("button", { name: /Approve/i })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: /Open terminal/i })).toHaveProperty("disabled", true);
  });
});
