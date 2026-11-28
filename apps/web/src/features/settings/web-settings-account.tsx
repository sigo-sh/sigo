import { useMutation, useQuery } from "@tanstack/react-query";
import { use } from "react";

import { Alert, AlertDescription, Button, Skeleton } from "../../ui/index.ts";
import { signOut } from "../account/account-api.ts";
import { accountSessionQuery } from "../account/account-session.ts";
import { leaveApp } from "../account/page-location.ts";
import { serviceHome } from "../account/service-choice.ts";
import { ApprovalPolicySwitch, ApprovalRequests } from "../devices/approval-views.tsx";
import { DesktopDevices } from "../devices/desktop-devices.tsx";
import { DeviceList, NewDeviceNotices } from "../devices/device-views.tsx";
import { useDeviceActions, useNewDevices } from "../devices/use-devices.ts";
import { LocalAccountLink } from "../environment/local-account-link.tsx";
import { useEnvironment } from "../environment/use-environment.ts";
import { WorkbenchContext } from "../workbench/workbench-context.ts";

// Web 设置壳的「账号与设备」一节：账号名与退出登录并入这里，连同本机的设备与批准开关。
// 数据与桌面同一份（账号服务 + 环境 Access）；操作只写环境和账号，不经别的客户端。

function AccountSection({ service }: { service: URL }) {
  const account = useQuery(accountSessionQuery(service));
  const leave = useMutation({
    mutationFn: () => signOut(service),
    onSuccess: () => leaveApp(serviceHome(service)),
  });
  if (account.isPending) return <Skeleton className="h-10 w-full" />;
  if (account.isError)
    return (
      <div className="flex flex-col items-start gap-2">
        <Alert variant="destructive">
          <AlertDescription>读不到账号，请检查网络后重试。</AlertDescription>
        </Alert>
        <Button type="button" variant="secondary" onClick={() => void account.refetch()}>
          重试
        </Button>
      </div>
    );
  const session = account.data;
  if (!session)
    return (
      <Alert>
        <AlertDescription>
          账号会话已失效。回到
          <a href={serviceHome(service)}>我的电脑</a>
          重新登录。
        </AlertDescription>
      </Alert>
    );
  return (
    <section aria-label="账号" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3.5">
        <span
          aria-hidden="true"
          className="grid size-10 flex-none place-items-center rounded-full bg-accent-dim text-title font-semibold text-accent"
        >
          {session.user.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="flex min-w-50 flex-1 flex-col gap-0.5">
          <span className="text-title font-semibold">{session.user.name}</span>
          <span className="text-body-sm text-fg-subtle">{session.user.email} · 端到端加密</span>
        </span>
        <a href={serviceHome(service)} className="text-body-sm">
          我的电脑
        </a>
        <Button
          type="button"
          variant="outline"
          size="small"
          loading={leave.isPending}
          onClick={() => leave.mutate()}
        >
          退出登录
        </Button>
      </div>
      {leave.isError && (
        <Alert variant="destructive">
          <AlertDescription>退出没有成功，请重试。</AlertDescription>
        </Alert>
      )}
    </section>
  );
}

function ComputerSection() {
  const { environment, authorize, logout } = useEnvironment("devices");
  const { confirm, revoke, approve, deny, policy } = useDeviceActions();
  const result = environment.data;
  const notices = useNewDevices(result?.kind === "devices");
  if (environment.isPending) return <Skeleton className="h-15.5 w-full" />;
  if (result?.kind === "devices")
    return (
      <div className="flex flex-col gap-3">
        {notices.data && (
          <ApprovalRequests
            requests={notices.data.approvals}
            now={notices.dataUpdatedAt}
            pending={approve.isPending || deny.isPending}
            failed={approve.isError || deny.isError}
            onApprove={(deviceId) => approve.mutate(deviceId)}
            onDeny={(deviceId) => deny.mutate(deviceId)}
          />
        )}
        {notices.data && (
          <NewDeviceNotices
            devices={notices.data.devices}
            pending={confirm.isPending || revoke.isPending}
            failed={confirm.isError || revoke.isError}
            onConfirm={(deviceId) => confirm.mutate(deviceId)}
            onRevoke={(deviceId) => revoke.mutate(deviceId)}
          />
        )}
        <DeviceList
          devices={result.devices}
          now={environment.dataUpdatedAt}
          pending={revoke.isPending}
          failed={revoke.isError}
          onRevoke={(deviceId) => revoke.mutate(deviceId)}
        />
        <ApprovalPolicySwitch
          policy={result.devices.policy}
          pending={policy.isPending}
          failed={policy.isError}
          onChange={(next) => policy.mutate(next)}
        />
        <Button
          type="button"
          variant="outline"
          size="small"
          className="self-start"
          loading={logout.isPending}
          onClick={() => logout.mutate()}
        >
          退出这台电脑
        </Button>
      </div>
    );
  if (result?.kind === "approval")
    return (
      <Alert>
        <AlertDescription>
          这台电脑在等待批准。在电脑上打开「账号与设备」，核对这台设备的短码后批准。
        </AlertDescription>
      </Alert>
    );
  if (result?.kind === "refused")
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {result.reason === "approval_denied"
            ? "电脑上拒绝了这个浏览器的访问请求。"
            : "无法打开这台电脑：账号里没有它，或它已解除链接。"}
        </AlertDescription>
      </Alert>
    );
  if (environment.isError)
    return (
      <div className="flex flex-col items-start gap-2">
        <Alert variant="destructive">
          <AlertDescription>连不上这台电脑，确认 Companion 和 core 在运行后重试。</AlertDescription>
        </Alert>
        <Button type="button" variant="secondary" onClick={() => void environment.refetch()}>
          重试
        </Button>
      </div>
    );
  return (
    <div className="flex flex-col items-start gap-2">
      <h2 className="m-0 text-title font-semibold">已退出这台电脑</h2>
      <Button
        type="button"
        variant="primary"
        loading={authorize.isPending}
        onClick={() => authorize.mutate()}
      >
        重新连接
      </Button>
    </div>
  );
}

/**
 * 「这台电脑」一节：本机工作台页面打开的是本机（本机主人），这里把它挂到账号（SIGO-163），并像桌面一样管理
 * 能访问它的设备与「添加手机」（SIGO-166）。经中继打开的电脑以受信设备身份管理它的设备。
 */
function ThisComputer({ service }: { service: URL }) {
  const local = use(WorkbenchContext)?.client.target.via === "local";
  if (!local) return <ComputerSection />;
  return (
    <>
      <LocalAccountLink service={service} />
      <DesktopDevices />
    </>
  );
}

/**
 * Web 设置壳的「账号与设备」页：账号、我的电脑入口、本机设备与批准开关。
 * `hasComputer` 为 false（地址没指明电脑）时没有设备可管，设备一节提示先打开一台电脑。
 */
export function WebSettingsAccount({
  service,
  hasComputer,
}: {
  service: URL;
  hasComputer: boolean;
}) {
  return (
    <>
      <h1 className="m-0 text-title-lg font-semibold">账号与设备</h1>
      <AccountSection service={service} />
      <section aria-labelledby="web-devices-heading" className="flex flex-col gap-2.5">
        <h2 id="web-devices-heading" className="m-0 text-body font-semibold">
          这台电脑
        </h2>
        {hasComputer ? (
          <ThisComputer service={service} />
        ) : (
          <p className="m-0 text-body-sm text-fg-subtle">
            先在「我的电脑」打开一台电脑，再回到这里管理它的设备。
          </p>
        )}
      </section>
    </>
  );
}
