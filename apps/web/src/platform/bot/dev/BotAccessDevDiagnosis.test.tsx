import { render, screen } from "@testing-library/react";

import { BotAccessDevDiagnosis } from "./BotAccessDevDiagnosis";

describe("BotAccessDevDiagnosis", () => {
  it("DEV 构建展示目标 origin、失败类型与修法", () => {
    render(<BotAccessDevDiagnosis failure={new TypeError("Failed to fetch")} />);
    const block = screen.getByTestId("bot-access-dev-diagnosis");
    expect(block.dataset["failureKind"]).toBe("network");
    expect(block.textContent).toMatch(/GET https?:\/\/\S+\/me/);
    expect(block.textContent).toContain("Network / CORS error");
  });
});
