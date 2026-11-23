// 原生备份 / 导出会话的生命周期（SIGLA-1485）：会话是原生侧持有秘密的外部资源——换会话、屏卸载即结束（原生清零）。
// 解锁要过系统认证，期间用户可能已退出本屏：认证晚到的会话立即结束，不让秘密在原生会话表里停到 10 分钟过期。
import { useEffect, useRef, useState } from "react";

import { classifyWalletError } from "@sigla/account/shell";

import type { BackupSession } from "../../../modules/sigla-key-vault/src";
import { endBackupSession } from "../../platform/key-vault/localWallets";

export function useBackupSession() {
  const [session, setSession] = useState<BackupSession | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (session === null) return;
    return () => {
      void endBackupSession(session.sessionId).catch(() => undefined);
    };
  }, [session]);

  /** 开会话（过一次 user presence）。用户在系统认证面上取消 ⇒ 不报错；其余失败 ⇒ `failed`。 */
  const unlock = (open: () => Promise<BackupSession>, onOpened?: () => void) => {
    if (unlocking) return;
    setUnlocking(true);
    setFailed(false);
    open()
      .then((opened) => {
        if (!mounted.current) {
          void endBackupSession(opened.sessionId).catch(() => undefined);
          return;
        }
        setSession(opened);
        onOpened?.();
      })
      .catch((error: unknown) => {
        if (classifyWalletError(error) === "userRejected" || !mounted.current) return;
        setFailed(true);
      })
      .finally(() => {
        if (mounted.current) setUnlocking(false);
      });
  };

  /** 丢掉当前会话（原生已失效 / 用完）：effect 清理会结束它。 */
  const release = () => setSession(null);

  return { session, unlocking, failed, unlock, release };
}
