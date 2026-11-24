import type { TerminalDirectory } from "@herdbeat/terminals/contract";
import { terminalHref } from "@herdbeat/terminals/contract";

import { environmentHref } from "./relay-route.ts";
import {
  Badge,
  DataTable,
  EmptyState,
  PageHeader,
  Panel,
  type DataTableColumn,
} from "./ui/index.ts";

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
      terminal.state === "live" ? <Badge color="green">Running</Badge> : <Badge>Finished</Badge>,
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
