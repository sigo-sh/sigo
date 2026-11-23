// Telegram Bot API 防腐层（SIGLA-2400）：本地替身覆盖只认 local 的裸回环；发送只发纯文本、关链接预览；结局按状态码分类，token 不进结局。
import { describe, expect, it } from "vitest";

import { resolveTelegramApiBase, TelegramBotApi } from "./telegramBotApi";

describe("resolveTelegramApiBase", () => {
  it("没有覆盖 → 官方 origin；覆盖只认 SIGLA_ENV=local 的裸回环", () => {
    expect(resolveTelegramApiBase({ siglaEnv: "production", overrideBaseUrl: undefined })).toEqual({
      apiBaseUrl: "https://api.telegram.org",
    });
    expect(
      resolveTelegramApiBase({ siglaEnv: "local", overrideBaseUrl: "http://127.0.0.1:8796" }),
    ).toEqual({ apiBaseUrl: "http://127.0.0.1:8796", devLoopbackOrigin: "http://127.0.0.1:8796" });
    expect(() =>
      resolveTelegramApiBase({ siglaEnv: "staging", overrideBaseUrl: "http://127.0.0.1:8796" }),
    ).toThrow();
    expect(() =>
      resolveTelegramApiBase({ siglaEnv: "local", overrideBaseUrl: "https://evil.example" }),
    ).toThrow();
    expect(() =>
      resolveTelegramApiBase({ siglaEnv: "local", overrideBaseUrl: "http://127.0.0.1:8796/x" }),
    ).toThrow();
  });
});

function api(respond: (body: Record<string, unknown>) => Response) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    calls.push({ url: String(input), body });
    return respond(body);
  }) as typeof fetch;
  return {
    calls,
    client: new TelegramBotApi(
      {
        username: "sigla_test_bot",
        token: "1:secret-token",
        apiBaseUrl: "https://api.telegram.org",
      },
      fetcher,
    ),
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("TelegramBotApi.sendMessage", () => {
  it("纯文本、关链接预览、发到给定 chat；成功回消息 id", async () => {
    const { calls, client } = api(() => json(200, { ok: true, result: { message_id: 7 } }));
    expect(await client.sendMessage("42", "hi https://x.example")).toEqual({
      kind: "sent",
      messageId: "7",
    });
    expect(calls[0]?.body).toEqual({
      chat_id: "42",
      text: "hi https://x.example",
      link_preview_options: { is_disabled: true },
    });
    expect(calls[0]?.body).not.toHaveProperty("parse_mode");
  });

  it("403 / chat not found → blocked；429 → rate_limited；其余 4xx → rejected；5xx → unresolved", async () => {
    const outcomes = await Promise.all(
      [
        json(403, {
          ok: false,
          error_code: 403,
          description: "Forbidden: bot was blocked by the user",
        }),
        json(400, { ok: false, error_code: 400, description: "Bad Request: chat not found" }),
        json(429, { ok: false, error_code: 429 }),
        json(400, {
          ok: false,
          error_code: 400,
          description: "Bad Request: message text is empty",
        }),
        json(502, {}),
      ].map((response) => api(() => response).client.sendMessage("42", "hi")),
    );
    expect(outcomes.map((outcome) => outcome.kind)).toEqual([
      "blocked",
      "blocked",
      "rate_limited",
      "rejected",
      "unresolved",
    ]);
  });

  it("beforeSend 回 false 不发；网络错误按 unresolved（可能已送达，永不重发），结局里没有 token", async () => {
    const { calls, client } = api(() => json(200, { ok: true, result: { message_id: 1 } }));
    expect(await client.sendMessage("42", "hi", { beforeSend: () => false })).toEqual({
      kind: "not_sent",
    });
    expect(calls).toHaveLength(0);
    const broken = new TelegramBotApi(
      {
        username: "sigla_test_bot",
        token: "1:secret-token",
        apiBaseUrl: "https://api.telegram.org",
      },
      (() => Promise.reject(new TypeError("network"))) as typeof fetch,
    );
    const outcome = await broken.sendMessage("42", "hi");
    expect(outcome).toEqual({ kind: "unresolved" });
    expect(JSON.stringify(outcome)).not.toContain("secret-token");
  });
});

describe("TelegramBotApi.downloadFile（SIGLA-2474）", () => {
  function files(routes: Record<string, () => Response>) {
    const urls: string[] = [];
    const fetcher = (async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      const path = new URL(url).pathname;
      return routes[path]?.() ?? new Response("nope", { status: 404 });
    }) as typeof fetch;
    const client = new TelegramBotApi(
      {
        username: "sigla_test_bot",
        token: "1:secret-token",
        apiBaseUrl: "https://api.telegram.org",
      },
      fetcher,
    );
    return { client, urls };
  }
  const voice = new Uint8Array([79, 103, 103, 83, 1, 2, 3]);

  it("getFile 拿 file_path，再从 /file/bot<token>/<file_path> 下载字节", async () => {
    const { client, urls } = files({
      "/bot1:secret-token/getFile": () =>
        json(200, {
          ok: true,
          result: {
            file_id: "f1",
            file_unique_id: "u",
            file_size: 7,
            file_path: "voice/file_1.oga",
          },
        }),
      "/file/bot1:secret-token/voice/file_1.oga": () => new Response(voice),
    });
    expect(await client.downloadFile("f1", 1024)).toEqual({ kind: "downloaded", bytes: voice });
    expect(urls[0]).toBe("https://api.telegram.org/bot1:secret-token/getFile?file_id=f1");
  });

  it("超过上限：getFile 报的 file_size 超了就不下载；没报大小、实际字节超了也拒", async () => {
    const declared = files({
      "/bot1:secret-token/getFile": () =>
        json(200, {
          ok: true,
          result: { file_id: "f1", file_unique_id: "u", file_size: 2048, file_path: "voice/a.oga" },
        }),
    });
    expect(await declared.client.downloadFile("f1", 1024)).toEqual({ kind: "too_large" });
    expect(declared.urls).toHaveLength(1);

    const actual = files({
      "/bot1:secret-token/getFile": () =>
        json(200, {
          ok: true,
          result: { file_id: "f1", file_unique_id: "u", file_path: "voice/a.oga" },
        }),
      "/file/bot1:secret-token/voice/a.oga": () => new Response(new Uint8Array(2048)),
    });
    expect(await actual.client.downloadFile("f1", 1024)).toEqual({ kind: "too_large" });
  });

  it("getFile 被拒 / 没有 file_path / 下载非 200 / 网络断 → failed，结局里没有 token", async () => {
    const rejected = files({
      "/bot1:secret-token/getFile": () =>
        json(400, { ok: false, error_code: 400, description: "Bad Request: invalid file_id" }),
    });
    const outcome = await rejected.client.downloadFile("bad", 1024);
    expect(outcome).toEqual({ kind: "failed" });
    expect(JSON.stringify(outcome)).not.toContain("secret-token");

    const noPath = files({
      "/bot1:secret-token/getFile": () =>
        json(200, { ok: true, result: { file_id: "f1", file_unique_id: "u" } }),
    });
    expect(await noPath.client.downloadFile("f1", 1024)).toEqual({ kind: "failed" });

    const gone = files({
      "/bot1:secret-token/getFile": () =>
        json(200, {
          ok: true,
          result: { file_id: "f1", file_unique_id: "u", file_path: "voice/a.oga" },
        }),
    });
    expect(await gone.client.downloadFile("f1", 1024)).toEqual({ kind: "failed" });

    const offline = new TelegramBotApi(
      {
        username: "sigla_test_bot",
        token: "1:secret-token",
        apiBaseUrl: "https://api.telegram.org",
      },
      (async () => {
        throw new TypeError("network down");
      }) as typeof fetch,
    );
    expect(await offline.downloadFile("f1", 1024)).toEqual({ kind: "failed" });
  });
});

// SIGLA-2468：topic 改名 / 删除；发进已不在的 topic 单独分类（调用方重建）。
describe("TelegramBotApi topic 生命周期", () => {
  const threadNotFound = () =>
    json(400, { ok: false, error_code: 400, description: "Bad Request: message thread not found" });

  it("editForumTopic / deleteForumTopic 带 chat 与 message_thread_id；成功 done", async () => {
    const { calls, client } = api(() => json(200, { ok: true, result: true }));
    expect(await client.editForumTopic("42", 501, "Hedger Prime")).toBe("done");
    expect(await client.deleteForumTopic("42", 501)).toBe("done");
    expect(calls.map((call) => [call.url.split("/").at(-1), call.body])).toEqual([
      ["editForumTopic", { chat_id: "42", message_thread_id: 501, name: "Hedger Prime" }],
      ["deleteForumTopic", { chat_id: "42", message_thread_id: 501 }],
    ]);
  });

  it("topic 已不在 → topic_missing；其余失败 → failed", async () => {
    expect(await api(threadNotFound).client.editForumTopic("42", 501, "x")).toBe("topic_missing");
    expect(await api(threadNotFound).client.deleteForumTopic("42", 501)).toBe("topic_missing");
    expect(await api(() => json(403, { ok: false })).client.deleteForumTopic("42", 501)).toBe(
      "failed",
    );
  });

  it("sendMessage 发进已不在的 topic → topic_missing；不带 topic 时同样的 400 只算 rejected", async () => {
    expect(
      await api(threadNotFound).client.sendMessage("42", "hi", { messageThreadId: 501 }),
    ).toEqual({ kind: "topic_missing" });
    expect(await api(threadNotFound).client.sendMessage("42", "hi")).toEqual({ kind: "rejected" });
  });
});

describe("TelegramBotApi 审批卡改写与回调应答（SIGLA-2471）", () => {
  it("editMessageText：改文字、关链接预览、显式撤掉整排按钮；内容没变也算 done", async () => {
    const { calls, client } = api(() => json(200, { ok: true, result: {} }));
    expect(await client.editMessageText("42", 7, "Approved on Telegram. Done.")).toBe("done");
    expect(calls[0]?.url.endsWith("/editMessageText")).toBe(true);
    expect(calls[0]?.body).toEqual({
      chat_id: "42",
      message_id: 7,
      text: "Approved on Telegram. Done.",
      link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: [] },
    });
    const unchanged = api(() =>
      json(400, {
        ok: false,
        description: "Bad Request: message is not modified: specified new message content",
      }),
    );
    expect(await unchanged.client.editMessageText("42", 7, "x")).toBe("done");
    expect(await api(() => json(403, { ok: false })).client.editMessageText("42", 7, "x")).toBe(
      "blocked",
    );
    expect(await api(() => json(400, { ok: false })).client.editMessageText("42", 7, "x")).toBe(
      "failed",
    );
  });

  it("answerCallbackQuery 带一句提示（截到 200 字符）", async () => {
    const { calls, client } = api(() => json(200, { ok: true, result: true }));
    await client.answerCallbackQuery("cb-1", "x".repeat(250));
    expect(calls[0]?.body).toEqual({ callback_query_id: "cb-1", text: "x".repeat(200) });
  });
});

describe("TelegramBotApi 出站 429 退避（SIGLA-2466 review S1，Channel 出站统一）", () => {
  const limited = (retryAfter: number) =>
    json(429, {
      ok: false,
      error_code: 429,
      description: `Too Many Requests: retry after ${String(retryAfter)}`,
      parameters: { retry_after: retryAfter },
    });

  function retrying(responses: Response[]) {
    const waits: number[] = [];
    const calls: string[] = [];
    const fetcher = (async (input: RequestInfo | URL) => {
      calls.push(String(input).split("/").at(-1) ?? "");
      return responses.shift() ?? json(500, {});
    }) as typeof fetch;
    const client = new TelegramBotApi(
      {
        username: "sigla_test_bot",
        token: "1:secret-token",
        apiBaseUrl: "https://api.telegram.org",
      },
      fetcher,
      {
        rateLimitRetry: {
          attempts: 3,
          maxWaitSeconds: 30,
          sleep: async (ms) => {
            waits.push(ms);
          },
        },
      },
    );
    return { client, waits, calls };
  }

  it("sendMessage / editMessageText / createForumTopic / editForumTopic / deleteForumTopic 遇 429 都按 retry_after 等了重发", async () => {
    const ok = () => json(200, { ok: true, result: { message_id: 9, message_thread_id: 77 } });
    const send = retrying([limited(2), ok()]);
    expect(await send.client.sendMessage("42", "hi")).toEqual({ kind: "sent", messageId: "9" });
    expect(send.waits).toEqual([2000]);

    const edit = retrying([limited(1), json(200, { ok: true, result: true })]);
    expect(await edit.client.editMessageText("42", 9, "done")).toBe("done");
    expect(edit.waits).toEqual([1000]);

    const create = retrying([limited(1), ok()]);
    expect(await create.client.createForumTopic("42", "Scout")).toBe(77);

    const rename = retrying([limited(1), json(200, { ok: true, result: true })]);
    expect(await rename.client.editForumTopic("42", 77, "Scout 2")).toBe("done");

    const remove = retrying([limited(1), json(200, { ok: true, result: true })]);
    expect(await remove.client.deleteForumTopic("42", 77)).toBe("done");
  });

  it("用满次数仍 429 → 照常回限流结局；retry_after 超上限不等、直接放弃", async () => {
    const exhausted = retrying([limited(1), limited(1), limited(1)]);
    expect(await exhausted.client.sendMessage("42", "hi")).toEqual({
      kind: "rate_limited",
      retryAfterSeconds: 1,
    });
    expect(exhausted.calls).toHaveLength(3);

    const tooLong = retrying([limited(120)]);
    expect(await tooLong.client.sendMessage("42", "hi")).toMatchObject({ kind: "rate_limited" });
    expect(tooLong.waits).toEqual([]);
  });

  it("没开退避（connector 对外写）：429 原样回给调用方、只发一次", async () => {
    const { calls, client } = api(() => limited(1));
    expect(await client.sendMessage("42", "hi")).toMatchObject({ kind: "rate_limited" });
    expect(calls).toHaveLength(1);
  });
});
