import { describe, expect, it } from "vitest";

import {
  COMMON_TOOL_ERROR_CODES,
  connectorErrorCodes,
  ConnectorToolError,
  toConnectorToolFailure,
} from "./connectorErrors";

describe("公共错误码（ADR-0219 §5）", () => {
  it("公共封闭码恰为五个", () => {
    expect(COMMON_TOOL_ERROR_CODES).toEqual([
      "unknown_instrument",
      "invalid_input",
      "connector_rate_limited",
      "connector_unavailable",
      "internal",
    ]);
  });

  it("venue 只能追加：重定义公共码即抛", () => {
    expect(connectorErrorCodes(["insufficient_margin"])).toEqual([
      ...COMMON_TOOL_ERROR_CODES,
      "insufficient_margin",
    ]);
    expect(() => connectorErrorCodes(["internal"])).toThrow(/redefine/);
  });
});

describe("toConnectorToolFailure：失败 → 回给模型的 { error, message }", () => {
  it("ConnectorToolError 原样带码与说明", () => {
    expect(
      toConnectorToolFailure(
        new ConnectorToolError("unknown_instrument", "FOO is not listed"),
        "hl",
      ),
    ).toEqual({ error: "unknown_instrument", message: "FOO is not listed" });
  });

  it("上游 429 归 connector_rate_limited，其余上游失败归 connector_unavailable；上游原文不进消息", () => {
    expect(toConnectorToolFailure(new Error("HTTP 429 for 0xabc"), "hl").error).toBe(
      "connector_rate_limited",
    );
    const failure = toConnectorToolFailure(new Error("socket hang up 0xabc"), "hl");
    expect(failure.error).toBe("connector_unavailable");
    expect(failure.message).not.toContain("0xabc");
  });

  it("fetch 网络失败（TypeError）归 connector_unavailable", () => {
    expect(toConnectorToolFailure(new TypeError("fetch failed"), "hl").error).toBe(
      "connector_unavailable",
    );
  });

  it("出参校验失败（形状漂移）归 internal", async () => {
    const { z } = await import("zod");
    const error = z.string().safeParse(1).error;
    expect(toConnectorToolFailure(error, "hl").error).toBe("internal");
  });
});
