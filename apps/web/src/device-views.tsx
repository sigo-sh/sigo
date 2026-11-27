import type { DeviceKind, TrustedDevice, TrustedDevices } from "@sigo/access/contract";

import { LaptopIcon } from "./features/account/account-chrome.tsx";
import { Alert, AlertDescription, Button, cn } from "./ui/index.ts";

// 设备列表与「新设备已连接」提示，对照 DeskDevices 画板「能访问这台电脑的设备」一节。

export const KIND_LABELS: Record<DeviceKind, string> = {
  phone: "手机",
  tablet: "平板",
  computer: "电脑",
  browser: "浏览器",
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
  const date = new Date(at);
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

function ago(at: number, now: number) {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 2) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.floor(hours / 24)} 天前`;
}

function deviceName(device: TrustedDevice) {
  return device.name ?? "未命名设备";
}

function describe(device: TrustedDevice, now: number) {
  const kind = device.kind ? KIND_LABELS[device.kind] : "设备";
  const via = device.addedVia === "ticket" ? "扫码添加" : "账号登录";
  return {
    meta: `${kind} · ${via}${device.addedAt === null ? "" : ` · ${day(device.addedAt)}`}`,
    activity: device.online
      ? "在线"
      : device.lastActiveAt === null
        ? "尚未活跃"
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
      className="flex items-center gap-3.5 px-4 py-3.5 not-first:border-t not-first:border-hair"
    >
      <span className="grid size-8 flex-none place-items-center rounded-container bg-fill-2 text-muted-foreground">
        <DeviceIcon kind={device.kind} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span
            id={`device-${device.id}`}
            className="truncate text-body-lg font-medium text-foreground"
          >
            {name}
          </span>
          {current && <span className="text-body-sm text-muted-foreground">这个浏览器</span>}
        </span>
        <span className="text-body-sm text-muted-foreground">{meta}</span>
      </span>
      <span className="flex flex-none items-center gap-1.5 text-body-sm text-muted-foreground">
        <span
          aria-hidden="true"
          className={cn(
            "size-1.75 rounded-full",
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
          撤销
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
        能访问这台电脑的设备
      </h2>
      {failed && (
        <Alert variant="destructive">
          <AlertDescription>撤销没有完成，请重试。</AlertDescription>
        </Alert>
      )}
      <ul className="m-0 flex list-none flex-col overflow-hidden rounded-container border border-border p-0">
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

/** 「新设备已连接」：经账号自动信任、还没人确认的其他设备，每台一条，可选「是我」或「不是我，撤销」。 */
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
    <div className="flex flex-col overflow-hidden rounded-container border border-border">
      {failed && (
        <Alert variant="destructive">
          <AlertDescription>操作没有完成，请重试。</AlertDescription>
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

/** 一条「新设备已连接」横幅。 */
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
      className="flex items-center gap-3 bg-accent-dim px-4 py-3 text-body not-first:border-t not-first:border-hair"
    >
      <span className="flex-none text-accent">
        <DeviceIcon kind={device.kind} />
      </span>
      <span className="flex-1">{deviceName(device)} 刚通过你的账号连上这台电脑。</span>
      <Button
        type="button"
        variant="ghost"
        size="small"
        disabled={pending}
        onClick={() => onConfirm(device.id)}
      >
        是我
      </Button>
      <Button
        type="button"
        variant="outline"
        size="small"
        disabled={pending}
        onClick={() => onRevoke(device.id)}
      >
        不是我，撤销
      </Button>
    </div>
  );
}
