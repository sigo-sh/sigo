import type { RevokedDevice } from "@sigo/access/contract";

import { Button } from "../../ui/index.ts";

// Revoked or denied devices and "Restore" (UI entry point for `sigo devices restore`). DeskDevices omits
// this section; it reuses device-row styling inside the devices card with the deviation recorded in
// manifest (SIGO-166). Revocation deletes the device record, leaving only its ID and revocation time.

const SHORT_ID = 12;

function day(at: number) {
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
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
      aria-label="Revoked or denied devices"
      className="flex flex-col border-t border-line px-4 py-3.5"
    >
      <p className="m-0 text-body-sm text-fg-muted">
        Revoked or denied ({devices.length}). Your account cannot authorize them again; restore if
        revoked by mistake.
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
              <span className="text-body-sm text-fg-muted">Revoked {day(revokedAt)}</span>
            </span>
            <Button
              type="button"
              variant="outline"
              size="small"
              disabled={pending}
              onClick={() => onRestore(id)}
            >
              Restore
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
