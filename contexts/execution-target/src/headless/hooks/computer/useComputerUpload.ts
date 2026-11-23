import { useMutation } from "@tanstack/react-query";

import {
  uploadComputerFile,
  withComputerFiles,
  type ComputerUploadFile,
  type ComputerUploadReceipt,
} from "../../../infrastructure/client/botComputerFilesApi";
import type { OwnerSessionRef } from "../../../infrastructure/client/executionTargetRuntime";
import { useExecutionTargetRuntime } from "../../providers/executionTargetRuntimeSlot";

/**
 * 上传文件进云电脑工作区（SIGLA-2204，ADR-0257 §8）：composer 附件用它，成功后把回执路径写进用户消息。
 * 上传不是 tool，也不是查询：失败的错误码由 `BotComputerError` 带出（`upload_too_large` / `computer_unavailable`）。
 * 入参是文件名 + 字节（`ComputerUploadFile`），web 的 `File` 与 RN 的文件选择器结果都由壳自己凑。
 */
export function useUploadComputerFile(session: OwnerSessionRef | null | undefined, botId: string) {
  const runtime = useExecutionTargetRuntime();
  return useMutation<ComputerUploadReceipt, Error, ComputerUploadFile>({
    mutationFn: (upload) =>
      withComputerFiles(runtime, session, (origin, token) =>
        uploadComputerFile(origin, token, botId, upload),
      ),
  });
}
