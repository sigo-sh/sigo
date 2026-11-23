// 导入对话框里的上传区（SIGLA-2487，ADR-0307 §2 / §11）：选文件或把 `.md` / `.zip` / `.skill` 拖进来；选中后显示文件名与移除。读文件与解析
// 由调用方做（`readSkillUpload` / `parseSkillUpload`）。
import { useRef, useState, type DragEvent } from "react";
import { useLingui } from "@lingui/react/macro";
import { FileUp, X } from "lucide-react";

import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";
import { Input } from "@sigla/uikit/ui/input";

import {
  droppedFile,
  isFileDrag,
  SKILL_UPLOAD_ACCEPT,
  type SkillUploadSource,
} from "../skillFiles";

export function SkillUploadDropZone({
  upload,
  onFile,
  onRemove,
}: {
  readonly upload: SkillUploadSource | null;
  readonly onFile: (file: File) => void;
  readonly onRemove: () => void;
}) {
  const { t } = useLingui();
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    setDragging(true);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    setDragging(false);
    const file = droppedFile(event.dataTransfer);
    if (file !== null) onFile(file);
  };

  return (
    <div
      className={cn(
        "rounded-container flex flex-col items-center gap-2 border border-dashed p-4 text-center",
        dragging ? "border-primary bg-muted" : "border-border",
      )}
      role="region"
      aria-label={t`Upload a skill file`}
      data-testid="bot-skill-import-drop"
      onDragOver={onDragOver}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <Input
        ref={fileInput}
        type="file"
        accept={SKILL_UPLOAD_ACCEPT}
        className="hidden"
        data-testid="bot-skill-import-file"
        onChange={(event) => {
          const file = event.target.files?.item(0) ?? null;
          // 同一文件再选一次也要触发 change
          event.target.value = "";
          if (file !== null) onFile(file);
        }}
      />
      {upload === null ? (
        <>
          <span className="text-muted-foreground text-label">
            {t`Drop a .md, .zip or .skill file here`}
          </span>
          <Button
            variant="secondary"
            size="small"
            leftIcon={<FileUp />}
            data-testid="bot-skill-import-choose"
            onClick={() => fileInput.current?.click()}
          >
            {t`Choose file`}
          </Button>
        </>
      ) : (
        <div className="flex items-center gap-2" data-testid="bot-skill-import-upload">
          <code className="text-label">{upload.name}</code>
          <Button
            variant="ghost"
            size="small"
            iconOnly
            aria-label={t`Remove file`}
            data-testid="bot-skill-import-remove-file"
            onClick={onRemove}
          >
            <X />
          </Button>
        </div>
      )}
    </div>
  );
}
