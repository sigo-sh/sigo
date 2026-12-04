import type { DeviceKind, TrustedDevice, TrustedDevices } from "@sigo/access/contract";

import { Alert, AlertDescription, Button, cn } from "../../ui/index.ts";
import { LaptopIcon } from "../account/account-chrome.tsx";

// Device list and "new device connected" notices, matching the "Devices that can access this computer" section of DeskDevices.

export const KIND_LABELS: Record<DeviceKind, string> = {
  phone: "Phone",
  tablet: "Tablet",
  computer: "Computer",
  browser: "Browser",
};

function PhoneIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      aria-hidden="true"
    >
      <rect x="4.5" y="1.5" width="7" height="13" rx="1.6" />
      <path d="M7 12.5h2" />
    </svg>
  );
}

function BrowserIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6" />
      <path d="M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12" />
    </svg>
  );
}

export function DeviceIcon({ kind }: { kind: DeviceKind | null }) {
  if (kind === "browser") return <BrowserIcon />;
  if (kind === "computer") return <LaptopIcon size={16} />;
  return <PhoneIcon />;
}

function day(at: number) {
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function ago(at: number, now: number) {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 2) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function deviceName(device: TrustedDevice) {
  return device.name ?? "Unnamed device";
}

function describe(device: TrustedDevice, now: number) {
  const kind = device.kind ? KIND_LABELS[device.kind] : "Device";
  const via = device.addedVia === "ticket" ? "QR code added" : "Account sign-in";
  return {
    meta: `${kind} · ${via}${device.addedAt === null ? "" : ` · ${day(device.addedAt)}`}`,
    activity: device.online
      ? "Online"
      : device.lastActiveAt === null
        ? "Never active"
        : ago(device.lastActiveAt, now),
  };
}

export function DeviceRow({
  device,
  current,
  now,
  pending,
  onRevoke,
}: {
  device: TrustedDevice;
  current: boolean;
  now: number;
  pending: boolean;
  onRevoke: (deviceId: string) => void;
}) {
  const name = deviceName(device);
  const { meta, activity } = describe(device, now);
  return (
    <li
      aria-label={name}
      className="flex items-center gap-3.5 px-4 py-3.5 not-first:border-t not-first:border-line-hair"
    >
      <span className="grid size-8 flex-none place-items-center rounded-tile bg-fill-regular text-fg-muted">
        <DeviceIcon kind={device.kind} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span id={`device-${device.id}`} className="truncate text-body-lg font-medium text-fg">
            {name}
          </span>
          {current && <span className="text-body-sm text-fg-muted">This browser</span>}
        </span>
        <span className="text-body-sm text-fg-muted">{meta}</span>
      </span>
      <span className="flex flex-none items-center gap-1.5 text-body-sm text-fg-muted">
        <span
          aria-hidden="true"
          className={cn(
            "size-1.75 rounded-capsule",
            device.online ? "bg-status-done" : "bg-status-idle",
          )}
        />
        {activity}
      </span>
      {!current && (
        <Button
          type="button"
          variant="outline"
          size="small"
          aria-describedby={`device-${device.id}`}
          disabled={pending}
          onClick={() => onRevoke(device.id)}
        >
          Revoke
        </Button>
      )}
    </li>
  );
}

export function DeviceList({
  devices,
  now,
  pending,
  failed,
  onRevoke,
}: {
  devices: TrustedDevices;
  now: number;
  pending: boolean;
  failed: boolean;
  onRevoke: (deviceId: string) => void;
}) {
  return (
    <section aria-labelledby="devices-heading" className="flex flex-col gap-3">
      <h2 id="devices-heading" className="m-0 text-title font-semibold">
        Devices that can access this computer
      </h2>
      {failed && (
        <Alert variant="destructive">
          <AlertDescription>Failed to revoke device. Please try again.</AlertDescription>
        </Alert>
      )}
      <ul className="m-0 flex list-none flex-col overflow-hidden rounded-card border border-line p-0">
        {devices.devices.map((device) => (
          <DeviceRow
            key={device.id}
            device={device}
            current={device.id === devices.currentDeviceId}
            now={now}
            pending={pending}
            onRevoke={onRevoke}
          />
        ))}
      </ul>
    </section>
  );
}

/** "New device connected": other devices auto-trusted via Account awaiting confirmation, one banner each with "That's me" or "Not me, revoke". */
export function NewDeviceNotices({
  devices,
  pending,
  failed,
  onConfirm,
  onRevoke,
}: {
  devices: readonly TrustedDevice[];
  pending: boolean;
  failed: boolean;
  onConfirm: (deviceId: string) => void;
  onRevoke: (deviceId: string) => void;
}) {
  if (devices.length === 0 && !failed) return null;
  return (
    <div className="flex flex-col overflow-hidden rounded-card border border-line">
      {failed && (
        <Alert variant="destructive">
          <AlertDescription>Action did not complete. Please try again.</AlertDescription>
        </Alert>
      )}
      {devices.map((device) => (
        <NewDeviceBanner
          key={device.id}
          device={device}
          pending={pending}
          onConfirm={onConfirm}
          onRevoke={onRevoke}
        />
      ))}
    </div>
  );
}

/** Single "new device connected" banner. */
export function NewDeviceBanner({
  device,
  pending,
  onConfirm,
  onRevoke,
}: {
  device: TrustedDevice;
  pending: boolean;
  onConfirm: (deviceId: string) => void;
  onRevoke: (deviceId: string) => void;
}) {
  return (
    <div
      role="status"
      className="flex items-center gap-3 bg-accent-dim px-4 py-3 text-body not-first:border-t not-first:border-line-hair"
    >
      <span className="flex-none text-accent">
        <DeviceIcon kind={device.kind} />
      </span>
      <span className="flex-1">
        {deviceName(device)} just connected to this computer through your account.
      </span>
      <Button
        type="button"
        variant="ghost"
        size="small"
        disabled={pending}
        onClick={() => onConfirm(device.id)}
      >
        That's me
      </Button>
      <Button
        type="button"
        variant="outline"
        size="small"
        disabled={pending}
        onClick={() => onRevoke(device.id)}
      >
        Not me, revoke
      </Button>
    </div>
  );
}
