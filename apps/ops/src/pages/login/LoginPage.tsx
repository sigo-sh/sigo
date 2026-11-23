/**
 * 运营台登录（SIG-262，ADR-0369 §2）：邮箱 + Turnstile → 6 位 OTP → TOTP / 恢复码。
 * 状态与 mutation 全在 `useLoginFlow`，本页只按 step 装配三步；成功后由 hook 回 `next`，
 * 首次登录若还没注册 TOTP，AuthGate 会接着强制去 `/enroll`。
 */
import { OtpStep } from "./OtpStep";
import { SecondFactorStep } from "./SecondFactorStep";
import { StartOtpStep } from "./StartOtpStep";
import { useLoginFlow } from "./useLoginFlow";

export function LoginPage() {
  const flow = useLoginFlow();
  if (flow.step === "otp") return <OtpStep key={flow.sentAt} flow={flow} />;
  if (flow.step === "second") return <SecondFactorStep flow={flow} />;
  return <StartOtpStep flow={flow} />;
}
