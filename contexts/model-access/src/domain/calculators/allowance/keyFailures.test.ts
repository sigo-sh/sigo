import { describe, expect, it } from "vitest";

import { chatKeyFailure, type KeyFailure, type ModelProvider } from "@sigla/agent-tooling";

import type { ModelCredential, ModelSlots } from "../../entities/modelCredential";
import { providerTopUpUrl } from "../../value-objects/model/modelCatalog";
import { botKeyFailure, keyFailuresOf } from "./keyFailures";

const SINCE = "2026-11-06T10:42:00.000Z";

function credential(
  id: string,
  provider: ModelProvider,
  status: ModelCredential["status"] = "ok",
  region: ModelCredential["region"] = null,
): Pick<ModelCredential, "id" | "provider" | "region" | "status" | "statusChangedAt" | "endpoint"> {
  return { id, provider, region, status, statusChangedAt: SINCE, endpoint: null };
}

/** 对话槽走 anthropic，巡检槽走 deepseek（两把 key）。 */
const SPLIT: ModelSlots = {
  chat: { credentialId: "a", modelId: "claude" },
  check: { credentialId: "d", modelId: "deepseek-flash" },
};
/** 两个槽走同一把 key。 */
const SHARED: ModelSlots = {
  chat: { credentialId: "d", modelId: "deepseek-pro" },
  check: { credentialId: "d", modelId: "deepseek-flash" },
};

const ROUTINES = [
  { botId: "brief", modelSlot: "chat", enabled: true },
  { botId: "risk", modelSlot: "check", enabled: true },
  { botId: "risk", modelSlot: "check", enabled: true },
  { botId: "desk", modelSlot: "check", enabled: false },
] as const;

describe("keyFailuresOf：按槽判定失效范围（ADR-0241 §2）", () => {
  it("只有巡检槽的 key 失效：只暂停走巡检槽且开着的 Routine", () => {
    expect(
      keyFailuresOf({
        credentials: [credential("a", "anthropic"), credential("d", "deepseek", "invalid_key")],
        slots: SPLIT,
        routines: ROUTINES,
      }),
    ).toEqual([
      {
        credentialId: "d",
        provider: "deepseek",
        endpointName: null,
        region: null,
        reason: "invalid_key",
        since: SINCE,
        chat: false,
        check: true,
        pausedRoutines: 2,
        pausedBotIds: ["risk"],
      },
    ]);
  });

  it("自定义端点的失效带端点名（文案点名用）", () => {
    const [failure] = keyFailuresOf({
      credentials: [
        {
          ...credential("a", "custom", "invalid_key"),
          endpoint: { name: "My LLM", baseUrl: "https://llm.example.com/v1", models: ["m"] },
        },
      ],
      slots: {
        chat: { credentialId: "a", modelId: "m" },
        check: { credentialId: "a", modelId: "m" },
      },
      routines: [],
    });
    expect(failure).toMatchObject({ provider: "custom", endpointName: "My LLM", region: null });
  });

  it("只有对话槽的 key 失效：对话暂停，走巡检槽的 Routine 不算在内", () => {
    expect(
      keyFailuresOf({
        credentials: [credential("a", "anthropic", "out_of_credit"), credential("d", "deepseek")],
        slots: SPLIT,
        routines: ROUTINES,
      }),
    ).toEqual([
      {
        credentialId: "a",
        provider: "anthropic",
        endpointName: null,
        region: null,
        reason: "out_of_credit",
        since: SINCE,
        chat: true,
        check: false,
        pausedRoutines: 1,
        pausedBotIds: ["brief"],
      },
    ]);
  });

  it("两个槽各自的 key 同时失效：一把一条，对话那条在前", () => {
    const failures = keyFailuresOf({
      credentials: [
        credential("d", "deepseek", "invalid_key"),
        credential("a", "anthropic", "invalid_key"),
      ],
      slots: SPLIT,
      routines: ROUTINES,
    });
    expect(failures.map((failure) => [failure.provider, failure.pausedRoutines])).toEqual([
      ["anthropic", 1],
      ["deepseek", 2],
    ]);
  });

  it("两个槽共用的 key 失效：一条，两个槽都算，开着的 Routine 全暂停", () => {
    const [failure, ...rest] = keyFailuresOf({
      credentials: [credential("d", "deepseek", "invalid_key")],
      slots: SHARED,
      routines: ROUTINES,
    });
    expect(rest).toEqual([]);
    expect(failure).toMatchObject({ chat: true, check: true, pausedRoutines: 3 });
    expect(failure?.pausedBotIds).toEqual(["brief", "risk"]);
  });

  it("没被任何槽引用的 key 失效不算；都正常 → 空", () => {
    expect(
      keyFailuresOf({
        credentials: [
          credential("a", "anthropic"),
          credential("d", "deepseek"),
          credential("o", "openrouter", "invalid_key"),
        ],
        slots: SPLIT,
        routines: ROUTINES,
      }),
    ).toEqual([]);
    expect(keyFailuresOf({ credentials: [], slots: null, routines: [] })).toEqual([]);
  });

  it("修好即恢复：状态回 ok 后不再有失效（不改写 Routine）", () => {
    const input = { slots: SPLIT, routines: ROUTINES };
    const broken = [credential("a", "anthropic"), credential("d", "deepseek", "invalid_key")];
    expect(keyFailuresOf({ ...input, credentials: broken })).toHaveLength(1);
    const fixed = [credential("a", "anthropic"), credential("d", "deepseek")];
    expect(keyFailuresOf({ ...input, credentials: fixed })).toEqual([]);
  });
});

describe("keyFailuresOf：带凭证存的区域（SIGLA-1995）", () => {
  it("失效带上凭证的 region，充值页按它选（中国区 Kimi → platform.kimi.com，没记下 → 国际区）", () => {
    const slots: ModelSlots = {
      chat: { credentialId: "k", modelId: "kimi-k3.1-pro" },
      check: { credentialId: "k", modelId: "kimi-k3.1-pro" },
    };
    const [cn] = keyFailuresOf({
      credentials: [credential("k", "kimi", "out_of_credit", "cn")],
      slots,
      routines: [],
    });
    expect(cn?.region).toBe("cn");
    expect(providerTopUpUrl("kimi", cn?.region ?? null)).toBe("https://platform.kimi.com");

    const [unknown] = keyFailuresOf({
      credentials: [credential("k", "kimi", "out_of_credit", null)],
      slots,
      routines: [],
    });
    expect(unknown?.region).toBeNull();
    expect(providerTopUpUrl("kimi", unknown?.region ?? null)).toBe("https://platform.kimi.ai");
  });
});

describe("读失效：对话与 bot 行", () => {
  const check: KeyFailure = {
    credentialId: "d",
    provider: "deepseek",
    endpointName: null,
    region: null,
    reason: "invalid_key",
    since: SINCE,
    chat: false,
    check: true,
    pausedRoutines: 2,
    pausedBotIds: ["risk"],
  };
  const chat: KeyFailure = {
    ...check,
    credentialId: "a",
    provider: "anthropic",
    chat: true,
    check: false,
    pausedRoutines: 1,
    pausedBotIds: ["brief"],
  };

  it("chatKeyFailure 只认对话槽", () => {
    expect(chatKeyFailure([check])).toBeNull();
    expect(chatKeyFailure([chat, check])).toBe(chat);
  });

  it("botKeyFailure：巡检槽失效只点名用到它的 bot；对话槽失效每个 bot 都停", () => {
    expect(botKeyFailure([check], "risk")).toBe(check);
    expect(botKeyFailure([check], "brief")).toBeNull();
    expect(botKeyFailure([chat], "desk")).toBe(chat);
    expect(botKeyFailure([check, chat], "risk")).toBe(chat);
    expect(botKeyFailure(null, "risk")).toBeNull();
  });
});
