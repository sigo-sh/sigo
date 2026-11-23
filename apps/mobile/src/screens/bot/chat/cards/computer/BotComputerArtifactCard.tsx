// 云电脑产物卡（SIGLA-2210，规格 `docs/bot/computer.md` §9.1；视觉照 Sigla Design `mobile-bot-chat-computer` 的
// Artifact image / Artifact file）：
// - 图片（png / jpg / webp / gif；svg 在导出时已栅格化为 png）：内联预览 + 文件名 / 大小 / 下载；
// - 其余（csv / json / md / txt / pdf / xlsx）：扩展名徽标 + 文件名 + 大小 + Download；
// - html 同「其余」，另加一行说明：只下载，Sigla 里永不打开（XSS）。
// 字节不在卡片里：预览与下载都经 `GET /bots/:botId/artifacts/:artifactId`（会话鉴权、R2 直回，电脑待机也能下）。
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { Image } from "expo-image";

import type { BotOwnerSession } from "@sigla/bot";
import {
  useBotArtifactBlob,
  useDownloadBotArtifact,
  type ComputerArtifactCard,
} from "@sigla/execution-target";
import { safeBN, withThousands } from "@sigla/shared-kernel";

import { artifactPreviewUri, shareArtifactBlob } from "../../../../../platform/bot/artifactFile";
import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Button, Icon, Spinner } from "../../../../../ui";

const KB = 1024;

/**
 * 文件大小（1024 进位）：B / KB / MB，走数字门面（`withThousands`）——千分位与小数点是用户偏好（ADR-0168）。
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

export interface BotComputerArtifactCardProps {
  readonly card: ComputerArtifactCard;
  /** 图片预览的 data URL（生产路径由 Connected 从 Blob 生成）。 */
  readonly imageUri?: string | null;
  readonly previewFailed?: boolean;
  readonly downloadFailed?: boolean;
  readonly downloading?: boolean;
  readonly onDownload?: () => void;
}

/** 纯展示：测试与 Connected 共用。 */
export function BotComputerArtifactCard({
  card,
  imageUri = null,
  previewFailed = false,
  downloadFailed = false,
  downloading = false,
  onDownload,
}: BotComputerArtifactCardProps) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const size = artifactSize(card.sizeBytes);
  const download = onDownload ?? (() => undefined);
  const showImage = card.preview && !previewFailed && imageUri !== null;
  return (
    <View
      testID={`bot-artifact-${card.artifactId}`}
      className="min-w-0 gap-[6px]"
      accessibilityLabel={card.name}
    >
      {showImage ? (
        <View className="overflow-hidden rounded-card bg-card">
          <View className="items-center justify-center bg-fill-3 p-[14px] pb-[10px]">
            <Image
              source={{ uri: imageUri }}
              accessible
              accessibilityLabel={card.name}
              contentFit="contain"
              cachePolicy="memory-disk"
              style={{ width: "100%", height: 180 }}
              testID="bot-artifact-image"
            />
          </View>
          <View className="min-h-[44px] flex-row items-center gap-2 border-t border-hair pl-[14px] pr-1.5">
            <Text
              numberOfLines={1}
              className="min-w-0 flex-1 text-body font-semibold text-foreground"
              testID="bot-artifact-name"
            >
              {card.name}
            </Text>
            <Text className="shrink-0 text-label text-text-3" testID="bot-artifact-size">
              {size}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t`Download`}
              disabled={downloading}
              onPress={download}
              hitSlop={8}
              className="size-9 shrink-0 items-center justify-center"
              testID="bot-artifact-download"
            >
              {downloading ? (
                <Spinner tone="neutral" />
              ) : (
                <Icon name="download-outline" size={17} color={colors.foreground} />
              )}
            </Pressable>
          </View>
        </View>
      ) : (
        <View className="flex-row items-center gap-3 rounded-card bg-card p-2 pl-3">
          <View className="size-[38px] shrink-0 items-center justify-center rounded-sm bg-fill-2">
            <Text className="font-mono-bold text-caption text-muted-foreground">
              {extensionOf(card.fileName)}
            </Text>
          </View>
          <View className="min-w-0 flex-1">
            <Text
              numberOfLines={1}
              className="text-body font-semibold text-foreground"
              testID="bot-artifact-name"
            >
              {card.name}
            </Text>
            <Text className="text-label text-text-3" testID="bot-artifact-size">
              {size}
            </Text>
          </View>
          <Button
            variant="secondary"
            size="small"
            leftIcon="download-outline"
            loading={downloading}
            onPress={download}
            testID="bot-artifact-download"
          >
            {t`Download`}
          </Button>
        </View>
      )}
      {card.mime === "text/html" && (
        <Text className="pl-0.5 text-label text-text-3" testID="bot-artifact-html-note">
          {t`HTML files download only. Sigla won’t open them.`}
        </Text>
      )}
      {card.preview && !showImage && !previewFailed && (
        <View className="flex-row items-center gap-1.5 pl-0.5">
          <Spinner tone="neutral" />
          <Text className="text-label text-text-3">{t`Loading preview…`}</Text>
        </View>
      )}
      {downloadFailed && (
        <Text accessibilityRole="alert" className="pl-0.5 text-label text-short">
          {t`Couldn’t download the file. Try again.`}
        </Text>
      )}
    </View>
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
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [conversionFailed, setConversionFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    if (!card.preview || preview.data === undefined) return;
    let cancelled = false;
    void artifactPreviewUri(preview.data)
      .then((uri) => {
        if (!cancelled) setImageUri(uri);
      })
      .catch(() => {
        if (!cancelled) setConversionFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [card.preview, preview.data]);

  return (
    <BotComputerArtifactCard
      card={card}
      imageUri={imageUri}
      previewFailed={preview.isError || conversionFailed}
      downloadFailed={download.isError || saveFailed}
      downloading={download.isPending}
      onDownload={() => {
        setSaveFailed(false);
        void download
          .mutateAsync(card.artifactId)
          .then((blob) => shareArtifactBlob(blob, card.fileName, card.mime))
          .then((outcome) => {
            if (outcome.kind !== "shared") setSaveFailed(true);
          })
          .catch(() => setSaveFailed(true));
      }}
    />
  );
}
