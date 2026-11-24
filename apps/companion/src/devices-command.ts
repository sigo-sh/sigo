import type { DeviceKind, PendingApproval, TrustedDevice } from "@herdbeat/access/contract";
import { Access, MIN_DEVICE_PREFIX, type NewDevice } from "@herdbeat/access/server";
import { Notifications } from "@herdbeat/notifications/server";

// `herdbeat devices`：环境本机查看能访问这台电脑的设备，对「新设备已连接」选「是我」或撤销，
// 核对码一致后批准或拒绝新设备的访问请求，开关「新设备需批准」，以及解除误撤销或误拒绝。
// 本机持有状态目录即为所有者，不需要设备证明；撤销、批准与 Web 上的同一事务语义，撤销时删除推送登记。

const KIND_LABELS: Record<DeviceKind, string> = {
  phone: "手机",
  tablet: "平板",
  computer: "电脑",
  browser: "浏览器",
};
const SHORT_ID = 12;
const USAGE =
  "用法：herdbeat devices [confirm <设备> | revoke <设备> | restore <设备> | approve <设备> | deny <设备> | approval on|off]";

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
  const via = device.addedVia === "ticket" ? "扫码添加" : "账号登录";
  return [
    device.id.slice(0, SHORT_ID),
    device.name ?? "未命名设备",
    kindLabel(device.kind),
    device.addedAt === null ? via : `${via} · ${day(device.addedAt)}`,
    device.lastActiveAt === null ? "尚未活跃" : `最近活跃 ${ago(device.lastActiveAt, now)}`,
    ...(device.confirmed ? [] : ["新设备，待确认"]),
  ].join("  ");
}

function describeRequest(request: PendingApproval, now: number) {
  const minutes = Math.max(1, Math.ceil((request.expiresAt - now) / 60_000));
  return [
    request.deviceId.slice(0, SHORT_ID),
    request.name ?? "未命名设备",
    kindLabel(request.kind),
    `核对码 ${request.code}`,
    `${minutes} 分钟后失效`,
  ].join("  ");
}

/** 守护进程在「新设备需批准」时收到请求后打印的本机提示。 */
export function approvalRequestNotice(request: PendingApproval): string {
  const short = request.deviceId.slice(0, SHORT_ID);
  const name = request.name ? `${request.name}（${kindLabel(request.kind)}）` : "一台未命名设备";
  return [
    `${name}请求访问这台电脑，核对码 ${request.code}（10 分钟内有效）。`,
    `和设备上显示的码一致就运行 herdbeat devices approve ${short}；不是你运行 herdbeat devices deny ${short}。`,
  ].join("\n");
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

function list(access: Access): number {
  const now = Date.now();
  const policy = access.policy();
  console.log(
    `新设备需批准：${policy === "approve" ? "开启" : "关闭"}（herdbeat devices approval on|off）`,
  );
  const requests = access.pendingApprovals();
  if (requests.length) {
    console.log(`等待批准（${requests.length} 台），核对码与设备上显示的一致才批准：`);
    for (const request of requests) console.log(`  ${describeRequest(request, now)}`);
  }
  const devices = access.listDevices();
  if (devices.length === 0) {
    console.log("还没有设备能访问这台电脑。登录同一账号的设备打开这台电脑后会出现在这里。");
  } else {
    console.log(`能访问这台电脑的设备（${devices.length} 台）：`);
    for (const device of devices) console.log(`  ${describe(device, now)}`);
  }
  const revoked = access.revokedDevices();
  if (revoked.length) {
    console.log(
      `已撤销或拒绝（${revoked.length} 台），账号不能让它们再接入；误操作时运行 herdbeat devices restore <设备>：`,
    );
    for (const { id, revokedAt } of revoked)
      console.log(`  ${id.slice(0, SHORT_ID)}  ${day(revokedAt)}撤销`);
  }
  return 0;
}

/** 解除撤销：设备之后能再经账号接入，开着「新设备需批准」时仍要核对码。 */
function restore(access: Access, target: string): number {
  const match = access.findRevokedDevice(target);
  if (match === "ambiguous") {
    console.error(`有多台撤销过的设备以 ${target} 开头，请多输入几位。`);
    return 1;
  }
  if (match === "not_found") {
    console.error(
      `没有找到撤销过的设备 ${target}（至少输入 ${MIN_DEVICE_PREFIX} 位）。运行 herdbeat devices 查看。`,
    );
    return 1;
  }
  access.restoreLocalDevice(match.id);
  console.log(
    `已解除撤销 ${match.id.slice(0, SHORT_ID)}：它可以再登录你的账号打开这台电脑${
      access.policy() === "approve" ? "，核对码一致并批准后才能访问" : ""
    }。`,
  );
  return 0;
}

function changePolicy(access: Access, value: string | undefined): number {
  if (value !== "on" && value !== "off") {
    console.error(USAGE);
    return 1;
  }
  access.setLocalPolicy(value === "on" ? "approve" : "trust");
  console.log(
    value === "on"
      ? "已开启「新设备需批准」：登录你账号的新设备要核对码、经批准后才能连接。"
      : "已关闭「新设备需批准」：登录你账号的新设备可以直接连接，这台电脑会提示「新设备已连接」。",
  );
  return 0;
}

function decide(access: Access, action: "approve" | "deny", target: string): number {
  const match = access.findLocalApproval(target);
  if (match === "ambiguous") {
    console.error(`有多个请求以 ${target} 开头，请多输入几位。`);
    return 1;
  }
  if (match === "not_found") {
    console.error(
      `没有找到等待批准的设备 ${target}（请求可能已过期或已处理，至少输入 ${MIN_DEVICE_PREFIX} 位）。运行 herdbeat devices 查看。`,
    );
    return 1;
  }
  const { request } = match;
  const name = request.name ?? "未命名设备";
  if (action === "approve") {
    if (!access.approveLocal(request.deviceId)) {
      console.error(`${name} 的请求已过期，请让设备重新请求后再核对。`);
      return 1;
    }
    console.log(`已批准 ${name}：它现在能访问这台电脑。`);
    return 0;
  }
  access.denyLocal(request.deviceId);
  console.log(`已拒绝 ${name}：它不能访问这台电脑，账号也不能再让它接入。`);
  return 0;
}

/** 执行 `herdbeat devices …`，返回进程退出码。 */
export function runDevicesCommand(stateDirectory: string, args: readonly string[]): number {
  const [action, target, ...rest] = args;
  const access = new Access(stateDirectory);
  try {
    if (action === undefined) return list(access);
    if (action === "approval" && !rest.length) return changePolicy(access, target);
    if (action === "restore" && target !== undefined && !rest.length)
      return restore(access, target);
    if ((action === "approve" || action === "deny") && target !== undefined && !rest.length)
      return decide(access, action, target);
    if ((action !== "confirm" && action !== "revoke") || target === undefined || rest.length) {
      console.error(USAGE);
      return 1;
    }
    return confirmOrRevoke(stateDirectory, access, action, target);
  } finally {
    access.close();
  }
}

function confirmOrRevoke(
  stateDirectory: string,
  access: Access,
  action: "confirm" | "revoke",
  target: string,
): number {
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
  console.log(
    `已撤销 ${name}：它在这台电脑上的会话已断开，账号也不能再让它重新接入（误撤销时运行 herdbeat devices restore 解除）。`,
  );
  return 0;
}
