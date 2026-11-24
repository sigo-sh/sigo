import type { TrustedDevices } from "@herdbeat/access/contract";
import type { TerminalDirectory } from "@herdbeat/terminals/contract";
import { terminalHref } from "@herdbeat/terminals/contract";
import { environmentHref } from "./relay-route.js";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  DataTable,
  EmptyState,
  ListRow,
  ListRowGroup,
  PageHeader,
  Panel,
  type DataTableColumn,
} from "./ui/index.js";

export function DeviceList({
  devices,
  pending,
  failed,
  onRevoke,
}: {
  devices: TrustedDevices;
  pending: boolean;
  failed: boolean;
  onRevoke: (deviceId: string) => void;
}) {
  return (
    <section aria-label="Trusted devices" className="flex flex-col gap-4">
      <PageHeader title="Trusted devices" />
      <Panel flush>
        {failed && (
          <div className="p-panel-p">
            <Alert variant="destructive">
              <AlertDescription>Could not revoke access. Try again.</AlertDescription>
            </Alert>
          </div>
        )}
        <div className="p-panel-p">
          <ListRowGroup>
            {devices.deviceIds.map((deviceId) => (
              <ListRow
                key={deviceId}
                title={<code id={`device-${deviceId}`}>{deviceId}</code>}
                trailing={
                  deviceId === devices.currentDeviceId ? (
                    <Badge color="green">This browser</Badge>
                  ) : (
                    <Button
                      type="button"
                      variant="secondary"
                      size="small"
                      aria-describedby={`device-${deviceId}`}
                      disabled={pending}
                      onClick={() => onRevoke(deviceId)}
                    >
                      Revoke access
                    </Button>
                  )
                }
              />
            ))}
          </ListRowGroup>
        </div>
      </Panel>
    </section>
  );
}

type Terminal = TerminalDirectory["cores"][number]["terminals"][number];

const terminalColumns = (
  environmentId: string,
  coreId: string,
): readonly DataTableColumn<Terminal>[] => [
  {
    id: "terminal",
    header: "Terminal",
    cell: (terminal) => {
      const title = terminal.name || terminal.title || terminal.address;
      return terminal.state === "live" ? (
        <a
          href={environmentHref(
            terminalHref({
              environmentId,
              coreId,
              address: terminal.address,
            }),
          )}
        >
          {title}
        </a>
      ) : (
        title
      );
    },
  },
  {
    id: "address",
    header: "Address",
    cell: (terminal) => <code>{terminal.address}</code>,
  },
  {
    id: "state",
    header: "State",
    cell: (terminal) =>
      terminal.state === "live" ? (
        <Badge color="green">Running</Badge>
      ) : (
        <Badge>Finished</Badge>
      ),
  },
];

export function TerminalList({ directory }: { directory: TerminalDirectory }) {
  const isEmpty = directory.cores.every(({ terminals }) => terminals.length === 0);
  return (
    <section aria-label="Terminals" className="flex flex-col gap-4">
      <PageHeader title="Terminals" />
      {isEmpty ? (
        <Panel>
          <EmptyState>There are no running terminals in this environment.</EmptyState>
        </Panel>
      ) : (
        directory.cores.map(({ coreId, terminals }) => (
          <Panel
            key={coreId}
            title={
              <>
                Core <code>{coreId}</code>
              </>
            }
            flush
          >
            <DataTable
              aria-label={`Core ${coreId} terminals`}
              columns={terminalColumns(directory.environmentId, coreId)}
              data={terminals}
              getRowKey={(terminal) => terminal.address}
              emptyState={<EmptyState>No terminals in this core.</EmptyState>}
            />
          </Panel>
        ))
      )}
    </section>
  );
}
