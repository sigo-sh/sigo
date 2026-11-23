/**
 * 无权限页（照 `web-ops-unavailable` 稿，SIGLA-2344；ADR-0369 §3）：会话有效、但不是在职运营人员（403 OPERATOR_DENIED）。
 * 没有侧栏（不是运营人员就没有任何入口）。停用的人停在这里，不回登录页，避免反复登录。
 */
import { OpsIcon } from "./OpsIcon";

const DENIED_COPY: Record<string, string> = {
  UNAUTHORIZED: "You’re signed out. Sign in again to continue.",
  OPERATOR_DENIED:
    "Your operator access is disabled or no longer in the directory. Ask an access admin.",
  OPS_UNAVAILABLE: "The ops console is not configured on this environment.",
};

export function OpsUnavailable({ code }: { readonly code: string }) {
  return (
    <main className="bg-background text-foreground flex h-screen items-center justify-center">
      <div className="flex w-[400px] flex-col items-center gap-3 text-center">
        <span
          aria-hidden="true"
          className="bg-fill-2 text-muted-foreground flex size-10 items-center justify-center rounded-full"
        >
          <OpsIcon name="lock" size={20} />
        </span>
        <h1 className="text-title-lg m-0 font-semibold">Sigla Ops is unavailable</h1>
        <p className="text-body-lg text-muted-foreground m-0">{DENIED_COPY[code] ?? code}</p>
      </div>
    </main>
  );
}
