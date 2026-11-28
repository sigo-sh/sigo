import type { RevokedDevice } from "@sigo/access/contract";

import { Button } from "../../ui/index.ts";

// 撤销或拒绝过的设备与「解除撤销」（`sigo devices restore` 的页面入口）。DeskDevices 画板没有这一块，
// 沿用设备行的样式放在设备框里，偏差记在 manifest（SIGO-166）。撤销时设备记录已删除，只剩标识与撤销时间。

const SHORT_ID = 12;

function day(at: number) {
  const date = new Date(at);
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export function RevokedDevices({
  devices,
  pending,
  onRestore,
}: {
  devices: RevokedDevice[];
  pending: boolean;
  onRestore: (deviceId: string) => void;
}) {
  if (devices.length === 0) return null;
  return (
    <section
      aria-label="已撤销或拒绝的设备"
      className="flex flex-col border-t border-line px-4 py-3.5"
    >
      <p className="m-0 text-body-sm text-fg-muted">
        已撤销或拒绝（{devices.length} 台），账号不能让它们再接入；误操作时解除撤销。
      </p>
      <ul className="m-0 list-none p-0">
        {devices.map(({ id, revokedAt }) => (
          <li
            key={id}
            aria-label={id.slice(0, SHORT_ID)}
            className="flex items-center gap-3.5 pt-2.5"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate font-mono text-body">{id.slice(0, SHORT_ID)}</span>
              <span className="text-body-sm text-fg-muted">{day(revokedAt)}撤销</span>
            </span>
            <Button
              type="button"
              variant="outline"
              size="small"
              disabled={pending}
              onClick={() => onRestore(id)}
            >
              解除撤销
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
