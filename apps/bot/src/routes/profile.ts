import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import {
  addProfileEntryEndpoint,
  deleteProfileEntryEndpoint,
  profileEndpoint,
  undoProfileEntryEndpoint,
  updateProfileEntryEndpoint,
} from "@sigla/bot/contract";
import {
  ProfileEntryRequestSchema,
  ProfileUndoRequestSchema,
  type ProfileWriteResult,
} from "@sigla/bot/server";
import { mountEndpoint } from "@sigla/contract-kit/hono";

import type { BotEnv } from "../app";
import { domainInput, HttpError } from "../http";
import { open, ownerStub } from "./session";

// 所有者画像（SIGLA-1658）：用户手动增删改，一律 `source='user'`。bot 的写入经 `save_profile_entry` / `retire_profile_entry`
// （当场写或确认卡，SIGLA-2022），这里另有撤销 bot 的一次写入。
// 失败体恒 `{ error }`：写满（50 条或 3.5K token）`PROFILE_FULL`（422）、条目不存在 `ENTRY_NOT_FOUND`（404）；撤销另有
// `APPROVAL_NOT_FOUND`（404）、`ENTRY_CHANGED` / `ALREADY_UNDONE`（409）。

const ENTRY_ID_PATTERN = /^[0-9a-f-]{36}$/;

const UNDO_FAILURE_STATUS = {
  approval_not_found: 404,
  entry_not_found: 404,
  entry_changed: 409,
  already_undone: 409,
  profile_full: 422,
} as const;

function entryIdOf(entryId: string): string {
  if (!ENTRY_ID_PATTERN.test(entryId)) throw new HTTPException(404, { message: "ENTRY_NOT_FOUND" });
  return entryId;
}

function entryOf(result: ProfileWriteResult) {
  if (result.ok) return { entry: result.entry };
  if (result.error === "entry_not_found")
    throw new HTTPException(404, { message: "ENTRY_NOT_FOUND" });
  throw new HttpError(422, "PROFILE_FULL");
}

export const profileRoutes = new Hono<BotEnv>();

/** 在效条目按 `updated_at` 先后 + 已用 %。 */
mountEndpoint(
  profileRoutes,
  profileEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    return stub.profile().listProfile(owner);
  },
  open,
);

mountEndpoint(
  profileRoutes,
  addProfileEntryEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    const { body } = domainInput(ProfileEntryRequestSchema, input);
    return entryOf(await stub.profile().addProfileEntry(owner, body));
  },
  open,
);

/** 撤销后的画像写入结果（带 `undoneAt`）。 */
mountEndpoint(
  profileRoutes,
  undoProfileEntryEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    const { approvalId } = domainInput(ProfileUndoRequestSchema, input);
    const result = await stub.profile().undoProfileEntry(owner, approvalId);
    if (result.ok) return { result: result.result };
    throw new HttpError(UNDO_FAILURE_STATUS[result.error], result.error.toUpperCase());
  },
  open,
);

mountEndpoint(
  profileRoutes,
  updateProfileEntryEndpoint,
  async ({ entryId, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = entryIdOf(entryId);
    const { body } = domainInput(ProfileEntryRequestSchema, input);
    return entryOf(await stub.profile().updateProfileEntry(owner, id, body));
  },
  open,
);

mountEndpoint(
  profileRoutes,
  deleteProfileEntryEndpoint,
  async ({ entryId }, c) => {
    const { owner, stub } = ownerStub(c);
    if (!(await stub.profile().deleteProfileEntry(owner, entryIdOf(entryId))))
      throw new HTTPException(404, { message: "ENTRY_NOT_FOUND" });
    return undefined;
  },
  open,
);
