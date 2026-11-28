import { Alert, AlertDescription, Button, Skeleton } from "../../ui/index.ts";
import { ApprovalBanner, ApprovalPolicyRow } from "./approval-views.tsx";
import { AddPhoneButton } from "./desktop-add-phone.tsx";
import { DeviceRow, NewDeviceBanner } from "./device-views.tsx";
import { useOwnerDeviceAction, useOwnerDevices } from "./owner-devices.ts";
import { RevokedDevices } from "./revoked-devices.tsx";

// 本机主人的「能访问这台电脑的设备」：DeskDevices 画板的设备一节，桌面与本机浏览器共用。数据与操作都经
// Companion 的 `/api/access/*` 写环境本地，横幅、设备行、撤销过的设备和「新设备需批准」开关放在同一个框里。

/** 设置页里的设备一节。 */
export function DesktopDevices() {
  const devices = useOwnerDevices();
  const act = useOwnerDeviceAction();
  const data = devices.data;
  const unconfirmed = data?.devices.filter(({ confirmed }) => !confirmed) ?? [];
  return (
    <section aria-labelledby="local-devices-heading" className="flex flex-col gap-2.5">
      <div className="flex items-center gap-3">
        <h2 id="local-devices-heading" className="m-0 flex-1 text-body font-semibold">
          能访问这台电脑的设备
        </h2>
        <AddPhoneButton />
      </div>
      {act.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            操作没有完成，设备或请求可能已变化，请看过最新列表后重试。
          </AlertDescription>
        </Alert>
      )}
      {devices.isPending && <Skeleton className="h-15.5 w-full" />}
      {!data && devices.isError && (
        <div className="flex flex-col items-start gap-2">
          <Alert variant="destructive">
            <AlertDescription>读不到本机设备：Sigo 的后台服务没有响应。</AlertDescription>
          </Alert>
          <Button type="button" variant="secondary" onClick={() => void devices.refetch()}>
            重试
          </Button>
        </div>
      )}
      {data && (
        <div className="flex flex-col overflow-hidden rounded-container border border-line text-body">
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
            <p className="m-0 px-4 py-3.5 not-first:border-t not-first:border-line-hair">
              还没有设备能访问这台电脑。登录同一账号的手机或浏览器打开这台电脑后会出现在这里。
            </p>
          ) : (
            <ul className="m-0 list-none p-0 not-first:border-t not-first:border-line-hair">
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
          <RevokedDevices
            devices={data.revoked}
            pending={act.isPending}
            onRestore={(deviceId) => act.mutate({ action: "restore", deviceId })}
          />
          <div className="border-t border-line px-4 py-3.5">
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

/** 待处理的设备通知数（新设备待确认、批准请求）：工作台的账号入口上带角标。没有本机环境连接时为 0。 */
export function useDeviceNoticeCount() {
  const data = useOwnerDevices().data;
  if (!data) return 0;
  return data.approvals.length + data.devices.filter(({ confirmed }) => !confirmed).length;
}
