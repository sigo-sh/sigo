// 活跃账户当前 Account Type 的短标签（SIGLA-1439）——Preferences 的 Account mode 行与账户详情共用一份读法。
import { useAccountMode, useMasterAddress } from "@sigla/account";
import { accountTypeOf } from "@sigla/account/shell";

import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { useAccountTypeCopy } from "./accountTypeCopy";

/** 权威模式没回来前不猜，回 `undefined`（调用方值槽留空）。 */
export function useCurrentAccountTypeLabel(): string | undefined {
  const copy = useAccountTypeCopy();
  const mode = useAccountMode(useMasterAddress(), useScreenDemand()).data;
  const type = accountTypeOf(mode);
  return type === undefined ? undefined : copy.labels[type];
}
