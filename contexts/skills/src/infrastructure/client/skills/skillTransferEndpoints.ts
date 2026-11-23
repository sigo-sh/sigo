import type { SkillDetail } from "../../../domain/skills/skillProtocol";
import { SKILL_LIBRARY_EXPORT_FILE_NAME } from "../../../domain/skills/transfer/skillExport";
import { skillPath, type SkillApiTransport } from "./skillApiTransport";

// Skill 库端点 · 导入导出（SIGLA-2486 / 2487）：粘贴或上传导入、单个 / 全部导出。

/** 一份导出文件（壳负责保存）。 */
export interface SkillExportDownload {
  readonly fileName: string;
  readonly blob: Blob;
}

/** 导入请求体：粘贴给 `text`，上传给 `file`（原文件名 + 原始字节的 base64）。 */
export type SkillImportPayload = (
  { readonly text: string } | { readonly file: { readonly name: string; readonly base64: string } }
) & {
  readonly name?: string;
  readonly overwrite?: { readonly skillId: string; readonly baseVersion: number };
};

export function skillTransferEndpoints(t: SkillApiTransport) {
  return {
    /**
     * 导入：粘贴（SIGLA-2486）或上传（SIGLA-2487）。`name` = 预览里改过的名字；`overwrite` = 覆盖同名（带 `baseVersion`）。落库停用、不可信。
     */
    importSkill: async (payload: SkillImportPayload): Promise<SkillDetail> =>
      (await t.call((client) => client.importSkillEndpoint(payload))).skill,
    /** 单个导出当前版本（SIGLA-2487）：有参考资料是 `<name>.zip`，否则 `SKILL.md`；不存在 → `skill_not_found`。 */
    exportOne: async (skillId: string, name: string): Promise<SkillExportDownload> => {
      const blob = await t.download(`${skillPath(skillId)}/export`);
      return {
        fileName: blob.type.startsWith("application/zip") ? `${name}.zip` : "SKILL.md",
        blob,
      };
    },
    /** 全部导出（SIGLA-2487）：一个 zip、每 skill 一个文件夹。 */
    exportAll: async (): Promise<SkillExportDownload> => ({
      fileName: SKILL_LIBRARY_EXPORT_FILE_NAME,
      blob: await t.download("/skills/export"),
    }),
  };
}
