// 输入栏的待发送图片（SIGLA-2144 私信；SIGLA-2294 群聊复用）：系统相册多选 → 原生压缩去元数据 → 上传拿票据 →
// 输入栏上方预览，发送时票据随消息带走。上传端口由调用方给（私信 / 群各自的会话与频道）。
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { Image } from "expo-image";

import type { DmOutgoingAttachment, GroupImageUploadRejected } from "@sigla/social";
import { DM_MAX_IMAGES } from "@sigla/social/shell";

import { notify } from "../../platform/feedback/feedback";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon, Spinner } from "../../ui";
import { pickDmImages, type PickedDmImage } from "./pickDmImages";

/** 已上传、还没随消息发出去的图片；localUri 只给气泡预览。 */
export interface PendingDmImage extends DmOutgoingAttachment {
  readonly localUri: string;
}

export interface DmImageDraft {
  readonly images: readonly PendingDmImage[];
  readonly uploading: boolean;
  readonly full: boolean;
  readonly add: () => Promise<void>;
  readonly remove: (token: string) => void;
  readonly clear: () => void;
}

export function useDmImageDraft(
  upload: (image: PickedDmImage) => Promise<string | null | GroupImageUploadRejected>,
  enabled: boolean,
  /** 群图片被 CSAM 闸拒收（SIGLA-2328）：不报通用上传失败，交给页面在线程里落失败行。 */
  onRejected?: (preview: Omit<PendingDmImage, "token">) => void,
): DmImageDraft {
  const { t } = useLingui();
  const [images, setImages] = useState<readonly PendingDmImage[]>([]);
  const [uploading, setUploading] = useState(false);

  const add = async () => {
    if (!enabled || uploading) return;
    const remaining = DM_MAX_IMAGES - images.length;
    if (remaining <= 0) {
      notify(t`Up to 4 photos per message.`, "error");
      return;
    }
    const picked = await pickDmImages(remaining);
    if (picked.kind === "canceled") return;
    if (picked.kind === "tooLarge") {
      notify(t`Each photo must be 2 MB or smaller.`, "error");
      return;
    }
    if (picked.kind === "failed") {
      notify(t`Couldn’t prepare the photo. Try a different image.`, "error");
      return;
    }
    setUploading(true);
    // 用 Promise.finally 而不是 try/finally：React Compiler 不能降级无 catch 的 try。
    const results = await Promise.all(
      picked.images.map(async (image): Promise<PendingDmImage | null> => {
        const token = await upload(image);
        // 群图片被拒收（标记对象，唯一的非字符串结果）。
        if (typeof token === "object" && token !== null) {
          onRejected?.({
            mime: image.mime,
            width: image.width,
            height: image.height,
            localUri: image.localUri,
          });
          return null;
        }
        if (token === null) {
          notify(t`Couldn’t upload the photo. Try again.`, "error");
          return null;
        }
        return {
          token,
          mime: image.mime,
          width: image.width,
          height: image.height,
          localUri: image.localUri,
        };
      }),
    ).finally(() => setUploading(false));
    const next = results.filter((image): image is PendingDmImage => image !== null);
    if (next.length > 0) setImages((current) => [...current, ...next].slice(0, DM_MAX_IMAGES));
  };

  return {
    images,
    uploading,
    full: images.length >= DM_MAX_IMAGES,
    add,
    remove: (token) => setImages((current) => current.filter((image) => image.token !== token)),
    clear: () => setImages([]),
  };
}

/** 输入栏上方一行：「添加图片」按钮 + 待发送缩略图（可逐张移除）+ 上传中。 */
export function DmImageDraftRow({ draft }: { readonly draft: DmImageDraft }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const disabled = draft.uploading || draft.full;
  return (
    <View className="mx-gutter mb-2 flex-row flex-wrap items-center gap-2">
      <Pressable
        testID="dm-attach-image"
        accessibilityRole="button"
        accessibilityLabel={t`Add photos`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => void draft.add()}
        className="h-9 w-9 items-center justify-center rounded-full bg-fill-2 active:opacity-60"
      >
        <Icon name="add-circle-outline" size={20} color={colors.info} />
      </Pressable>
      {draft.images.map((image) => (
        <View key={image.token} className="relative">
          <View className="rounded-md overflow-hidden">
            <Image
              source={{ uri: image.localUri }}
              cachePolicy="memory-disk"
              recyclingKey={image.token}
              contentFit="cover"
              style={{ width: 40, height: 40 }}
              testID="dm-pending-image"
            />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t`Remove photo`}
            onPress={() => draft.remove(image.token)}
            className="absolute -top-1 -right-1 h-5 w-5 items-center justify-center rounded-full bg-fill-2"
          >
            <Icon name="close" size={12} color={colors.foreground} />
          </Pressable>
        </View>
      ))}
      {draft.uploading && <Spinner />}
    </View>
  );
}
