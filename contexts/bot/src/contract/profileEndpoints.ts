import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import {
  profileEntryViewSchema,
  profileSnapshotSchema,
  profileWriteOutcomeSchema,
} from "./accountViews";
import { BOT_API_BASE } from "./base";

/**
 * 画像（SIGLA-1658 / SIGLA-2022）、模型凭证与模型槽（BYOK，SIGLA-1655 / SIGLA-1986，自定义端点 SIGLA-1996）、委托授权
 *（SIGLA-1827 / 1829 / 1830，ADR-0217）的端点，挂在 `/v1`。入参只描述形状；长度 / 格式 / 服务商白名单 / 签名核对由 domain 与 DO 判。
 * 凭证只写不读：响应只有 id / provider / 区域 / 末 4 位 / 状态 / 时间 / 余额。委托响应不含委托 key / DEK / 签名器。
 */

const T = "2026-11-20T00:00:00.000Z";

const ENTRY_ID = "5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e";

const REQUEST_ID = "7d8e9f0a-1b2c-4d3e-8f4a-5b6c7d8e9f0a";

const EXAMPLE_ENTRY = {
  entryId: ENTRY_ID,
  body: "Prefers BTC and ETH, low leverage.",
  source: "user",
  sourceBotId: null,
  sourceBotName: null,
  sourceRunId: null,
  sourceMessageId: null,
  revision: 1,
  createdAt: T,
  updatedAt: T,
} satisfies z.input<typeof profileEntryViewSchema>;

/** 写满（50 条或 3.5K token）422 `PROFILE_FULL`，条目不存在 404 `ENTRY_NOT_FOUND`。 */
const PROFILE_ERRORS = ["PROFILE_FULL", "ENTRY_NOT_FOUND"] as const;

const entryBody = z.object({ entry: profileEntryViewSchema });

export const profileEndpoint = defineEndpoint({
  method: "GET",
  path: `${BOT_API_BASE}/profile`,
  request: z.strictObject({}),
  response: profileSnapshotSchema,
  errors: [],
  examples: [
    { name: "one entry", request: {}, response: { entries: [EXAMPLE_ENTRY], usedPercent: 4 } },
  ],
});

export const addProfileEntryEndpoint = defineEndpoint({
  method: "POST",
  path: `${BOT_API_BASE}/profile`,
  request: z.strictObject({ body: z.string() }),
  response: entryBody,
  status: 201,
  errors: PROFILE_ERRORS,
  examples: [
    { name: "add", request: { body: EXAMPLE_ENTRY.body }, response: { entry: EXAMPLE_ENTRY } },
  ],
});

/** 撤销 bot 的一次画像写入：回撤销后的写入结果（带 `undoneAt`）。审批不在 404、条目已变 / 已撤销 409。 */
export const undoProfileEntryEndpoint = defineEndpoint({
  method: "POST",
  path: `${BOT_API_BASE}/profile/undo`,
  request: z.strictObject({ approvalId: z.string() }),
  response: z.object({ result: profileWriteOutcomeSchema }),
  errors: [
    "APPROVAL_NOT_FOUND",
    "ENTRY_NOT_FOUND",
    "ENTRY_CHANGED",
    "ALREADY_UNDONE",
    "PROFILE_FULL",
  ],
  examples: [
    {
      name: "undo an add",
      request: { approvalId: REQUEST_ID },
      response: {
        result: {
          ok: true,
          change: { kind: "added", entryId: ENTRY_ID, revision: 1, body: EXAMPLE_ENTRY.body },
          undoneAt: T,
          message: "Removed from your profile.",
        },
      },
    },
  ],
});

export const updateProfileEntryEndpoint = defineEndpoint({
  method: "PATCH",
  path: `${BOT_API_BASE}/profile/:entryId`,
  request: z.strictObject({ entryId: z.string(), body: z.string() }),
  response: entryBody,
  errors: PROFILE_ERRORS,
  examples: [
    {
      name: "edit",
      request: { entryId: ENTRY_ID, body: EXAMPLE_ENTRY.body },
      response: { entry: EXAMPLE_ENTRY },
    },
  ],
});

export const deleteProfileEntryEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${BOT_API_BASE}/profile/:entryId`,
  request: z.strictObject({ entryId: z.string() }),
  response: z.undefined(),
  status: 204,
  errors: ["ENTRY_NOT_FOUND"],
  examples: [{ name: "delete", request: { entryId: ENTRY_ID }, response: undefined }],
});
