import ky, { HTTPError } from "ky";

import type { ContractClient } from "@sigla/contract-kit/client";
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

import { API_BASE } from "../../../contract/base";
import {
  addOfficialSkillEndpoint,
  copyOfficialSkillEndpoint,
  createSkillEndpoint,
  deleteSkillEndpoint,
  importSkillEndpoint,
  officialSkillEndpoint,
  officialSkillStateEndpoint,
  previewSkillRevocationEndpoint,
  removeOfficialSkillEndpoint,
  restoreSkillEndpoint,
  revokeSkillsEndpoint,
  skillActivityEndpoint,
  skillEndpoint,
  skillsEndpoint,
  skillSettingsEndpoint,
  skillStateEndpoint,
  skillVersionEndpoint,
  skillVersionsEndpoint,
  undoSkillWriteEndpoint,
  updateSkillEndpoint,
} from "../../../contract/skillEndpoints";
import { skillRevocationPreviewSchema } from "../../../contract/skillViews";
import { SKILL_WRITE_ERRORS } from "../../../domain/skills/skillProtocol";
import type { SkillUploadIssue } from "../../../domain/skills/transfer/skillUpload";
import { botContractClient } from "../botContract";
import { BotSkillError, SKILL_STATE_FAILURES } from "./botSkillError";
import { decodeCurrent, decodeFindings, decodeIssues, decodeQuota } from "./skillWireDecoders";

// Skill 库端点的请求与失败归一（SIGLA-2480）：线上形状由 `@sigla/bot/contract` 派生（SIG-228），ky、15 s 超时、不重试；错误体解成
// `BotSkillError`（含冲突的当前版本、配额、扫描命中、导入硬拒原因、撤销的新预览）。

async function errorOf(error: unknown): Promise<BotSkillError> {
  if (!(error instanceof HTTPError)) return new BotSkillError("unknown");
  if (error.response.status === 401) return new BotSkillError("session_invalid");
  try {
    const body: unknown = await error.response.json();
    if (!isRecord(body) || typeof body["error"] !== "string") return new BotSkillError("unknown");
    const failure = body["error"].toLowerCase();
    if (failure === "validation_error") return new BotSkillError(failure);
    if (failure === "revocation_changed") {
      const preview = skillRevocationPreviewSchema.safeParse(body["preview"]);
      return new BotSkillError(failure, preview.success ? { revocationPreview: preview.data } : {});
    }
    if (isOneOf(SKILL_STATE_FAILURES, failure)) return new BotSkillError(failure);
    if (!isOneOf(SKILL_WRITE_ERRORS, failure)) return new BotSkillError("unknown");
    const quota = decodeQuota(body["quota"]);
    const current = failure === "skill_changed" ? decodeCurrent(body["skill"]) : null;
    return new BotSkillError(failure, {
      issues: decodeIssues(body["issues"]),
      ...(typeof body["currentVersion"] === "number"
        ? { currentVersion: body["currentVersion"] }
        : {}),
      ...(current === null ? {} : { current }),
      ...(quota === null ? {} : { quota }),
      findings: decodeFindings(body["findings"]),
      ...(isOneOf(SKILL_IMPORT_ISSUES, body["issue"]) ? { importIssue: body["issue"] } : {}),
      ...(typeof body["suggestedName"] === "string"
        ? { suggestedName: body["suggestedName"] }
        : {}),
    });
  } catch (parseError) {
    console.warn("[Bot skills] Error body wasn’t JSON", error.response.status, parseError);
    return new BotSkillError("unknown");
  }
}

const SKILL_IMPORT_ISSUES = [
  "contains_nul",
  "invalid_utf8",
  "too_large",
  "missing_frontmatter",
  "frontmatter_too_large",
  "frontmatter_invalid",
  "not_a_zip",
  "too_many_entries",
  "unsafe_path",
  "symlink",
  "encrypted",
  "unsupported_compression",
  "compression_ratio",
  "duplicate_entry",
  "corrupt",
  "unsupported_file",
  "missing_skill_md",
] as const satisfies readonly SkillUploadIssue[];

const TIMEOUT_MS = 15_000;

const ENDPOINTS = {
  skillsEndpoint,
  createSkillEndpoint,
  importSkillEndpoint,
  skillSettingsEndpoint,
  undoSkillWriteEndpoint,
  previewSkillRevocationEndpoint,
  revokeSkillsEndpoint,
  officialSkillEndpoint,
  addOfficialSkillEndpoint,
  removeOfficialSkillEndpoint,
  officialSkillStateEndpoint,
  copyOfficialSkillEndpoint,
  skillActivityEndpoint,
  skillEndpoint,
  updateSkillEndpoint,
  deleteSkillEndpoint,
  skillVersionsEndpoint,
  restoreSkillEndpoint,
  skillVersionEndpoint,
  skillStateEndpoint,
} as const;

export type SkillContractClient = ContractClient<typeof ENDPOINTS>;

export async function call<T>(
  origin: string,
  accessToken: string,
  run: (client: SkillContractClient) => Promise<T>,
): Promise<T> {
  try {
    return await run(botContractClient(origin, accessToken, ENDPOINTS, TIMEOUT_MS));
  } catch (error) {
    throw await errorOf(error);
  }
}

/** 导出下载（SIGLA-2487）：成功体是文件本身。文件名不读 `content-disposition`（跨源要额外暴露），按内容类型推：zip → `<name>.zip`。 */
export async function download(origin: string, accessToken: string, path: string): Promise<Blob> {
  try {
    const response = await ky(`${origin}${API_BASE}${path}`, {
      method: "get",
      headers: { authorization: `Bearer ${accessToken}` },
      timeout: TIMEOUT_MS,
      retry: 0,
    });
    return await response.blob();
  } catch (error) {
    throw await errorOf(error);
  }
}

/** 绑定了 origin 与会话 token 的请求器：各资源的端点工厂共用。导出是字节端点（豁免契约），单走 `download`。 */
export interface SkillApiTransport {
  readonly call: <T>(run: (client: SkillContractClient) => Promise<T>) => Promise<T>;
  readonly download: (path: string) => Promise<Blob>;
}

export function skillApiTransport(origin: string, accessToken: string): SkillApiTransport {
  return {
    call: (run) => call(origin, accessToken, run),
    download: (path) => download(origin, accessToken, path),
  };
}

export const skillPath = (skillId: string) => `/skills/${encodeURIComponent(skillId)}`;
