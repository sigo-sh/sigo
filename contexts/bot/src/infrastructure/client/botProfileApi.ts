// `apps/bot` 的画像端点（SIGLA-1658）：`GET/POST /profile`、`PATCH/DELETE /profile/:entryId`，SIGLA-2022 起另有 `POST /profile/undo`。契约类型在 `@sigla/bot`
//（proposalProtocol.ts），线上形状由 `@sigla/bot/contract` 派生（SIG-228），这里只做失败归一：错误体恒 `{ error: "UPPER_CODE" }`，401 单列（会话失效）。
import { HTTPError } from "ky";

import type { ContractClient } from "@sigla/contract-kit/client";
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

import {
  addProfileEntryEndpoint,
  deleteProfileEntryEndpoint,
  profileEndpoint,
  undoProfileEntryEndpoint,
  updateProfileEntryEndpoint,
} from "../../contract/profileEndpoints";
import {
  PROFILE_WRITE_ERRORS,
  type ProfileEntryView,
  type ProfileSnapshot,
  type ProfileWriteError,
  type ProfileWriteOutcome,
} from "../../domain/value-objects/proposalProtocol";
import { botContractClient } from "./botContract";

export type BotProfileFailure =
  ProfileWriteError | "validation_error" | "session_invalid" | "unknown";

export class BotProfileError extends Error {
  readonly failure: BotProfileFailure;

  constructor(failure: BotProfileFailure) {
    super(`Bot profile request failed: ${failure}`);
    this.name = "BotProfileError";
    this.failure = failure;
  }
}

async function failureOf(error: unknown): Promise<BotProfileFailure> {
  if (!(error instanceof HTTPError)) return "unknown";
  if (error.response.status === 401) return "session_invalid";
  try {
    const body: unknown = await error.response.json();
    const code = isRecord(body) && typeof body["error"] === "string" ? body["error"] : "";
    const failure = code.toLowerCase();
    if (failure === "validation_error") return failure;
    return isOneOf(PROFILE_WRITE_ERRORS, failure) ? failure : "unknown";
  } catch (parseError) {
    console.warn("[Bot profile] Error body wasn’t JSON", error.response.status, parseError);
    return "unknown";
  }
}

const ENDPOINTS = {
  profileEndpoint,
  addProfileEntryEndpoint,
  updateProfileEntryEndpoint,
  deleteProfileEntryEndpoint,
  undoProfileEntryEndpoint,
} as const;

async function request<T>(
  origin: string,
  accessToken: string,
  run: (client: ContractClient<typeof ENDPOINTS>) => Promise<T>,
): Promise<T> {
  try {
    return await run(botContractClient(origin, accessToken, ENDPOINTS));
  } catch (error) {
    throw new BotProfileError(await failureOf(error));
  }
}

/** 撤销的结果只认写成了、带 `undoneAt` 的形状。 */
function undone(result: ProfileWriteOutcome): ProfileWriteOutcome {
  if (!result.ok || result.undoneAt === null) throw new BotProfileError("unknown");
  return result;
}

export function createBotProfileApi(origin: string, accessToken: string) {
  return {
    /** 在效条目按 `updated_at` 先后 + 已用 %。 */
    list: (): Promise<ProfileSnapshot> =>
      request(origin, accessToken, (client) => client.profileEndpoint()),
    add: async (body: string): Promise<ProfileEntryView> =>
      (await request(origin, accessToken, (client) => client.addProfileEntryEndpoint({ body })))
        .entry,
    update: async (entryId: string, body: string): Promise<ProfileEntryView> =>
      (
        await request(origin, accessToken, (client) =>
          client.updateProfileEntryEndpoint({ entryId, body }),
        )
      ).entry,
    remove: async (entryId: string) => {
      await request(origin, accessToken, (client) =>
        client.deleteProfileEntryEndpoint({ entryId }),
      );
    },
    /** 撤销 bot 的一次画像写入（按那张审批）。 */
    undo: async (approvalId: string) =>
      undone(
        (
          await request(origin, accessToken, (client) =>
            client.undoProfileEntryEndpoint({ approvalId }),
          )
        ).result,
      ),
  };
}

export type BotProfileApi = ReturnType<typeof createBotProfileApi>;
