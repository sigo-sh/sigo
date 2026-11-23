// 输入栏的待发送图片（SIGLA-2144 私信；SIGLA-2294 群聊复用）：选图 → 浏览器压缩去 EXIF → 上传拿票据 → 输入栏上方预览，
// 发送时把票据随消息带走。上传端口由调用方给（私信 / 群各自的会话与频道）。
import { useRef, useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { ImagePlus, X } from "lucide-react";

import type { DmOutgoingAttachment, GroupImageUploadRejected } from "@sigla/social";
import { DM_MAX_IMAGES } from "@sigla/social/shell";
import { Button } from "@sigla/uikit/ui/button";

import { checkDmImageFile, DM_IMAGE_ACCEPT, prepareDmImage, type PreparedDmImage } from "./dmImage";

export interface PendingDmImage extends DmOutgoingAttachment {
  readonly localUri: string;
}

export interface DmImageDraft {
  readonly images: readonly PendingDmImage[];
  readonly uploading: boolean;
  readonly error: string | null;
  readonly full: boolean;
  readonly add: (files: readonly File[]) => Promise<void>;
  readonly remove: (token: string) => void;
  /** 发送成功后清空（预览与错误一起清）。 */
  readonly clear: () => void;
}

export function useDmImageDraft(
  upload: (prepared: PreparedDmImage) => Promise<string | null | GroupImageUploadRejected>,
  enabled: boolean,
  /** 群图片被 CSAM 闸拒收（SIGLA-2328）：不报通用上传失败，交给页面在线程里落失败行。 */
  onRejected?: (preview: Omit<PendingDmImage, "token">) => void,
): DmImageDraft {
  const { t } = useLingui();
  const [images, setImages] = useState<readonly PendingDmImage[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async (files: readonly File[]) => {
    if (!enabled || files.length === 0) return;
    if (images.length + files.length > DM_MAX_IMAGES) {
      setError(t`Up to 4 photos per message.`);
      return;
    }
    setError(null);
    setUploading(true);
    // 不用 try/finally：React Compiler 不能降级无 catch 的 try（react-doctor error）；finally 语义照旧。
    const results = await Promise.all(
      files.map(async (file): Promise<PendingDmImage | null> => {
        if (checkDmImageFile(file) === "type") {
          setError(t`Use a JPG, PNG or WebP image.`);
          return null;
        }
        try {
          const prepared = await prepareDmImage(file);
          const token = await upload(prepared);
          // 群图片被拒收（标记对象，唯一的非字符串结果）。
          if (typeof token === "object" && token !== null) {
            onRejected?.({
              mime: prepared.mime,
              width: prepared.width,
              height: prepared.height,
              localUri: URL.createObjectURL(prepared.blob),
            });
            return null;
          }
          if (token === null) {
            setError(t`Couldn’t upload the photo. Try again.`);
            return null;
          }
          return {
            token,
            mime: prepared.mime,
            width: prepared.width,
            height: prepared.height,
            localUri: URL.createObjectURL(prepared.blob),
          };
        } catch {
          setError(t`Couldn’t prepare the photo. Try a different image.`);
          return null;
        }
      }),
    ).finally(() => setUploading(false));
    const next = results.filter((image): image is PendingDmImage => image !== null);
    if (next.length > 0) setImages((current) => [...current, ...next].slice(0, DM_MAX_IMAGES));
  };

  return {
    images,
    uploading,
    error,
    full: images.length >= DM_MAX_IMAGES,
    add,
    remove: (token) => setImages((current) => current.filter((image) => image.token !== token)),
    clear: () => {
      setImages([]);
      setError(null);
    },
  };
}

/** 输入栏上方的待发送缩略图（可逐张移除）。 */
export function DmPendingImages({ draft }: { readonly draft: DmImageDraft }) {
  const { t } = useLingui();
  if (draft.images.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {draft.images.map((image) => (
        <div key={image.token} className="relative">
          <img
            src={image.localUri}
            alt=""
            data-testid="dm-pending-image"
            className="rounded-control size-10 object-cover"
          />
          <Button
            type="button"
            size="small"
            iconOnly
            variant="secondary"
            radius="full"
            aria-label={t`Remove photo`}
            className="absolute -top-1 -right-1 size-5"
            onClick={() => draft.remove(image.token)}
          >
            <X />
          </Button>
        </div>
      ))}
    </div>
  );
}

/** 「上传中」与错误提示（放进输入栏的 notice 槽）。 */
export function DmImageDraftNotice({ draft }: { readonly draft: DmImageDraft }) {
  const { t } = useLingui();
  return (
    <>
      {draft.uploading && <p className="text-caption text-muted-foreground">{t`Uploading…`}</p>}
      {draft.error !== null && (
        <p data-testid="dm-image-error" className="text-caption text-destructive">
          {draft.error}
        </p>
      )}
    </>
  );
}

/** 输入栏左侧「添加图片」按钮（自带隐藏的系统文件选择器）。 */
export function DmAttachImageButton({ draft }: { readonly draft: DmImageDraft }) {
  const { t } = useLingui();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      {/* eslint-disable-next-line no-restricted-syntax -- 系统文件选择器不是表单输入原语，uikit 无此件 */}
      <input
        ref={input}
        type="file"
        accept={DM_IMAGE_ACCEPT}
        multiple
        hidden
        data-testid="dm-image-input"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          void draft.add(files);
        }}
      />
      <Button
        type="button"
        size="small"
        variant="ghost"
        data-testid="dm-attach-image"
        disabled={draft.uploading || draft.full}
        className="text-muted-foreground hover:text-foreground text-label h-7 gap-1.5 px-2"
        leftIcon={<ImagePlus className="size-4" />}
        onClick={() => input.current?.click()}
      >
        {t`Add photos`}
      </Button>
    </>
  );
}
