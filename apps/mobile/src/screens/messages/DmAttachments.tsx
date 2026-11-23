// 私信图片（SIGLA-2144 mobile）：缩略图经 Worker + Image Transformations；请求态默认模糊，点一下揭开，
// 再点开全屏原图。源由共享 hook 给（原生走 expo-image 的 uri + headers，带当前会话 Bearer）。
import { useState } from "react";
import { Modal, Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { Image } from "expo-image";

import { useDmMediaSource, type DmAttachmentItem, type DmMediaView } from "@sigla/social";

import { saveDmPhotoToLibrary, type DmPhotoSaveOutcome } from "../../platform/social/dmPhotoSave";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Button, Icon, Spinner } from "../../ui";

const TILE = 144;

function MediaImage({
  view,
  hidden,
  recyclingKey,
  full = false,
}: {
  readonly view: DmMediaView;
  readonly hidden?: boolean;
  readonly recyclingKey: string;
  readonly full?: boolean;
}) {
  if (view.status === "loading")
    return (
      <View
        className="rounded-card items-center justify-center bg-fill"
        style={{ width: full ? "100%" : TILE, height: full ? "100%" : TILE }}
      >
        <Spinner />
      </View>
    );
  if (view.uri === null)
    return (
      <View
        className="rounded-card bg-fill-2"
        style={{ width: full ? "100%" : TILE, height: full ? "100%" : TILE }}
      />
    );
  return full ? (
    <Image
      source={{ uri: view.uri, headers: view.headers ?? undefined }}
      cachePolicy="memory-disk"
      recyclingKey={recyclingKey}
      contentFit="contain"
      style={{ flex: 1, width: "100%" }}
      accessibilityIgnoresInvertColors
    />
  ) : (
    <View className="rounded-card overflow-hidden" style={{ width: TILE, height: TILE }}>
      <Image
        source={{ uri: view.uri, headers: view.headers ?? undefined }}
        cachePolicy="memory-disk"
        recyclingKey={recyclingKey}
        contentFit="cover"
        blurRadius={hidden ? 28 : 0}
        style={{ width: TILE, height: TILE }}
        accessibilityIgnoresInvertColors
      />
    </View>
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
  readonly messageId: string | null;
  readonly attachments: readonly DmAttachmentItem[];
  readonly blurred?: boolean;
  readonly alignEnd?: boolean;
}) {
  const { t } = useLingui();
  const [revealed, setRevealed] = useState(false);
  const [viewing, setViewing] = useState<DmAttachmentItem | null>(null);
  if (attachments.length === 0) return null;
  const hidden = blurred && !revealed;
  return (
    <View className={`max-w-[80%] flex-row flex-wrap gap-1.5 ${alignEnd ? "justify-end" : ""}`}>
      {attachments.map((attachment) => (
        <DmAttachmentTile
          key={`${attachment.position}:${attachment.localUri ?? messageId ?? ""}`}
          conversationId={conversationId}
          messageId={messageId}
          attachment={attachment}
          hidden={hidden}
          onPress={() => {
            if (hidden) setRevealed(true);
            else setViewing(attachment);
          }}
          label={hidden ? t`Tap to reveal photo` : t`Open photo`}
        />
      ))}
      <Modal
        visible={viewing !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setViewing(null)}
      >
        <View className="flex-1 items-center justify-center bg-black p-4">
          {viewing !== null && (
            <DmImageViewer
              conversationId={conversationId}
              messageId={messageId}
              attachment={viewing}
              closeLabel={t`Close photo`}
              onClose={() => setViewing(null)}
            />
          )}
        </View>
      </Modal>
    </View>
  );
}

function DmAttachmentTile({
  conversationId,
  messageId,
  attachment,
  hidden,
  label,
  onPress,
}: {
  readonly conversationId: string | null;
  readonly messageId: string | null;
  readonly attachment: DmAttachmentItem;
  readonly hidden: boolean;
  readonly label: string;
  readonly onPress: () => void;
}) {
  const colors = useThemeColors();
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
    <Pressable
      testID={`dm-attachment-${attachment.position}`}
      accessibilityRole="imagebutton"
      accessibilityLabel={label}
      accessibilityState={{ expanded: !hidden }}
      onPress={onPress}
      className="rounded-card overflow-hidden"
    >
      <MediaImage
        view={view}
        hidden={hidden}
        recyclingKey={`${messageId ?? attachment.localUri ?? "pending"}:${attachment.position}`}
      />
      {hidden && (
        <View className="absolute inset-0 items-center justify-center bg-black/25">
          <Icon name="eye-outline" size={22} color={colors.onFill} />
        </View>
      )}
    </Pressable>
  );
}

function DmImageViewer({
  conversationId,
  messageId,
  attachment,
  closeLabel,
  onClose,
}: {
  readonly conversationId: string | null;
  readonly messageId: string | null;
  readonly attachment: DmAttachmentItem;
  readonly closeLabel: string;
  readonly onClose: () => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const [saveState, setSaveState] = useState<DmPhotoSaveOutcome | "saving" | null>(null);
  const view = useDmMediaSource({
    conversationId,
    messageId,
    position: attachment.position,
    variant: "full",
    localUri: attachment.localUri,
    mime: attachment.mime,
    group: attachment.group ?? null,
  });
  const save = () => {
    if (view.status !== "ready" || view.uri === null) return;
    setSaveState("saving");
    void saveDmPhotoToLibrary({
      uri: view.uri,
      headers: view.headers,
      messageId,
      position: attachment.position,
    }).then(setSaveState);
  };
  return (
    <View className="h-full w-full items-center justify-center">
      <View className="absolute top-12 right-4 z-10 flex-row gap-2">
        <Button
          testID="dm-image-save"
          variant="secondary"
          size="small"
          loading={saveState === "saving"}
          disabled={view.status !== "ready" || saveState === "saving"}
          leftIcon="download-outline"
          onPress={save}
        >
          {t`Save`}
        </Button>
        <Button
          testID="dm-image-close"
          variant="secondary"
          size="small"
          onPress={onClose}
          accessibilityLabel={closeLabel}
        >
          <Icon name="close" size={18} color={colors.onFill} />
        </Button>
      </View>
      <MediaImage
        view={view}
        recyclingKey={`${messageId ?? attachment.localUri ?? "full"}:${attachment.position}:full`}
        full
      />
      {saveState === "saved" && (
        <View
          testID="dm-image-saved"
          className="bg-card absolute bottom-[60px] flex-row items-center gap-2 rounded-full px-4 py-[10px]"
        >
          <Icon name="checkmark-circle" size={18} color={colors.long} />
          <Text className="text-body text-foreground">{t`Saved to Photos`}</Text>
        </View>
      )}
      {saveState === "denied" && (
        <View
          testID="dm-image-denied"
          className="bg-card absolute inset-x-4 bottom-[60px] rounded-card px-4 py-3"
        >
          <Text className="text-body text-foreground">
            {t`Allow Sigla to add photos in Settings to save this photo.`}
          </Text>
        </View>
      )}
      {saveState === "failed" && (
        <View
          testID="dm-image-save-failed"
          className="bg-card absolute inset-x-4 bottom-[60px] rounded-card px-4 py-3"
        >
          <Text className="text-body text-short">{t`Couldn’t save the photo. Try again.`}</Text>
        </View>
      )}
    </View>
  );
}
