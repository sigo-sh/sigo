import type { AccessPolicy, PendingApproval } from "@sigo/access/contract";

import { Alert, AlertDescription, Button, Switch } from "../../ui/index.ts";
import type { WaitingApproval } from "../environment/remote-access.ts";
import { DeviceIcon, KIND_LABELS } from "./device-views.tsx";

// 「新设备需批准」：受信设备上的请求横幅与开关（DeskDevices 画板 showRequest 分支与底部开关），
// 以及新设备的等待批准页（IOSStateApproval 画板的 Web 对应）。

function minutesLeft(expiresAt: number, now: number) {
  return Math.max(1, Math.ceil((expiresAt - now) / 60_000));
}

/** 「X 请求访问」：核对新设备上显示的码，一致才批准。 */
export function ApprovalRequests({
  requests,
  now,
  pending,
  failed,
  onApprove,
  onDeny,
}: {
  requests: readonly PendingApproval[];
  now: number;
  pending: boolean;
  failed: boolean;
  onApprove: (deviceId: string) => void;
  onDeny: (deviceId: string) => void;
}) {
  if (requests.length === 0 && !failed) return null;
  return (
    <div className="flex flex-col overflow-hidden rounded-container border border-border">
      {failed && (
        <Alert variant="destructive">
          <AlertDescription>操作没有完成，请求可能已过期，请重试。</AlertDescription>
        </Alert>
      )}
      {requests.map((request) => (
        <ApprovalBanner
          key={request.deviceId}
          request={request}
          now={now}
          pending={pending}
          onApprove={onApprove}
          onDeny={onDeny}
        />
      ))}
    </div>
  );
}

/** 一条「X 请求访问」横幅（DeskDevices 画板 showRequest）：琥珀底，核对码等宽显示。 */
export function ApprovalBanner({
  request,
  now,
  pending,
  onApprove,
  onDeny,
}: {
  request: PendingApproval;
  now: number;
  pending: boolean;
  onApprove: (deviceId: string) => void;
  onDeny: (deviceId: string) => void;
}) {
  const name = request.name ?? "未命名设备";
  const kind = request.kind ? KIND_LABELS[request.kind] : "设备";
  return (
    <div
      role="status"
      className="flex items-center gap-3.5 bg-status-attention-dim px-4 py-3.5 text-body not-first:border-t not-first:border-hair"
    >
      <span className="grid size-8 flex-none place-items-center rounded-container bg-fill-2 text-status-attention">
        <DeviceIcon kind={request.kind} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-medium text-foreground">{name} 请求访问</span>
        <span className="text-body-sm text-muted-foreground">
          核对{kind}上显示的码{" "}
          <span className="font-mono tracking-wider text-foreground">{request.code}</span> ·{" "}
          {minutesLeft(request.expiresAt, now)} 分钟后失效
        </span>
      </span>
      <Button
        type="button"
        variant="outline"
        size="small"
        disabled={pending}
        onClick={() => onDeny(request.deviceId)}
      >
        拒绝
      </Button>
      <Button
        type="button"
        variant="primary"
        size="small"
        disabled={pending}
        onClick={() => onApprove(request.deviceId)}
      >
        批准
      </Button>
    </div>
  );
}

/** 开关这一行：标题、说明与 role=switch。 */
export function ApprovalPolicyRow({
  policy,
  pending,
  onChange,
}: {
  policy: AccessPolicy;
  pending: boolean;
  onChange: (policy: AccessPolicy) => void;
}) {
  return (
    <div className="flex items-center gap-3.5">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-body-lg font-medium text-foreground">新设备需批准</span>
        <span className="text-body-sm text-muted-foreground">
          关闭时，登录你账号的设备可以直接连接。开启后，即使账号被盗，新设备也要在这里核对短码才能进来。
        </span>
      </span>
      <Switch
        aria-label="新设备需批准"
        checked={policy === "approve"}
        disabled={pending}
        onCheckedChange={(checked) => onChange(checked ? "approve" : "trust")}
      />
    </div>
  );
}

/** 「新设备需批准」开关：只在受信设备（或环境本机 CLI）上能改。 */
export function ApprovalPolicySwitch({
  policy,
  pending,
  failed,
  onChange,
}: {
  policy: AccessPolicy;
  pending: boolean;
  failed: boolean;
  onChange: (policy: AccessPolicy) => void;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-container border border-border px-4 py-3.5">
      {failed && (
        <Alert variant="destructive">
          <AlertDescription>开关没有改成，请重试。</AlertDescription>
        </Alert>
      )}
      <ApprovalPolicyRow policy={policy} pending={pending} onChange={onChange} />
    </div>
  );
}

/** 等待批准页：显示本设备算出的核对码，批准后自动打开（由环境查询轮询驱动）。 */
export function WaitingForApproval({
  environmentName,
  deviceName,
  waiting,
  now,
  cancelling,
  onCancel,
}: {
  environmentName: string;
  deviceName: string;
  waiting: WaitingApproval;
  now: number;
  cancelling: boolean;
  onCancel: () => void;
}) {
  return (
    <section
      aria-labelledby="approval-heading"
      className="mx-auto flex max-w-md flex-col gap-5 py-10"
    >
      <div className="flex flex-col gap-2">
        <h1 id="approval-heading" className="m-0 text-headline font-semibold">
          等待 {environmentName} 批准
        </h1>
        <p className="m-0 text-body-lg text-muted-foreground">
          这台电脑开了「新设备需批准」。在电脑或任意已连接的设备上核对下面的码。
        </p>
      </div>
      <div className="flex flex-col items-center gap-2 rounded-container border border-border px-4 py-5">
        <span id="verification-code-label" className="text-body-sm text-muted-foreground">
          核对码
        </span>
        <output
          aria-labelledby="verification-code-label"
          className="font-mono text-display font-semibold tracking-[0.12em] text-foreground"
        >
          {waiting.code}
        </output>
        <span className="text-body-sm text-muted-foreground">
          {minutesLeft(waiting.expiresAt, now)} 分钟后失效，过期会自动换一个
        </span>
      </div>
      <ol className="m-0 flex list-none flex-col gap-2 p-0 text-body">
        <li className="flex gap-2">
          <span className="text-muted-foreground">1</span>
          <span>电脑上 Sigo 会弹出「{deviceName} 请求访问」</span>
        </li>
        <li className="flex gap-2">
          <span className="text-muted-foreground">2</span>
          <span>码一致就点「批准」，这里会自动打开</span>
        </li>
      </ol>
      <div className="flex items-center justify-between gap-3">
        <span role="status" className="text-body text-muted-foreground">
          等待批准…
        </span>
        <Button
          type="button"
          variant="secondary"
          size="small"
          disabled={cancelling}
          onClick={onCancel}
        >
          取消
        </Button>
      </div>
    </section>
  );
}
