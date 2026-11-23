// 不可训练内容（SIGLA-2397，ADR-0299 §5）经真 Worker 入口：托管下授予 Calendar 的 bot 改走 OpenRouter ZDR 路由、请求带
// `provider: { zdr: true, data_collection: "deny" }`；BYOK DeepSeek（不是不训练的模型）看不到 Calendar tool、系统提示如实标出；BYOK 从
// OpenRouter 中途换到 DeepSeek 后旧日程被占位；BYOK OpenRouter 的请求同样强制带两个参数。模型请求体由 provider 替身的请求探针读回
// （`[probe:ID]`；探针按请求体里第一个标记记，同一线程后面几轮都记在首轮的探针下）。Google 授权与 Calendar API 是
// `@sigla/bot/testing` 的替身。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { NO_TRAINING_WITHHELD_TEXT } from "@sigla/agent-tooling";
import { fakeGoogleConsentUrl } from "@sigla/connectors/testing";
import { fakeApiKey, readProbedRequests } from "@sigla/model-access/testing";

import { callAs, installKek, ORIGIN, ownerStubOf } from "../tests/testing/ownerAccount";
import { isThreadFrame } from "../tests/testing/threadFrames";
import { createOwnerStores } from "./owner/ownerStores";

const OWNER = { token: "Z".repeat(43), userId: "2a2a2a2a-2a2a-4a2a-8a2a-2a2a2a2a2a2a" };
const CONNECTOR = "google_calendar";
const GET_EVENT = "google_calendar__get_event";
const WEB_ORIGIN = "https://testnet.sigla.pro";
const ZDR = { zdr: true, data_collection: "deny" };

type Frame = Record<string, unknown>;

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return callAs(OWNER, path, init);
}

function stub() {
  return ownerStubOf(OWNER);
}

function probeId(label: string): string {
  return `nt-${label}-${crypto.randomUUID().slice(0, 8)}`;
}

async function installSecret(binding: unknown, value: string): Promise<void> {
  const admin = await (
    binding as Record<string, () => Promise<{ create(value: string): Promise<string> }>>
  )["SecretsStoreSecret::admin_api"]!();
  await admin.create(value).catch(() => undefined);
}

async function createBot(name: string): Promise<string> {
  const response = await call("/bots", { method: "POST", body: { name } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

function webRequest(path: string, method: string, body: unknown): Promise<Response> {
  return exports.default.fetch(
    new Request(`${ORIGIN}/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${OWNER.token}`,
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
      },
      body: JSON.stringify(body),
    }),
  );
}

/** 新账号授权（只读 scope）→ 完成码确认：bots 拿到 read 授予。 */
async function connectCalendar(bots: readonly string[]): Promise<void> {
  const started = await webRequest(`/connections/${CONNECTOR}/authorize`, "POST", {
    bots,
    client: "web",
  });
  expect(started.status).toBe(200);
  const { draftId, authorizeUrl } = await started.json<{ draftId: string; authorizeUrl: string }>();
  const email = `notrain-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const consent = await fetch(fakeGoogleConsentUrl(authorizeUrl, { account: email }), {
    redirect: "manual",
  });
  const done = await exports.default.fetch(
    new Request(consent.headers.get("location")!, { redirect: "manual" }),
  );
  const location = new URL(done.headers.get("location")!, ORIGIN);
  const code = new URLSearchParams(location.hash.slice(1)).get("c")!;
  const confirmed = await call(`/connections/drafts/${draftId}/confirm`, {
    method: "POST",
    body: { code },
  });
  expect(confirmed.status).toBe(200);
}

async function addCredential(provider: "deepseek" | "openrouter"): Promise<string> {
  const response = await call("/credentials", {
    method: "POST",
    body: { provider, apiKey: fakeApiKey(provider, "ok") },
  });
  expect(response.status).toBe(201);
  const { credentials } = await (
    await call("/credentials")
  ).json<{ credentials: { id: string; provider: string }[] }>();
  return credentials.find((credential) => credential.provider === provider)!.id;
}

async function useModel(credentialId: string, modelId: string): Promise<void> {
  const slot = { credentialId, modelId };
  const response = await call("/model-slots", { method: "PUT", body: { chat: slot, check: slot } });
  expect(response.status).toBe(200);
}

/** 聊天一轮，等到收尾帧。 */
async function chat(bot: string, text: string): Promise<void> {
  const ticket = await call("/ws-ticket", { method: "POST", body: { bot } });
  const { ticket: value } = await ticket.json<{ ticket: string }>();
  const upgrade = await exports.default.fetch(
    new Request(`${ORIGIN}/v1/ws?bot=${bot}&ticket=${value}`, {
      headers: { Upgrade: "websocket" },
    }),
  );
  const ws = upgrade.webSocket!;
  const frames: Frame[] = [];
  ws.addEventListener("message", (event) => frames.push(JSON.parse(String(event.data)) as Frame));
  ws.accept();
  const until = async <T>(probe: () => T | undefined): Promise<T> => {
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const found = probe();
      if (found !== undefined) return found;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("timed out");
  };
  await until(() => frames.find(isThreadFrame));
  const id = crypto.randomUUID();
  ws.send(
    JSON.stringify({
      type: "cf_agent_use_chat_request",
      id,
      init: {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit-message",
          messages: [{ id: `m-${id}`, role: "user", parts: [{ type: "text", text }] }],
          sessionToken: OWNER.token,
        }),
      },
    }),
  );
  await until(() =>
    frames.find(
      (frame) =>
        frame["type"] === "cf_agent_use_chat_response" &&
        frame["id"] === id &&
        frame["done"] === true,
    ),
  );
  ws.close(1000);
}

/** 探针下记到的主调用（带 tools 的那几次），按发出先后。 */
async function mainCalls(probe: string) {
  return (await readProbedRequests(probe)).filter((request) => request.withTools);
}

beforeAll(async () => {
  await installKek();
  await installSecret(env.HOSTED_DEEPSEEK_API_KEY, fakeApiKey("deepseek", "ok"));
  await installSecret(env.HOSTED_OPENROUTER_API_KEY, fakeApiKey("openrouter", "ok"));
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("hostedModels");
});

afterEach(async () => {
  // 两份凭证时被槽引用的那份单删回 409：直接清表，再切回托管
  await runInDurableObject(stub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM model_slots");
    state.storage.sql.exec("DELETE FROM model_credentials");
  });
  expect((await call("/model-access", { method: "PUT", body: { mode: "hosted" } })).status).toBe(
    200,
  );
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  await runInDurableObject(stub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM conn_connections WHERE connection_id <> 'hl'");
    state.storage.sql.exec("DELETE FROM conn_connection_drafts");
  });
});

describe("托管：授予 no_training connector 的 bot 按 bot 粘到 OpenRouter ZDR 路由（ADR-0299 §5 第 1 条）", () => {
  it("授予 Calendar 前走 DeepSeek 直连；授予后请求走 OpenRouter，带 zdr 与 data_collection: deny", async () => {
    const bot = await createBot("Hosted");
    const probe = probeId("hosted");
    await chat(bot, `[probe:${probe}] hi`);
    expect((await mainCalls(probe)).map((request) => request.provider)).toEqual(["deepseek"]);

    await connectCalendar([bot]);
    await chat(bot, "hi again");
    const after = (await mainCalls(probe)).slice(1);
    expect(after.length).toBeGreaterThan(0);
    for (const request of after) {
      expect(request).toMatchObject({
        provider: "openrouter",
        model: "deepseek/deepseek-v4.1-flash",
        providerRouting: ZDR,
      });
    }
    const runs = await runInDurableObject(stub(), (_i, state) =>
      createOwnerStores(state.storage).runs.listByBot(bot, 5),
    );
    expect(runs[0]).toMatchObject({
      provider: "openrouter",
      modelId: "deepseek/deepseek-v4.1-flash",
    });
  });

  it("没有 Calendar 授予的 bot 照旧 DeepSeek 直连（按 bot 粘，不按所有者）", async () => {
    const granted = await createBot("Granted");
    const plain = await createBot("Plain");
    await connectCalendar([granted]);
    const probe = probeId("plain");
    await chat(plain, `[probe:${probe}] hi`);
    expect((await mainCalls(probe)).map((request) => request.provider)).toEqual(["deepseek"]);
  });

  it("KV 把 no_training 换成 DeepSeek 直连 = 非法，回落缺省 OpenRouter ZDR", async () => {
    await env.BOT_CONFIG.put(
      "hostedModels",
      JSON.stringify({ v: 1, no_training: [{ provider: "deepseek", modelId: "deepseek-flash" }] }),
    );
    const bot = await createBot("Override");
    await connectCalendar([bot]);
    const probe = probeId("kv");
    await chat(bot, `[probe:${probe}] hi`);
    expect((await mainCalls(probe))[0]).toMatchObject({
      provider: "openrouter",
      providerRouting: ZDR,
    });
  });
});

describe("BYOK（ADR-0299 §5 第 2 / 3 条）", () => {
  it("BYOK DeepSeek：Calendar tool 不进 tool 集（tool_search 名单也没有），系统提示标出当前模型用不了", async () => {
    await useModel(await addCredential("deepseek"), "deepseek-flash");
    const bot = await createBot("Byok");
    await connectCalendar([bot]);
    const probe = probeId("byok");
    await chat(bot, `[probe:${probe}] what's on my calendar?`);
    const [request] = await mainCalls(probe);
    expect(request).toBeDefined();
    expect(request!.provider).toBe("deepseek");
    expect(request!.toolsJson).not.toContain("google_calendar");
    expect(request!.messagesJson).toContain("unavailable with the current model");
  });

  it("BYOK OpenRouter 读过日程，中途换成 DeepSeek：旧日程（tool 结果与那轮回答）在请求体里换成占位", async () => {
    await useModel(await addCredential("openrouter"), "anthropic/claude-sonnet-5.5");
    const bot = await createBot("Switcher");
    await connectCalendar([bot]);
    await runInDurableObject(stub(), (_i, state) => {
      createOwnerStores(state.storage).loadedTools.apply(bot, {
        add: [GET_EVENT],
        remove: [],
      });
    });
    const probe = probeId("switch");
    await chat(
      bot,
      `[probe:${probe}] Read my standup. [tool:${GET_EVENT}@{"eventId":"standup20261114"}]`,
    );
    const reads = await mainCalls(probe);
    // OpenRouter 调用恒带两个参数；tool 结果之后那次调用里日程原文送到了这个不训练的模型
    for (const request of reads) expect(request.providerRouting).toEqual(ZDR);
    expect(reads.at(-1)!.messagesJson).toContain("Trading desk standup");

    await useModel(await addCredential("deepseek"), "deepseek-flash");
    await chat(bot, "what did it say?");
    const request = (await mainCalls(probe)).at(-1)!;
    expect(request.provider).toBe("deepseek");
    expect(request.messagesJson).not.toContain("Trading desk standup");
    expect(request.messagesJson).not.toContain("Daily sync on positions");
    expect(request.messagesJson).toContain(NO_TRAINING_WITHHELD_TEXT);
    expect(request.toolsJson).not.toContain("google_calendar");
  });

  it("security-review 回归：只读空闲时段（不打污染）的那轮回答，换成 DeepSeek 后同样换成占位", async () => {
    await useModel(await addCredential("openrouter"), "anthropic/claude-sonnet-5.5");
    const bot = await createBot("FreeBusy");
    await connectCalendar([bot]);
    await runInDurableObject(stub(), (_i, state) => {
      createOwnerStores(state.storage).loadedTools.apply(bot, {
        add: ["google_calendar__get_free_busy"],
        remove: [],
      });
    });
    const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const next = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const probe = probeId("freebusy");
    await chat(
      bot,
      `[probe:${probe}] When am I busy? [tool:google_calendar__get_free_busy@{"timeMin":"${day}T00:00:00Z","timeMax":"${next}T00:00:00Z"}]`,
    );
    const runs = await runInDurableObject(stub(), (_i, state) =>
      createOwnerStores(state.storage).runs.listByBot(bot, 5),
    );
    // 只有结构化字段：这个 Run 没有污染来源
    expect(runs[0]!.taintSources).toEqual([]);
    expect((await mainCalls(probe)).at(-1)!.messagesJson).toContain('\\"busy\\"');

    await useModel(await addCredential("deepseek"), "deepseek-flash");
    await chat(bot, "and tomorrow?");
    const request = (await mainCalls(probe)).at(-1)!;
    expect(request.provider).toBe("deepseek");
    // 所有者自己的提问照留；工具结果与那轮回答（含忙段时间）换成占位
    const modelSide = (JSON.parse(request.messagesJson) as { role: string; content: unknown }[])
      .filter((message) => message.role === "tool" || message.role === "assistant")
      .map((message) => JSON.stringify(message.content))
      .join("\n");
    expect(modelSide).not.toContain("busy");
    expect(modelSide).toContain(NO_TRAINING_WITHHELD_TEXT);
  });

  it("BYOK OpenRouter：没有 Google 授予也恒带 zdr 与 data_collection: deny（用户关不掉）", async () => {
    await useModel(await addCredential("openrouter"), "deepseek/deepseek-v4.1-flash");
    const bot = await createBot("Router");
    const probe = probeId("router");
    await chat(bot, `[probe:${probe}] hi`);
    const [request] = await mainCalls(probe);
    expect(request).toMatchObject({ provider: "openrouter", providerRouting: ZDR });
  });
});
