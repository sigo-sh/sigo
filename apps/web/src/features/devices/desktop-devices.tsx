import { Alert, AlertDescription, Button, Skeleton } from "../../ui/index.ts";
import { ApprovalBanner, ApprovalPolicyRow } from "./approval-views.tsx";
import { AddPhoneButton } from "./desktop-add-phone.tsx";
import { DeviceRow, NewDeviceBanner } from "./device-views.tsx";
import { useOwnerDeviceAction, useOwnerDevices } from "./owner-devices.ts";
import { RevokedDevices } from "./revoked-devices.tsx";

// Local owner's "Devices that can access this computer": devices section from DeskDevices, shared between
// Desktop and local browser. Data and actions write locally to the environment via Companion `/api/access/*`;
// banners, device rows, revoked devices, and the "New-device approval" toggle live in one card.

/** Devices section in settings. */
export function DesktopDevices() {
  const devices = useOwnerDevices();
  const act = useOwnerDeviceAction();
  const data = devices.data;
  const unconfirmed = data?.devices.filter(({ confirmed }) => !confirmed) ?? [];
  return (
    <section aria-labelledby="local-devices-heading" className="flex flex-col gap-2.5">
      <div className="flex items-center gap-3">
        <h2 id="local-devices-heading" className="m-0 flex-1 text-body font-semibold">
          Devices that can access this computer
        </h2>
        <AddPhoneButton />
      </div>
      {act.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            Action did not complete. The device or request may have changed—check the updated list
            and try again.
          </AlertDescription>
        </Alert>
      )}
      {devices.isPending && <Skeleton className="h-15.5 w-full" />}
      {!data && devices.isError && (
        <div className="flex flex-col items-start gap-2">
          <Alert variant="destructive">
            <AlertDescription>
              Could not read local devices: Sigo's background service did not respond.
            </AlertDescription>
          </Alert>
          <Button type="button" variant="secondary" onClick={() => void devices.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {data && (
        <div className="flex flex-col overflow-hidden rounded-card border border-line text-body">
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
              No devices can access this computer yet. Phones or browsers signed in to the same
              account will appear here after opening this computer.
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

/** Pending device notice count (unconfirmed new devices + approval requests) shown as a badge on the workbench account entry; 0 when disconnected from local environment. */
export function useDeviceNoticeCount() {
  const data = useOwnerDevices().data;
  if (!data) return 0;
  return data.approvals.length + data.devices.filter(({ confirmed }) => !confirmed).length;
}
