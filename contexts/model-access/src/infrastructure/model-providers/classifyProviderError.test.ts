import { describe, expect, it } from "vitest";

import {
  classifyProviderError,
  opencodeLogId,
  type ProviderErrorResponse,
} from "./classifyProviderError";

// 错误体按各家官方文档的形状造（链接见 classifyProviderError.ts）。

function response(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): ProviderErrorResponse {
  return { status, body: typeof body === "string" ? body : JSON.stringify(body), headers };
}

describe("classifyProviderError · OpenAI", () => {
  it("429 + credit_balance_exhausted → out_of_credit（必须看 code，不能只看 status）", () => {
    const error = {
      error: {
        message: "You exceeded your current quota.",
        type: "insufficient_quota",
        code: "credit_balance_exhausted",
      },
    };
    expect(classifyProviderError("openai", response(429, error))).toBe("out_of_credit");
  });

  it("429 + insufficient_quota（旧 code）→ out_of_credit", () => {
    const error = { error: { type: "insufficient_quota", code: "insufficient_quota" } };
    expect(classifyProviderError("openai", response(429, error))).toBe("out_of_credit");
  });

  it("429 Rate limit reached → rate_limited", () => {
    const error = { error: { message: "Rate limit reached for requests", type: "requests" } };
    expect(classifyProviderError("openai", response(429, error))).toBe("rate_limited");
  });

  it("401 → invalid_key；404 model_not_found → model_unavailable；500 → upstream_error", () => {
    expect(classifyProviderError("openai", response(401, { error: {} }))).toBe("invalid_key");
    expect(
      classifyProviderError("openai", response(404, { error: { code: "model_not_found" } })),
    ).toBe("model_unavailable");
    expect(classifyProviderError("openai", response(500, "oops"))).toBe("upstream_error");
  });
});

describe("classifyProviderError · Anthropic", () => {
  it("400 自设消费上限 → out_of_credit", () => {
    const error = {
      type: "error",
      error: {
        type: "invalid_request_error",
        message:
          "You have reached your specified API usage limits. You will regain access on 2026-11-01 at 00:00 UTC.",
      },
    };
    expect(classifyProviderError("anthropic", response(400, error))).toBe("out_of_credit");
  });

  it("400 余额过低 → out_of_credit", () => {
    const error = {
      type: "error",
      error: {
        type: "invalid_request_error",
        message: "Your credit balance is too low to access the Anthropic API.",
      },
    };
    expect(classifyProviderError("anthropic", response(400, error))).toBe("out_of_credit");
  });

  it("402 billing_error → out_of_credit", () => {
    const error = { type: "error", error: { type: "billing_error", message: "Billing issue" } };
    expect(classifyProviderError("anthropic", response(402, error))).toBe("out_of_credit");
  });

  it("401 authentication_error → invalid_key；403 permission_error → model_unavailable（key 本身没坏）", () => {
    const auth = { type: "error", error: { type: "authentication_error" } };
    expect(classifyProviderError("anthropic", response(401, auth))).toBe("invalid_key");
    const permission = { type: "error", error: { type: "permission_error" } };
    expect(classifyProviderError("anthropic", response(403, permission))).toBe("model_unavailable");
  });

  it("429 无 retry-after → rate_limited；有 retry-after 也是 rate_limited", () => {
    const error = { type: "error", error: { type: "rate_limit_error" } };
    expect(classifyProviderError("anthropic", response(429, error))).toBe("rate_limited");
    expect(classifyProviderError("anthropic", response(429, error, { "retry-after": "12" }))).toBe(
      "rate_limited",
    );
  });

  it("400 其他 invalid_request_error → model_unavailable；404 → model_unavailable；529 → upstream_error", () => {
    const bad = { type: "error", error: { type: "invalid_request_error", message: "bad tools" } };
    expect(classifyProviderError("anthropic", response(400, bad))).toBe("model_unavailable");
    const missing = { type: "error", error: { type: "not_found_error", message: "model: x" } };
    expect(classifyProviderError("anthropic", response(404, missing))).toBe("model_unavailable");
    const overloaded = { type: "error", error: { type: "overloaded_error" } };
    expect(classifyProviderError("anthropic", response(529, overloaded))).toBe("upstream_error");
  });
});

describe("classifyProviderError · DeepSeek", () => {
  it("402 Insufficient Balance → out_of_credit", () => {
    const error = { error: { message: "Insufficient Balance", type: "unknown_error" } };
    expect(classifyProviderError("deepseek", response(402, error))).toBe("out_of_credit");
  });

  it("401 → invalid_key；429 → rate_limited；503 → upstream_error", () => {
    expect(classifyProviderError("deepseek", response(401, "Authentication Fails"))).toBe(
      "invalid_key",
    );
    expect(classifyProviderError("deepseek", response(429, "Rate Limit Reached"))).toBe(
      "rate_limited",
    );
    expect(classifyProviderError("deepseek", response(503, "Server Overloaded"))).toBe(
      "upstream_error",
    );
  });
});

describe("classifyProviderError · OpenRouter", () => {
  it("401 → invalid_key", () => {
    const error = { error: { code: 401, message: "No auth credentials found" } };
    expect(classifyProviderError("openrouter", response(401, error))).toBe("invalid_key");
  });

  it("402 → out_of_credit（余额不足或 key 自身的 limit 用尽）", () => {
    const error = {
      error: {
        code: 402,
        message: "Insufficient credits",
        metadata: { limit_source: "key" },
      },
    };
    expect(classifyProviderError("openrouter", response(402, error))).toBe("out_of_credit");
  });

  it("429 → rate_limited；404 不支持 tool 的模型 → model_unavailable", () => {
    expect(classifyProviderError("openrouter", response(429, { error: { code: 429 } }))).toBe(
      "rate_limited",
    );
    const noTools = {
      error: { code: 404, message: "No endpoints found that support tool use." },
    };
    expect(classifyProviderError("openrouter", response(404, noTools))).toBe("model_unavailable");
  });
});

describe("classifyProviderError · 兜底", () => {
  it("没有响应（网络 / 超时）→ upstream_error", () => {
    expect(classifyProviderError("openai", null)).toBe("upstream_error");
  });

  it("错误体不是 JSON 不炸", () => {
    expect(classifyProviderError("anthropic", response(400, "<html>"))).toBe("model_unavailable");
  });
});

describe("classifyProviderError · Kimi（https://platform.kimi.ai/docs/api/errors）", () => {
  it("429 要看 type：exceeded_current_quota_error → out_of_credit，rate_limit_reached_error → rate_limited", () => {
    expect(
      classifyProviderError(
        "kimi",
        response(429, { error: { type: "exceeded_current_quota_error", message: "quota" } }),
      ),
    ).toBe("out_of_credit");
    expect(
      classifyProviderError(
        "kimi",
        response(429, { error: { type: "rate_limit_reached_error", message: "slow down" } }),
      ),
    ).toBe("rate_limited");
  });

  it("403 permission_denied_error = 组织开了 IP 白名单 → ip_restricted；别的 403 仍是 model_unavailable", () => {
    expect(
      classifyProviderError("kimi", response(403, { error: { type: "permission_denied_error" } })),
    ).toBe("ip_restricted");
    expect(classifyProviderError("kimi", response(403, { error: { type: "other" } }))).toBe(
      "model_unavailable",
    );
  });

  it("401 invalid_authentication_error → invalid_key", () => {
    expect(
      classifyProviderError(
        "kimi",
        response(401, { error: { type: "invalid_authentication_error" } }),
      ),
    ).toBe("invalid_key");
  });
});

describe("classifyProviderError · GLM（https://docs.z.ai/api-reference/api-code）", () => {
  it("429 + 1113 → out_of_credit（code 是字符串或数字都认）", () => {
    expect(classifyProviderError("glm", response(429, { error: { code: "1113" } }))).toBe(
      "out_of_credit",
    );
    expect(classifyProviderError("glm", response(429, { error: { code: 1113 } }))).toBe(
      "out_of_credit",
    );
  });

  it.each(["1309", "1311", "1315"])("429 + %s → coding_plan_key", (code) => {
    expect(classifyProviderError("glm", response(429, { error: { code } }))).toBe(
      "coding_plan_key",
    );
  });

  it("其余 429 → rate_limited；401 + 1000 → invalid_key", () => {
    expect(classifyProviderError("glm", response(429, { error: { code: "1302" } }))).toBe(
      "rate_limited",
    );
    expect(classifyProviderError("glm", response(401, { error: { code: "1000" } }))).toBe(
      "invalid_key",
    );
  });

  it("GLM 专属的码不串到别家：DeepSeek 429 + 1315 仍是 rate_limited", () => {
    expect(classifyProviderError("deepseek", response(429, { error: { code: "1315" } }))).toBe(
      "rate_limited",
    );
  });
});

describe("自定义端点（SIGLA-1996）", () => {
  const raw = (status: number, body: string): ProviderErrorResponse => ({
    status,
    body,
    headers: {},
  });

  it("3xx：出站不跟随重定向，按 endpoint_redirected 收", () => {
    expect(classifyProviderError("custom", raw(302, ""))).toBe("endpoint_redirected");
    expect(classifyProviderError("custom", raw(308, ""))).toBe("endpoint_redirected");
  });

  it("平台拒连（530 / 1016 解析不了或内网，403 / 1003 IP 字面量）→ endpoint_blocked", () => {
    expect(classifyProviderError("custom", raw(530, "error code: 1016"))).toBe("endpoint_blocked");
    expect(classifyProviderError("custom", raw(403, "error code: 1003"))).toBe("endpoint_blocked");
    // rebinding：解析结果在连接那一刻落到内网
    expect(classifyProviderError("custom", raw(403, "error code: 1002"))).toBe("endpoint_blocked");
  });

  it("其余按通用口径；同样的响应体对预设服务商不特判", () => {
    expect(classifyProviderError("custom", response(401, {}))).toBe("invalid_key");
    expect(classifyProviderError("custom", response(402, {}))).toBe("out_of_credit");
    expect(classifyProviderError("custom", response(429, {}))).toBe("rate_limited");
    expect(classifyProviderError("custom", response(404, {}))).toBe("model_unavailable");
    expect(classifyProviderError("custom", response(403, { error: { message: "no" } }))).toBe(
      "model_unavailable",
    );
    expect(classifyProviderError("deepseek", raw(530, "error code: 1016"))).toBe("upstream_error");
  });
});

describe("classifyProviderError · context_overflow（按各家错误体判，不按状态码，ADR-0242 §6）", () => {
  it("DeepSeek：400 + code invalid_request_error（与普通 400 同码），按 message 判（2026-11-06 实测错误体）", () => {
    const error = {
      error: {
        message:
          "This model's maximum context length is 1048576 tokens. However, you requested 1173250 tokens (1173234 in the messages, 16 in the completion). Please reduce the length of the messages or completion. (request_id: 47521e93-e5c7-4042-9169-83f30b94d7ea)",
        type: "invalid_request_error",
        param: null,
        code: "invalid_request_error",
      },
    };
    expect(classifyProviderError("deepseek", response(400, error))).toBe("context_overflow");
    // 同码的其他 400 不是溢出
    const other = {
      error: {
        message: "Invalid model",
        type: "invalid_request_error",
        code: "invalid_request_error",
      },
    };
    expect(classifyProviderError("deepseek", response(400, other))).toBe("model_unavailable");
  });

  it("OpenAI：code context_length_exceeded", () => {
    const error = {
      error: {
        message: "Your input exceeds the context window of this model.",
        type: "invalid_request_error",
        code: "context_length_exceeded",
      },
    };
    expect(classifyProviderError("openai", response(400, error))).toBe("context_overflow");
  });

  it("Anthropic：invalid_request_error + prompt is too long", () => {
    const error = {
      type: "error",
      error: {
        type: "invalid_request_error",
        message: "prompt is too long: 210000 tokens > 200000 maximum",
      },
    };
    expect(classifyProviderError("anthropic", response(400, error))).toBe("context_overflow");
  });

  it("OpenRouter：metadata.error_type = context_length_exceeded（状态码不论）", () => {
    const error = {
      error: {
        code: 400,
        message: "This endpoint's maximum context length is 1048576 tokens.",
        metadata: { error_type: "context_length_exceeded" },
      },
    };
    expect(classifyProviderError("openrouter", response(400, error))).toBe("context_overflow");
    expect(
      classifyProviderError(
        "openrouter",
        response(413, {
          error: { code: 413, message: "x", metadata: { error_type: "context_length_exceeded" } },
        }),
      ),
    ).toBe("context_overflow");
  });

  it("Kimi：invalid_request_error + Input token length too long", () => {
    const error = {
      error: { type: "invalid_request_error", message: "Input token length too long" },
    };
    expect(classifyProviderError("kimi", response(400, error))).toBe("context_overflow");
  });

  it("GLM：业务码 1261 Prompt too long", () => {
    expect(
      classifyProviderError(
        "glm",
        response(400, { error: { code: "1261", message: "Prompt too long" } }),
      ),
    ).toBe("context_overflow");
  });

  it("自定义端点：按通用措辞判（maximum context length / context_length_exceeded / prompt is too long）", () => {
    expect(
      classifyProviderError(
        "custom",
        response(400, {
          error: { message: "This model's maximum context length is 8192 tokens." },
        }),
      ),
    ).toBe("context_overflow");
    expect(
      classifyProviderError(
        "custom",
        response(400, { error: { code: "context_length_exceeded" } }),
      ),
    ).toBe("context_overflow");
  });

  it("别家的措辞不串：DeepSeek 体里没有溢出措辞的 GLM 1261 不算", () => {
    expect(
      classifyProviderError("deepseek", response(400, { error: { code: "1261", message: "x" } })),
    ).toBe("model_unavailable");
  });
});

describe("classifyProviderError · OpenCode Go（ADR-0287 §9，形态取自 FINDINGS §3）", () => {
  const go = (status: number, body: unknown) =>
    classifyProviderError("opencode_go", response(status, body));

  it("401 authentication_error → invalid_key", () => {
    expect(
      go(401, { error: { type: "authentication_error", message: "Invalid credential" } }),
    ).toBe("invalid_key");
  });

  it("400 Model is unavailable → model_unavailable", () => {
    expect(
      go(400, {
        error: { type: "server_error", message: "Upstream request failed: Model is unavailable." },
      }),
    ).toBe("model_unavailable");
  });

  it("400 MissingSessionID 是我方缺陷 → upstream_error（不能当模型不可用，那会让用户去换模型）", () => {
    expect(go(400, { type: "error", error: { type: "MissingSessionID", message: "x" } })).toBe(
      "upstream_error",
    );
  });

  it("402（Extra Usage 余额耗尽）与 429 → plan_limit_reached，不是 out_of_credit / rate_limited", () => {
    expect(
      go(402, { error: { type: "invalid_request_error", message: "Insufficient balance." } }),
    ).toBe("plan_limit_reached");
    expect(go(429, { error: { type: "rate_limit_error", message: "limit" } })).toBe(
      "plan_limit_reached",
    );
  });

  it("429 不带 Go 错误体（托管中转 nginx 的限流页）→ rate_limited，不与 Go 额度用完混淆", () => {
    expect(
      go(429, "<html><head><title>429 Too Many Requests</title></head><body>nginx</body></html>"),
    ).toBe("rate_limited");
    expect(go(429, "")).toBe("rate_limited");
  });

  it("上下文溢出仍先于状态码判", () => {
    expect(
      go(400, { error: { message: "This model's maximum context length is 1000000 tokens." } }),
    ).toBe("context_overflow");
  });

  it("5xx → upstream_error", () => {
    expect(go(503, { error: { type: "server_error" } })).toBe("upstream_error");
  });

  it("opencodeLogId 取 x-opencode-log-id 头（大小写不敏感），缺省 null；不碰响应体（体里有 workspace id）", () => {
    expect(opencodeLogId({ "X-OpenCode-Log-Id": "5b0e" })).toBe("5b0e");
    expect(opencodeLogId({})).toBeNull();
  });
});
