// 私信图片瓦片（SIGLA-2144）：缩略图走 Worker + Image Transformations；消息请求里默认模糊，点一下揭开；
// 再点整图（另取原图，仍经成员校验）。只接受 `@sigla/social` 的读模型，不认识 R2 / URL。
// 照稿还原（SIGLA-2149）：144 方块、请求态模糊 + 眼睛；查看器黑 80%、右上 Save + Close。
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLingui } from "@lingui/react/macro";
import { Download, Eye, X } from "lucide-react";

import { useDmMediaSource, type DmAttachmentItem, type DmMediaView } from "@sigla/social";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

function MediaImage({
  view,
  className,
  blurred,
  contain = false,
}: {
  readonly view: DmMediaView;
  readonly className?: string;
  readonly blurred?: boolean;
  readonly contain?: boolean;
}) {
  if (view.status === "error")
    return <div className={cn("bg-fill-2 rounded-surface", className)} aria-hidden="true" />;
  if (view.uri === null)
    return <div className={cn("bg-fill-2 rounded-surface animate-pulse", className)} />;
  return (
    <img
      src={view.uri}
      alt=""
      draggable={false}
      className={cn(
        "rounded-surface transition-[filter]",
        contain ? "object-contain" : "object-cover",
        blurred && "blur-xl",
        className,
      )}
    />
  );
}

export function DmAttachments({
  conversationId,
  messageId,
  attachments,
  blurred = false,
  alignEnd = false,
}: {
  readonly conversationId: string | null;
  /** 乐观消息没有服务端 id，用 localUri 预览。 */
  readonly messageId: string | null;
  readonly attachments: readonly DmAttachmentItem[];
  /** 收到的消息请求里，图片默认模糊（ADR-0252 §3）。 */
  readonly blurred?: boolean;
  readonly alignEnd?: boolean;
}) {
  const { t } = useLingui();
  const [revealed, setRevealed] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  if (attachments.length === 0) return null;
  const hidden = blurred && !revealed;
  return (
    <div
      className={cn("flex max-w-[80%] flex-wrap gap-1", alignEnd ? "justify-end" : "justify-start")}
    >
      {attachments.map((attachment) => (
        <DmAttachmentTile
          key={`${attachment.position}:${attachment.localUri ?? messageId ?? ""}`}
          conversationId={conversationId}
          messageId={messageId}
          attachment={attachment}
          hidden={hidden}
          onOpen={() => {
            if (hidden) setRevealed(true);
            else setViewing(attachment.position);
          }}
          label={hidden ? t`Tap to reveal photo` : t`Open photo`}
        />
      ))}
      {viewing !== null && (
        <DmImageViewer
          conversationId={conversationId}
          messageId={messageId}
          attachment={attachments.find((attachment) => attachment.position === viewing) ?? null}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}

function DmAttachmentTile({
  conversationId,
  messageId,
  attachment,
  hidden,
  label,
  onOpen,
}: {
  readonly conversationId: string | null;
  readonly messageId: string | null;
  readonly attachment: DmAttachmentItem;
  readonly hidden: boolean;
  readonly label: string;
  readonly onOpen: () => void;
}) {
  const view = useDmMediaSource({
    conversationId,
    messageId,
    position: attachment.position,
    variant: "thumb",
    localUri: attachment.localUri,
    mime: attachment.mime,
    group: attachment.group ?? null,
  });
  return (
    <Button
      type="button"
      variant="ghost"
      size="large"
      aria-label={label}
      data-testid={`dm-attachment-${attachment.position}`}
      data-hidden={hidden ? "true" : "false"}
      onClick={onOpen}
      className="relative h-auto w-auto overflow-hidden p-0"
    >
      <MediaImage view={view} blurred={hidden} className="size-36" />
      {hidden && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/30 text-white">
          <Eye className="size-5" />
        </span>
      )}
    </Button>
  );
}

function DmImageViewer({
  conversationId,
  messageId,
  attachment,
  onClose,
}: {
  readonly conversationId: string | null;
  readonly messageId: string | null;
  readonly attachment: DmAttachmentItem | null;
  readonly onClose: () => void;
}) {
  const { t } = useLingui();
  const [saved, setSaved] = useState(false);
  const view = useDmMediaSource({
    conversationId,
    messageId,
    position: attachment?.position ?? 0,
    variant: "full",
    localUri: attachment?.localUri ?? null,
    mime: attachment?.mime ?? "image/webp",
    group: attachment?.group ?? null,
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
  if (attachment === null) return null;
  const save = () => {
    if (view.uri === null || view.status !== "ready") return;
    const link = document.createElement("a");
    link.href = view.uri;
    link.download = `sigla-photo-${messageId ?? "photo"}-${attachment.position}.webp`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setSaved(true);
  };
  // Portal 到 body：virtua 的消息行带 transform，fixed 挂在里面会被那个祖先捕获成局部定位。
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t`Photo`}
      data-testid="dm-image-viewer"
      className="fixed inset-0 z-(--z-modal) flex items-center justify-center bg-black/80 p-6"
    >
      <div className="absolute top-4 right-4 flex gap-1">
        <Button
          type="button"
          variant="ghost"
          size="regular"
          iconOnly
          aria-label={t`Save photo`}
          title={t`Save photo`}
          data-testid="dm-image-save"
          disabled={view.status !== "ready"}
          className="text-white hover:bg-white/10 hover:text-white"
          onClick={save}
        >
          <Download />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="regular"
          iconOnly
          aria-label={t`Close photo`}
          title={t`Close photo`}
          className="text-white hover:bg-white/10 hover:text-white"
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
      {view.status === "error" ? (
        <div
          data-testid="dm-image-unavailable"
          aria-hidden="true"
          className="bg-fill-2 rounded-surface aspect-square w-full max-w-[720px]"
        />
      ) : view.status === "loading" || view.status === "idle" || view.uri === null ? (
        <div
          aria-busy="true"
          className="bg-fill-2 rounded-surface aspect-square w-full max-w-[720px] opacity-60"
        />
      ) : (
        <img
          src={view.uri}
          alt=""
          draggable={false}
          data-testid="dm-image-full"
          className="max-h-full max-w-full object-contain"
        />
      )}
      {saved && (
        <div
          role="status"
          data-testid="dm-image-saved"
          className="bg-popover text-body text-foreground rounded-control shadow-overlay absolute bottom-6 left-1/2 -translate-x-1/2 px-3.5 py-2"
        >
          {t`Photo saved`}
        </div>
      )}
    </div>,
    document.body,
  );
}
