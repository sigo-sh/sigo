// 云电脑产物（SIGLA-2203，ADR-0257 §8）：图片预览与下载都走 `GET /bots/:botId/artifacts/:artifactId`（会话鉴权、字节从 R2 回，
// 不经容器）。token 永不进 URL——预览也是带 Authorization 头取回 Blob（object URL 的创建与撤销归壳的卡片组件）。
// 读 hook 只在图片卡片里开（`enabled`），非图片点下载时才请求。
import { useMutation, useQuery } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { Network } from "@sigla/shared-kernel";

import {
  fetchComputerArtifact,
  withComputerFiles,
} from "../../../infrastructure/client/botComputerFilesApi";
import type {
  ExecutionTargetRuntime,
  OwnerSessionRef,
} from "../../../infrastructure/client/executionTargetRuntime";
import { useExecutionTargetRuntime } from "../../providers/executionTargetRuntimeSlot";
import { ownerKey } from "../ownerKey";

type Session = OwnerSessionRef | null | undefined;

function artifactKey(
  runtime: ExecutionTargetRuntime,
  network: Network,
  session: Session,
  botId: string,
  artifactId: string,
) {
  return ["bot-artifact", ...ownerKey(runtime, network, session), botId, artifactId] as const;
}

/** 取一份产物字节（图片预览用）：产物字节不可变，拉到就不再重拉。 */
export function useBotArtifactBlob(
  session: Session,
  botId: string,
  artifactId: string,
  enabled: boolean,
) {
  const runtime = useExecutionTargetRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: artifactKey(runtime, network, session, botId, artifactId),
    queryFn: () =>
      withComputerFiles(runtime, session, (origin, token) =>
        fetchComputerArtifact(origin, token, botId, artifactId),
      ),
    enabled: session != null && enabled,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** 「Download」按钮：点一次取一次字节（失败给调用方落错误文案）。 */
export function useDownloadBotArtifact(session: Session, botId: string) {
  const runtime = useExecutionTargetRuntime();
  return useMutation({
    mutationFn: (artifactId: string) =>
      withComputerFiles(runtime, session, (origin, token) =>
        fetchComputerArtifact(origin, token, botId, artifactId),
      ),
  });
}
