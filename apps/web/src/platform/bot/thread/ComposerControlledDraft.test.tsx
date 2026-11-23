// @vitest-environment jsdom
// `/` 点名选中后草稿改由宿主受控（SIGLA-2483）：受控后继续打字、↵ 发送、发送后清空都要照常工作。
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Composer } from "@sigla/widgets/chat";

import { render, screen } from "@/platform/i18n/renderWithI18n.fixture";

function Host({ onSend }: { onSend: (text: string) => boolean }) {
  const [controlled, setControlled] = useState<string | null>(null);
  return (
    <>
      <button type="button" onClick={() => setControlled("")}>
        take over
      </button>
      <Composer
        name="Quant"
        busy={false}
        ready
        onSend={onSend}
        onStop={() => undefined}
        {...(controlled === null ? {} : { draft: controlled })}
        onDraftChange={(next) => {
          if (controlled !== null) setControlled(next);
        }}
      />
    </>
  );
}

describe("Composer · 草稿改由宿主受控", () => {
  it("受控后继续打字、↵ 发送，发送后草稿清空", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(() => true);
    render(<Host onSend={onSend} />);
    await user.type(screen.getByTestId("bot-composer"), "/mor");
    await user.click(screen.getByText("take over"));
    await user.type(screen.getByTestId("bot-composer"), "do it{Enter}");
    expect(onSend).toHaveBeenCalledWith("do it");
    expect((screen.getByTestId("bot-composer") as HTMLTextAreaElement).value).toBe("");
  });
});
