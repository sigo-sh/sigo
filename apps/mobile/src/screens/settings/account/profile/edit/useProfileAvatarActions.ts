// 头像上传 / 移除的容器 hook（SIGLA-1963）：立即生效，不进草稿 / Save / 离开护栏。
// 在途请求不随离开本屏取消：成功后由 `useSetUserAvatarMutation` 写回缓存，身份切换时按 scope 断言丢弃。
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { useSetUserAvatarMutation, useUserRuntime } from "@sigla/users";
import {
  isSupersededUserSessionError,
  userProfileIdentityOf,
  userProfileQueryKey,
} from "@sigla/users/shell";

import { pickAvatarImage } from "../../../../../platform/profile-avatar/pickAvatarImage";
import {
  avatarFailureOf,
  type ProfileAvatarActions,
  type ProfileAvatarProblem,
} from "./profileAvatarRules";

/** 一次头像操作的去向：`image: null` = 移除。 */
type AvatarRequest =
  | { readonly kind: "send"; readonly image: Blob | null }
  | { readonly kind: "canceled" }
  | { readonly kind: "problem"; readonly problem: ProfileAvatarProblem };

export function useProfileAvatarActions(): ProfileAvatarActions {
  const mutation = useSetUserAvatarMutation();
  const { session } = useUserRuntime();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ProfileAvatarProblem | null>(null);
  // 同步闸：state 更新有一帧延迟，连点两下不能发两个请求。
  const runningRef = useRef(false);

  async function run(produce: () => Promise<AvatarRequest>) {
    if (runningRef.current) return;
    runningRef.current = true;
    setProblem(null);
    const identity = userProfileIdentityOf(session.snapshot());
    try {
      const request = await produce();
      if (request.kind === "canceled") return;
      if (request.kind === "problem") {
        setProblem(request.problem);
        return;
      }
      // 转圈从「已选定图片、开始发请求」起算：系统 picker 打开期间 / 取消选图都不闪转圈。
      setBusy(true);
      await mutation.mutateAsync(request.image);
    } catch (error) {
      if (isSupersededUserSessionError(error)) return;
      const failure = avatarFailureOf(error);
      setProblem(failure.problem);
      // 写入结果未知（server 可能已落库）：作废 profile query，界面回到服务端真实状态。
      if (failure.resultUnknown && identity !== null)
        void queryClient.invalidateQueries({ queryKey: userProfileQueryKey(identity) });
    } finally {
      runningRef.current = false;
      setBusy(false);
    }
  }

  return {
    busy,
    problem,
    upload: () => void run(pickRequest),
    remove: () => void run(() => Promise.resolve({ kind: "send", image: null })),
  };
}

/** 选图 + 处理结果投成「发请求 / 取消 / 本地失败」：取消静默，本地失败不发请求。 */
async function pickRequest(): Promise<AvatarRequest> {
  const picked = await pickAvatarImage();
  switch (picked.kind) {
    case "ready":
      return { kind: "send", image: picked.image };
    case "canceled":
      return { kind: "canceled" };
    // 处理后超 2 MB 是本地失败，用通用失败文案（`tooLarge` 文案只对应 server 的 PAYLOAD_TOO_LARGE）。
    case "tooLarge":
    case "failed":
      return { kind: "problem", problem: "failed" };
  }
}
