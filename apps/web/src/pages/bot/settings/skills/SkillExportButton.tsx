// 导出按钮（SIGLA-2487，ADR-0307 §2）：给 `skill` 单个导出当前版本（有参考资料 `<name>.zip`，否则 `SKILL.md`），不给即全部导出
// （`sigla-skills.zip`，每 skill 一个文件夹）。文件只含版本内容，库状态不进文件；不可信 skill 照常导出。
import { useLingui } from "@lingui/react/macro";
import { Download } from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import { useExportBotSkills } from "@sigla/skills";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";

import { saveDownload } from "./skillFiles";

export function SkillExportButton({
  session,
  skill,
}: {
  readonly session: BotOwnerSession;
  readonly skill?: { readonly skillId: string; readonly name: string };
}) {
  const { t } = useLingui();
  const exporting = useExportBotSkills(session);
  return (
    <Button
      variant="secondary"
      size="small"
      leftIcon={<Download />}
      loading={exporting.isPending}
      data-testid={skill === undefined ? "bot-skills-export-all" : "bot-skill-detail-export"}
      onClick={() =>
        exporting.mutate(skill === undefined ? {} : { skill }, {
          onSuccess: (file) => saveDownload(file.blob, file.fileName),
          onError: () => toast.error(t`Couldn’t export. Check your connection and try again.`),
        })
      }
    >
      {skill === undefined ? t`Export all` : t`Export`}
    </Button>
  );
}
