/**
 * 未登录 / 首次登录 / 会话失效的总闸（SIG-262，ADR-0369 §3 / §6）：
 *  - 未登录：除 `/login` 外全部去 `/login?next=<当前路径>`；
 *  - 已登录但未注册 TOTP：除 `/enroll` 外全部去 `/enroll?next=<当前路径>`；
 *  - 已登录访问 `/login` 或 `/enroll`：回 `/`；
 *  - 403 `OPERATOR_DENIED`：停在无权限页，不回登录页（避免停用者反复登录）。
 */
import { useEffect } from "react";

import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { OpsShell } from "../OpsShell";
import { EnrollTotpPage } from "../pages/login/EnrollTotpPage";
import { LoginPage } from "../pages/login/LoginPage";
import { opsErrorCode } from "../platform/opsApi";
import { currentOpsPath, enrollHref, loginHref } from "../platform/opsRedirect";
import { matchOpsRoute, useOpsPath } from "../platform/opsRouter";
import { useOpsSession, type OpsSession } from "../platform/opsSession";
import { OpsUnavailable } from "./OpsUnavailable";

export function AuthGate() {
  const route = matchOpsRoute(useOpsPath());
  const session = useOpsSession();

  if (session.isPending) return <GateSkeleton />;
  const state: OpsSession =
    session.data ??
    (session.isError
      ? { kind: "denied", code: opsErrorCode(session.error) }
      : { kind: "anonymous" });

  if (state.kind === "denied") return <OpsUnavailable code={state.code} />;

  if (state.kind === "anonymous") {
    if (route.page === "login") return <LoginPage />;
    return <Redirect to={loginHref(currentOpsPath())} />;
  }

  if (!state.operator.totpEnrolled) {
    if (route.page === "enroll") return <EnrollTotpPage />;
    return <Redirect to={route.page === "login" ? "/enroll" : enrollHref(currentOpsPath())} />;
  }

  if (route.page === "login" || route.page === "enroll") return <Redirect to="/" />;
  return <OpsShell operator={state.operator} />;
}

function Redirect({ to }: { readonly to: string }) {
  useEffect(() => {
    window.location.replace(to);
  }, [to]);
  return <GateSkeleton />;
}

function GateSkeleton() {
  return (
    <main className="bg-background flex h-screen items-center justify-center p-6">
      <Skeleton className="h-[260px] w-full max-w-[400px]" />
    </main>
  );
}
