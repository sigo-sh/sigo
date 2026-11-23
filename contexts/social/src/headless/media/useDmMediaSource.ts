// 私信图片源的共享 hook（SIGLA-2144）：web 侧由客户端 fetch 成 blob URL，原生侧拿到 expo-image 可用的
// `uri + headers`；两壳只把结果喂给各自的图片组件。待发送气泡用 `localUri` 直接预览，不去读服务端。
// 群消息的图（SIGLA-2294）同一个 hook：给了 `group` 就从群图片端口取源（签名公开读优先，回落会话读），
// 两壳因此复用私信的图片瓦片与查看器。
import { useEffect, useState } from "react";

import type { DmImageMime } from "../../domain/dm/dmMedia";
import { useSocialRuntime } from "../socialRuntime";

export type DmMediaStatus = "idle" | "loading" | "ready" | "error";

export interface DmMediaView {
  readonly status: DmMediaStatus;
  readonly uri: string | null;
  readonly headers: Readonly<Record<string, string>> | null;
}

const IDLE: DmMediaView = { status: "idle", uri: null, headers: null };
const LOADING: DmMediaView = { status: "loading", uri: null, headers: null };

export function useDmMediaSource(input: {
  readonly conversationId: string | null;
  /** 乐观消息还没有服务端 id：给 null + localUri。 */
  readonly messageId: string | null;
  readonly position: number;
  readonly variant: "full" | "thumb";
  readonly localUri?: string | null;
  readonly mime: DmImageMime;
  /** 群消息的图：群 ID + 视图里的签名读路径（null = 会话读）。私信不给。 */
  readonly group?: { readonly groupId: string; readonly url: string | null } | null;
}): DmMediaView {
  const { dm, groups } = useSocialRuntime();
  const localUri = input.localUri ?? null;
  const groupId = input.group?.groupId ?? null;
  const signedUrl = input.group?.url ?? null;
  const key =
    groupId === null
      ? `${input.conversationId ?? ""}:${input.messageId ?? ""}:${input.position}:${input.variant}`
      : `group:${groupId}:${input.messageId ?? ""}:${input.position}:${input.variant}:${signedUrl ?? ""}`;
  // 只缓存「上一次异步结果 + 它属于哪个 key」；输入一变，旧的 key 不匹配 → 立即按 loading 呈现，
  // 不在 effect 里同步 setState（避免 cascading render）。
  const [loaded, setLoaded] = useState<{ readonly key: string; readonly view: DmMediaView } | null>(
    null,
  );

  useEffect(() => {
    if (localUri !== null || input.messageId === null) return;
    const messageId = input.messageId;
    const pending =
      groupId !== null
        ? groups?.media.source({
            groupId,
            messageId,
            position: input.position,
            variant: input.variant,
            signedUrl,
          })
        : input.conversationId === null
          ? undefined
          : dm?.media.source(input.conversationId, messageId, input.position, input.variant);
    if (pending === undefined) return;
    let cancelled = false;
    let release: (() => void) | undefined;
    void pending
      .then((source) => {
        if (cancelled) {
          source.release?.();
          return;
        }
        release = source.release;
        setLoaded({ key, view: { status: "ready", uri: source.uri, headers: source.headers } });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ key, view: { status: "error", uri: null, headers: null } });
      });
    return () => {
      cancelled = true;
      release?.();
    };
  }, [
    dm,
    groups,
    groupId,
    signedUrl,
    key,
    localUri,
    input.conversationId,
    input.messageId,
    input.position,
    input.variant,
  ]);

  if (localUri !== null) return { status: "ready", uri: localUri, headers: null };
  const unavailable =
    input.messageId === null ||
    (groupId === null ? dm === null || input.conversationId === null : groups === null);
  if (unavailable) return IDLE;
  return loaded?.key === key ? loaded.view : LOADING;
}
