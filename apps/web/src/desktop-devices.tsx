import { ApprovalBanner, ApprovalPolicyRow, ApprovalRequests } from "./approval-views.tsx";
import { AddPhoneButton } from "./desktop-add-phone.tsx";
import { DeviceRow, NewDeviceBanner, NewDeviceNotices } from "./device-views.tsx";
import { Alert, AlertDescription, Button, Skeleton } from "./ui/index.ts";
import { useDesktopAccount, useLocalDeviceAction, useLocalDevices } from "./use-desktop.ts";

// 桌面上的「能访问这台电脑的设备」：DeskDevices 画板的设备一节。数据与操作都在环境本机，
// 横幅、设备行和「新设备需批准」开关放在同一个框里。

/** 设置页里的设备一节。 */
export function DesktopDevices() {
  const devices = useLocalDevices();
  const act = useLocalDeviceAction();
  const account = useDesktopAccount().data;
  const data = devices.data;
  const unconfirmed = data?.devices.filter(({ confirmed }) => !confirmed) ?? [];
  return (
    <section aria-labelledby="local-devices-heading" className="flex flex-col gap-2.5">
      <div className="flex items-center gap-3">
        <h2 id="local-devices-heading" className="m-0 flex-1 text-[13px] font-semibold">
          能访问这台电脑的设备
        </h2>
        {account?.kind === "signed_in" && <AddPhoneButton account={account} />}
      </div>
      {act.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            操作没有完成，设备或请求可能已变化，请看过最新列表后重试。
          </AlertDescription>
        </Alert>
      )}
      {devices.isPending && <Skeleton className="h-[62px] w-full" />}
      {!data && devices.isError && (
        <div className="flex flex-col items-start gap-2">
          <Alert variant="destructive">
            <AlertDescription>读不到本机设备：Herdbeat 的后台服务没有响应。</AlertDescription>
          </Alert>
          <Button type="button" variant="secondary" onClick={() => void devices.refetch()}>
            重试
          </Button>
        </div>
      )}
      {data && (
        <div className="flex flex-col overflow-hidden rounded-container border border-border text-[13px]">
          {unconfirmed.map((device) => (
            <NewDeviceBanner
              key={device.id}
              device={device}
              pending={act.isPending}
              onConfirm={(deviceId) => act.mutate({ action: "confirm", deviceId })}
              onRevoke={(deviceId) => act.mutate({ action: "revoke", deviceId })}
            />
          ))}
          {data.approvals.map((request) => (
            <ApprovalBanner
              key={request.deviceId}
              request={request}
              now={devices.dataUpdatedAt}
              pending={act.isPending}
              onApprove={(deviceId) => act.mutate({ action: "approve", deviceId })}
              onDeny={(deviceId) => act.mutate({ action: "deny", deviceId })}
            />
          ))}
          {data.devices.length === 0 ? (
            <p className="m-0 px-4 py-3.5 not-first:border-t not-first:border-border">
              还没有设备能访问这台电脑。登录同一账号的手机或浏览器打开这台电脑后会出现在这里。
            </p>
          ) : (
            <ul className="m-0 list-none p-0 not-first:border-t not-first:border-border">
              {data.devices.map((device) => (
                <DeviceRow
                  key={device.id}
                  device={device}
                  current={false}
                  now={devices.dataUpdatedAt}
                  pending={act.isPending}
                  onRevoke={(deviceId) => act.mutate({ action: "revoke", deviceId })}
                />
              ))}
            </ul>
          )}
          <div className="border-t border-border px-4 py-3.5">
            <ApprovalPolicyRow
              policy={data.policy}
              pending={act.isPending}
              onChange={(policy) => act.mutate({ action: "policy", policy })}
            />
          </div>
        </div>
      )}
    </section>
  );
}

/** 工作台顶部：新设备与批准请求要及时处理，不必先打开设置页。 */
export function DesktopDeviceNotices() {
  const devices = useLocalDevices();
  const act = useLocalDeviceAction();
  const data = devices.data;
  if (!data) return null;
  return (
    <>
      <ApprovalRequests
        requests={data.approvals}
        now={devices.dataUpdatedAt}
        pending={act.isPending}
        failed={act.isError}
        onApprove={(deviceId) => act.mutate({ action: "approve", deviceId })}
        onDeny={(deviceId) => act.mutate({ action: "deny", deviceId })}
      />
      <NewDeviceNotices
        devices={data.devices.filter(({ confirmed }) => !confirmed)}
        pending={act.isPending}
        failed={false}
        onConfirm={(deviceId) => act.mutate({ action: "confirm", deviceId })}
        onRevoke={(deviceId) => act.mutate({ action: "revoke", deviceId })}
      />
    </>
  );
}
