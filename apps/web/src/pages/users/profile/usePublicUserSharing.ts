import { useState } from "react";

import { publicUserProfileLink } from "@sigla/users/shell";

export function usePublicUserSharing(userId: string) {
  const [feedback, setFeedback] = useState<"copied" | "failed" | null>(null);
  const [pending, setPending] = useState(false);

  async function run(action: "copy" | "share") {
    setFeedback(null);
    setPending(true);
    try {
      const url = publicUserProfileLink(userId);
      if (action === "share" && navigator.share) {
        await navigator.share({ url });
      } else {
        await navigator.clipboard.writeText(url);
        setFeedback("copied");
      }
    } catch (error) {
      // eslint-disable-next-line wallet-error-shape/no-raw-wallet-error-shape -- Web Share 的 DOMException 取消码，与钱包错误无关。
      if (!(error instanceof DOMException && error.name === "AbortError")) setFeedback("failed");
    } finally {
      setPending(false);
    }
  }

  return { feedback, pending, copy: () => run("copy"), share: () => run("share") };
}
