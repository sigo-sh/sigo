import type { DeviceKind, TrustedDevice } from "@herdbeat/access/contract";
import { Access, MIN_DEVICE_PREFIX, type NewDevice } from "@herdbeat/access/server";
import { Notifications } from "@herdbeat/notifications/server";

// `herdbeat devices`：环境本机查看能访问这台电脑的设备，对「新设备已连接」选「是我」或撤销。
// 本机持有状态目录即为所有者，不需要设备证明；撤销与 Web 上的撤销同一事务语义，并删除推送登记。

const KIND_LABELS: Record<DeviceKind, string> = {
  phone: "手机",
  tablet: "平板",
  computer: "电脑",
  browser: "浏览器",
};
const SHORT_ID = 12;
const USAGE = "用法：herdbeat devices [confirm <设备> | revoke <设备>]";

function kindLabel(kind: DeviceKind | null) {
  return kind ? KIND_LABELS[kind] : "设备";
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

function describe(device: Omit<TrustedDevice, "online">, now: number) {
  const via = device.addedVia === "account" ? "账号登录" : "邀请码";
  return [
    device.id.slice(0, SHORT_ID),
    device.name ?? "未命名设备",
    kindLabel(device.kind),
    device.addedAt === null ? via : `${via} · ${day(device.addedAt)}`,
    device.lastActiveAt === null ? "尚未活跃" : `最近活跃 ${ago(device.lastActiveAt, now)}`,
    ...(device.confirmed ? [] : ["新设备，待确认"]),
  ].join("  ");
}

/** 守护进程在新设备首次经账号接入时打印的本机提示。 */
export function newDeviceNotice({ id, label }: NewDevice): string {
  const short = id.slice(0, SHORT_ID);
  const name = label ? `${label.name}（${kindLabel(label.kind)}）` : "一台未命名设备";
  return [
    `新设备已连接：${name}刚通过你的账号连上这台电脑。`,
    `是你就运行 herdbeat devices confirm ${short}；不是你运行 herdbeat devices revoke ${short} 立即撤销。`,
  ].join("\n");
}

/** 执行 `herdbeat devices …`，返回进程退出码。 */
export function runDevicesCommand(stateDirectory: string, args: readonly string[]): number {
  const [action, target, ...rest] = args;
  const access = new Access(stateDirectory);
  try {
    if (action === undefined) {
      const devices = access.listDevices();
      if (devices.length === 0) {
        console.log("还没有设备能访问这台电脑。登录同一账号的设备打开这台电脑后会出现在这里。");
        return 0;
      }
      const now = Date.now();
      console.log(`能访问这台电脑的设备（${devices.length} 台）：`);
      for (const device of devices) console.log(`  ${describe(device, now)}`);
      return 0;
    }
    if ((action !== "confirm" && action !== "revoke") || target === undefined || rest.length) {
      console.error(USAGE);
      return 1;
    }
    const match = access.findLocalDevice(target);
    if (match === "ambiguous") {
      console.error(`有多台设备以 ${target} 开头，请多输入几位。`);
      return 1;
    }
    if (match === "not_found") {
      console.error(
        `没有找到设备 ${target}（至少输入 ${MIN_DEVICE_PREFIX} 位）。运行 herdbeat devices 查看。`,
      );
      return 1;
    }
    const { device } = match;
    const name = device.name ?? "未命名设备";
    if (action === "confirm") {
      access.confirmLocalDevice(device.id);
      console.log(`已确认 ${name} 是你的设备。`);
      return 0;
    }
    access.revokeLocalDevice(device.id);
    // 推送登记跟随撤销删除；守护进程的推送轮询也会清掉不再受信设备的登记。
    const notifications = new Notifications(stateDirectory, undefined);
    try {
      notifications.revoke(device.id);
    } finally {
      notifications.close();
    }
    console.log(`已撤销 ${name}：它在这台电脑上的会话已断开，账号也不能再让它重新接入。`);
    return 0;
  } finally {
    access.close();
  }
}
