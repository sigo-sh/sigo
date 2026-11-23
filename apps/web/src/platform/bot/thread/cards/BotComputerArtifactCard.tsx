// 云电脑产物卡（SIGLA-2203，规格 `docs/bot/computer.md` §9.1；视觉照 Sigla Design `web-bot-computer-cards` 的 Artifact image /
// Artifact file）：解码在 `@sigla/bot` 的 `threadCardsOf`，这里只格式化。
// - 图片（png / jpg / webp / gif；svg 在导出时已栅格化为 png）：内联预览 + 文件名 / 大小 / 下载；
// - 其余（csv / json / md / txt / pdf / xlsx）：扩展名徽标 + 文件名 + 大小 + Download；
// - html 同「其余」，另加一行说明：只下载，Sigla 里永不打开（XSS）。
// 字节不在卡片里：预览与下载都经 `GET /bots/:botId/artifacts/:artifactId`（会话鉴权、R2 直回，电脑待机也能下）。
import { useEffect, useRef } from "react";
import { useLingui } from "@lingui/react/macro";
import { Download } from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import {
  useBotArtifactBlob,
  useDownloadBotArtifact,
  type ComputerArtifactCard,
} from "@sigla/execution-target";
import { safeBN, withThousands } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { Spinner } from "@sigla/uikit/ui/spinner";

const KB = 1024;

/**
 * 文件大小（1024 进位）：B / KB / MB，走数字门面（`withThousands`）——千分位与小数点是用户偏好（ADR-0168），
 * 这里只给 canonical 串。0 也显示 `0 B`。
 */
function artifactSize(bytes: number): string {
  const size = safeBN(bytes);
  if (bytes < KB) return `${withThousands(size.toFixed())} B`;
  if (bytes < KB * KB) return `${withThousands(size.div(KB).decimalPlaces(0).toFixed())} KB`;
  return `${withThousands(
    size
      .div(KB * KB)
      .decimalPlaces(1)
      .toFixed(),
  )} MB`;
}

/** 扩展名徽标（取自下载文件名，`title` 改名不影响）。 */
function extensionOf(fileName: string): string {
  const at = fileName.lastIndexOf(".");
  return at > 0 ? fileName.slice(at + 1).toUpperCase() : "FILE";
}

/** 点下载：取字节 → 造临时链接触发保存（object URL 推到下一个任务再撤销，Firefox / Safari 才不会掐掉下载）。 */
function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

const NO_IMAGE: string | null = null;

export interface BotComputerArtifactCardProps {
  readonly card: ComputerArtifactCard;
  /** 图片预览的 object URL（测试 / 静态预览用）；生产走 `imageBlob`。 */
  readonly imageUrl?: string | null;
  /** 图片预览的字节（生产路径）：object URL 由 {@link BlobImage} 在挂载时建、卸载时撤。 */
  readonly imageBlob?: Blob;
  readonly previewFailed?: boolean;
  readonly downloadFailed?: boolean;
  readonly downloading?: boolean;
  readonly onDownload?: () => void;
}

/** 纯展示：测试与 mobile 对齐都用它（取字节在 {@link BotComputerArtifactCardConnected}）。 */
export function BotComputerArtifactCard({
  card,
  imageUrl = NO_IMAGE,
  imageBlob,
  previewFailed = false,
  downloadFailed = false,
  downloading = false,
  onDownload,
}: BotComputerArtifactCardProps) {
  const { t } = useLingui();
  const size = artifactSize(card.sizeBytes);
  const download = onDownload ?? (() => undefined);
  const showImage =
    card.preview && !previewFailed && (imageBlob !== undefined || imageUrl !== null);
  return (
    <div
      data-testid={`bot-artifact-${card.artifactId}`}
      data-kind={card.preview ? "image" : "file"}
      className="flex min-w-0 flex-col gap-1.5"
    >
      {showImage ? (
        <figure className="ring-border rounded-container m-0 flex min-w-0 flex-col overflow-hidden ring-1">
          <div className="bg-fill-3 flex min-w-0 items-center justify-center p-3.5 pb-2.5">
            {imageBlob !== undefined ? (
              <BlobImage blob={imageBlob} alt={card.name} />
            ) : (
              <img
                src={imageUrl ?? undefined}
                alt={card.name}
                data-testid="bot-artifact-image"
                className="block h-auto max-h-[360px] w-full object-contain"
              />
            )}
          </div>
          <figcaption className="border-border text-label flex min-h-9 items-center gap-2 border-t py-1.5 pr-1.5 pl-3">
            <span className="min-w-0 flex-1 truncate font-medium" data-testid="bot-artifact-name">
              {card.name}
            </span>
            <span className="text-text-3 shrink-0" data-testid="bot-artifact-size">
              {size}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="small"
              iconOnly
              aria-label={t`Download`}
              title={t`Download`}
              data-testid="bot-artifact-download"
              disabled={downloading}
              onClick={download}
              className="text-muted-foreground shrink-0"
            >
              {downloading ? <Spinner /> : <Download aria-hidden="true" />}
            </Button>
          </figcaption>
        </figure>
      ) : (
        <div className="bg-fill-2 rounded-container flex min-w-0 items-center gap-2.5 p-2">
          <span
            aria-hidden="true"
            className="bg-fill text-muted-foreground font-code text-caption rounded-control flex size-9 shrink-0 items-center justify-center font-semibold"
          >
            {extensionOf(card.fileName)}
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span
              className="text-body truncate font-medium"
              data-testid="bot-artifact-name"
              title={card.name}
            >
              {card.name}
            </span>
            <span className="text-muted-foreground text-caption" data-testid="bot-artifact-size">
              {size}
            </span>
          </span>
          <Button
            type="button"
            variant="secondary"
            size="small"
            leftIcon={downloading ? undefined : <Download />}
            loading={downloading}
            aria-label={t`Download`}
            data-testid="bot-artifact-download"
            onClick={download}
          >
            {t`Download`}
          </Button>
        </div>
      )}{" "}
      {card.mime === "text/html" && (
        <span className="text-text-3 text-caption pl-0.5" data-testid="bot-artifact-html-note">
          {t`HTML files download only. Sigla won’t open them.`}
        </span>
      )}
      {card.preview && !showImage && !previewFailed && (
        <span className="text-text-3 text-caption flex items-center gap-1.5 pl-0.5">
          <Spinner className="size-3" aria-hidden="true" />
          {t`Loading preview…`}
        </span>
      )}
      {downloadFailed && (
        <span role="alert" className="text-short text-caption pl-0.5">
          {t`Couldn’t download the file. Try again.`}
        </span>
      )}
    </div>
  );
}

/**
 * Blob → `<img>`：URL 在 effect 里创建并直接写到 DOM、卸载时撤销。不用 state 存 URL——React StrictMode 会在开发期
 * 模拟一次卸载（cleanup 撤销 URL）+ 重新挂载，state 里留住的那个 URL 就永久失效（实测预览变 alt 文本 + `ERR_FILE_NOT_FOUND`）。
 */
function BlobImage({ blob, alt }: { blob: Blob; alt: string }) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(blob);
    if (ref.current !== null) ref.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return (
    <img
      ref={ref}
      alt={alt}
      data-testid="bot-artifact-image"
      className="block h-auto max-h-[360px] w-full object-contain"
    />
  );
}

/**
 * 线程里的产物卡：图片拉一次字节做预览，下载点一次取一次；取不到（产物已随 bot 删除 / 会话失效）退回文件行。
 */
export function BotComputerArtifactCardConnected({
  card,
  session,
  botId,
}: {
  readonly card: ComputerArtifactCard;
  readonly session: BotOwnerSession;
  readonly botId: string;
}) {
  const preview = useBotArtifactBlob(session, botId, card.artifactId, card.preview);
  const download = useDownloadBotArtifact(session, botId);
  const common = {
    card,
    downloadFailed: download.isError,
    downloading: download.isPending,
    onDownload: () => {
      void download
        .mutateAsync(card.artifactId)
        .then((blob) => saveBlob(blob, card.fileName))
        .catch(() => undefined);
    },
  } as const;
  if (card.preview && preview.data !== undefined && !preview.isError) {
    return <BotComputerArtifactCard {...common} imageBlob={preview.data} />;
  }
  return <BotComputerArtifactCard {...common} imageUrl={null} previewFailed={preview.isError} />;
}
