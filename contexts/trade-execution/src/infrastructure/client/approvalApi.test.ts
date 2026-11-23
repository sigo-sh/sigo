import { afterEach, describe, expect, it, vi } from "vitest";

import { answerExecutionApproval, ApprovalAnswerError, decodeAnsweredStatus } from "./approvalApi";

afterEach(() => {
  vi.unstubAllGlobals();
  sent.length = 0;
});

const sent: { url: string; method: string; authorization: string | null; body: string }[] = [];

function stubFetch(status: number, body: unknown) {
  const fetchMock = vi.fn(async (request: Request) => {
    sent.push({
      url: request.url,
      method: request.method,
      authorization: request.headers.get("authorization"),
      body: await request.text(),
    });
    return new Response(JSON.stringify(body), { status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("answerExecutionApproval", () => {
  it("POST {origin}/approvals/:id/answer，回答完这一刻的状态", async () => {
    const fetchMock = stubFetch(200, { approval: { status: "executed" } });
    await expect(
      answerExecutionApproval("https://execution.test", "tok", "a/1", true),
    ).resolves.toBe("executed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sent[0]).toEqual({
      url: "https://execution.test/v1/approvals/a%2F1/answer",
      method: "POST",
      authorization: "Bearer tok",
      body: JSON.stringify({ approved: true }),
    });
  });

  it.each([
    [401, { error: "SESSION_INVALID" }, "session_invalid"],
    [409, { error: "NOT_PENDING" }, "approval_not_pending"],
    [403, { error: "PHONE_REQUIRED" }, "phone_required"],
    [500, { error: "BOOM" }, "unknown"],
  ])("HTTP %i ⇒ %s", async (status, body, failure) => {
    stubFetch(status, body);
    await expect(
      answerExecutionApproval("https://execution.test", "tok", "a1", true),
    ).rejects.toMatchObject({
      name: "ApprovalAnswerError",
      failure,
    });
  });

  it("回包形状不对 ⇒ unknown", () => {
    expect(() => decodeAnsweredStatus({ approval: { status: "nope" } })).toThrow(
      ApprovalAnswerError,
    );
  });
});
