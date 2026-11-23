import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { API_BASE } from "./base";
import { computerSettingsViewSchema } from "./computerViews";

/** 云电脑状态 + 最近一次重置（SIGLA-2206）。 */
export const computerEndpoint = defineEndpoint({
  method: "GET",
  path: `${API_BASE}/computer`,
  request: z.strictObject({}),
  response: computerSettingsViewSchema,
  errors: [],
  examples: [
    {
      name: "idle",
      request: {},
      response: { status: "idle", lastResetAt: null, lastResetBy: null, bannedAt: null },
    },
  ],
});

/** 销毁实例、删 snapshot 与工作区备份 / 上传暂存，产物保留；在跑的命令回 `computer_reset`，Run 不中止。 */
export const resetComputerEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/computer/reset`,
  request: z.strictObject({}),
  response: z.undefined(),
  status: 204,
  errors: [],
  examples: [{ name: "reset", request: {}, response: undefined }],
});
