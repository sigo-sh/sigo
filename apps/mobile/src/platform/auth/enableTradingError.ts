// Enable Trading 连签错误 → 用户可行动的文案。
//
// nktkas `AbstractWalletError`「Failed to sign the typed data using the wallet」把底层错误包进 `error.cause`；
// 泛泛的「签名失败」帮不到用户，故遍历 error + cause 链嗅探，映射成可行动提示。纯函数、可脱框架单测。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { classifyWalletError, isDeviceWithoutPasscode } from "@sigla/account/shell";

import { describeSigningPolicyRejection } from "./signingPolicyRejection";

/** 遍历 error + cause 链收集全部 message（小写），深度封顶防环。 */
function collectErrorText(error: unknown, depth = 0): string {
  if (error === null || error === undefined || depth > 5) return "";
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const cause = error instanceof Error ? (error as { readonly cause?: unknown }).cause : undefined;
  return `${message}\n${collectErrorText(cause, depth + 1)}`;
}

/**
 * 连签错误 → 可行动本地化文案。error==null 返 null（无错不显）。
 * 优先级：设备无锁屏 > 金库策略拒签 > 用户取消 > 账户未激活 > API wallet 名额满 > builder 授权满额 >
 * 本地化通用兜底。
 */
export function describeEnableTradingError(i18n: I18n, error: unknown): string | null {
  if (error === null || error === undefined) return null;
  // 金库只在有锁屏密码的设备上建 key（ADR-0177 决策 7）：无锁屏 ⇒ 任何来源都建不了本机 agent。
  if (isDeviceWithoutPasscode(error)) {
    return i18n._(
      msg({
        message:
          "Set a screen lock passcode on this device first. Sigla keeps your trading key in the device's secure storage, which requires a passcode.",
        comment:
          "Permission recovery: the device has no passcode/screen lock, so the secure key vault refuses to create the trading agent key.",
      }),
    );
  }
  // 本地钱包金库策略拒签：重试必然再拒，不落到下面按原文嗅探的分支（拒因原文可能含 chain / deposit 等词）。
  const policyRejection = describeSigningPolicyRejection(i18n, error);
  if (policyRejection !== null) return policyRejection;
  const text = collectErrorText(error).toLowerCase();

  // 用户在钱包里取消/拒签。
  if (/reject|denied|cancell?ed|user rejected/.test(text)) {
    return i18n._(
      msg({
        message: "You cancelled the signature in your wallet. Please try again.",
        comment: "Permission recovery after the user rejects a wallet signature.",
      }),
    );
  }
  // HL：账户未激活（须先充值）。
  if (text.includes("deposit")) {
    return i18n._(
      msg({
        message:
          "Your Hyperliquid account is not active. Deposit funds first, then enable trading.",
        comment:
          "Permission recovery: Hyperliquid requires an initial deposit before trading can be enabled.",
      }),
    );
  }
  // HL：named agent 名额满（SIGLA-1700），重试必然再败——引导去账户页 Access 撤掉一把（SIGLA-1394 / SIGLA-2075）。
  if (classifyWalletError(error) === "agentLimitReached") {
    return i18n._(
      msg({
        message:
          "This account has reached Hyperliquid's limit for API wallets. Remove one you no longer use, then try again.",
        comment:
          "Permission recovery: Hyperliquid caps how many named API wallets (agents) an account can hold; the sheet offers a button to the account page, where keys are revoked under Access.",
      }),
    );
  }
  // HL：生效 builder 授权满额，重试必然再败——引导先撤一个旧授权。
  if (classifyWalletError(error) === "builderApprovalLimit") {
    return i18n._(
      msg({
        message:
          "Your account has reached Hyperliquid's limit for builder fee approvals. Revoke an approval you no longer use, then try again.",
        comment:
          "Permission recovery: Hyperliquid caps how many builder fee approvals an account can hold; the user must revoke one in another app first.",
      }),
    );
  }
  // 兜底不直出 provider 原文；技术细节留给诊断通道。
  return i18n._(
    msg({
      message: "Couldn't enable trading. Please try again.",
      comment:
        "Generic permission recovery message. Provider details are intentionally hidden from users.",
    }),
  );
}
