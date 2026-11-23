// 登录后补发首页草稿（SIGLA-1952 web / SIGLA-1953 mobile，ADR-0239 §9，两壳共用）：线程连上、不在途、模型接入未被拦时自动发出一次。
// 「连上」是 WS 这一外部状态，只能在 effect 里接；effect 只调外部的发送，不 setState。
// 额度读到之前不发：耗尽时应锁输入框、草稿留在框里，而不是先发出去再被拒。
// 输入框只在挂载时读预填，故按「是否已判定」给 key：判定前照常预填草稿；判定会自动发 ⇒ 重挂成空框，被拦 ⇒ 草稿留着。
import { useEffect, useRef } from "react";

export function useAutoSendDraft({
  draft,
  enabled,
  accessKnown,
  blocked,
  ready,
  busy,
  post,
}: {
  readonly draft: string | undefined;
  readonly enabled: boolean;
  /** 模型接入（额度）已读到。 */
  readonly accessKnown: boolean;
  /** 输入框被锁（额度耗尽 / key 失效 / 托管繁忙）。 */
  readonly blocked: boolean;
  readonly ready: boolean;
  readonly busy: boolean;
  readonly post: (text: string) => boolean;
}): { readonly composerKey: string; readonly composerDraft: string | undefined } {
  const sent = useRef(false);
  const text = draft?.trim() ?? "";
  const willSend = enabled && text !== "" && accessKnown && !blocked;

  useEffect(() => {
    if (!willSend || sent.current || !ready || busy) return;
    if (post(text)) sent.current = true;
  }, [willSend, ready, busy, post, text]);

  return {
    composerKey: enabled && !accessKnown ? "deciding" : "decided",
    composerDraft: willSend ? undefined : draft,
  };
}
