// composer 的云电脑上传状态机（SIGLA-2211，规格 `docs/bot/computer.md` §3.5）：选文件 → 超 25 MB 当场拒 →
// 读字节上传 → 回执路径随消息发出。上传不是 tool，机器待机时服务端先暂存 R2、不唤醒（回执 `staged`，壳不区分）。
// 旧的异步回执不能盖掉「已移除 / 已换文件」：用 token 作废旧请求（同 web `BotThread` 的写法）。
import { useRef, useState } from "react";

import { useUploadComputerFile } from "@sigla/execution-target";
import { BotComputerError, COMPUTER_ARTIFACT_MAX_BYTES } from "@sigla/execution-target/shell";

import { pickComputerFile } from "../../../../platform/bot/pickComputerFile";
import type { UserSessionMetadata } from "../../../../platform/users/userSessionAccess";

export type ComposerUploadState = "uploading" | "ready" | "too_large" | "failed";

export interface ComposerUpload {
  readonly fileName: string;
  readonly sizeBytes: number;
  /** 上传成功后的工作区路径；未成前 null。 */
  readonly path: string | null;
  readonly state: ComposerUploadState;
}

export function useComposerUpload(session: UserSessionMetadata | null | undefined, botId: string) {
  const uploadFile = useUploadComputerFile(session, botId);
  const [upload, setUpload] = useState<ComposerUpload | null>(null);
  const token = useRef(0);

  const removeUpload = () => {
    token.current += 1;
    uploadFile.reset();
    setUpload(null);
  };

  const pickUpload = async () => {
    const picked = await pickComputerFile();
    if (picked.kind !== "ready") return;
    const next = token.current + 1;
    token.current = next;
    uploadFile.reset();

    let blob: Blob;
    try {
      blob = await (await fetch(picked.uri)).blob();
    } catch {
      if (token.current === next)
        setUpload({ fileName: picked.name, sizeBytes: 0, path: null, state: "failed" });
      return;
    }
    if (token.current !== next) return;
    const sizeBytes = blob.size;
    if (sizeBytes > COMPUTER_ARTIFACT_MAX_BYTES) {
      setUpload({ fileName: picked.name, sizeBytes, path: null, state: "too_large" });
      return;
    }
    setUpload({ fileName: picked.name, sizeBytes, path: null, state: "uploading" });
    uploadFile.mutate(
      { name: picked.name, body: blob },
      {
        onSuccess: (receipt) => {
          if (token.current !== next) return;
          setUpload({ fileName: picked.name, sizeBytes, path: receipt.path, state: "ready" });
        },
        onError: (error) => {
          if (token.current !== next) return;
          const tooLarge =
            error instanceof BotComputerError && error.failure === "upload_too_large";
          setUpload({
            fileName: picked.name,
            sizeBytes,
            path: null,
            state: tooLarge ? "too_large" : "failed",
          });
        },
      },
    );
  };

  return { upload, pickUpload, removeUpload };
}
