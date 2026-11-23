import { useState } from "react";
import { Share } from "react-native";
import { useLingui } from "@lingui/react/macro";
import * as Clipboard from "expo-clipboard";

import { notify } from "../feedback/feedback";

/**
 * 复制 / 系统分享一条外链：成功 toast、复制失败或分享失败各一句，取消系统分享不提示。
 * 链接在动作发生时取，切换网络 / 改名不影响调用点持有旧值。
 */
export function useLinkSharing(link: () => string) {
  const { t } = useLingui();
  const [pending, setPending] = useState(false);

  async function run(action: "copy" | "share") {
    setPending(true);
    try {
      const url = link();
      if (action === "copy") {
        if (!(await Clipboard.setStringAsync(url))) throw new Error("Clipboard unavailable");
        notify(t`Link copied.`, "success");
      } else {
        await Share.share({ url });
      }
    } catch {
      notify(t`Couldn’t share this link. Try again.`, "error");
    } finally {
      setPending(false);
    }
  }

  return { pending, copy: () => run("copy"), share: () => run("share") };
}
