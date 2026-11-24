import type { TrustedDevices } from "@herdbeat/access/contract";
import type { TerminalDirectory } from "@herdbeat/terminals/contract";
import { terminalHref } from "@herdbeat/terminals/contract";
import { environmentHref } from "./relay-route.js";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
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
    <Card asChild>
      <section aria-labelledby="devices-heading">
        <CardHeader>
          <CardTitle>
            <h1 id="devices-heading">Trusted devices</h1>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {failed && (
            <Alert variant="destructive">
              <AlertDescription>Could not revoke access. Try again.</AlertDescription>
            </Alert>
          )}
          <table>
            <thead>
              <tr>
                <th scope="col">Device fingerprint</th>
                <th scope="col">Access</th>
              </tr>
            </thead>
            <tbody>
              {devices.deviceIds.map((deviceId) => (
                <tr key={deviceId}>
                  <td>
                    <code id={`device-${deviceId}`}>{deviceId}</code>
                  </td>
                  <td>
                    {deviceId === devices.currentDeviceId ? (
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
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </section>
    </Card>
  );
}

export function TerminalList({ directory }: { directory: TerminalDirectory }) {
  return (
    <Card asChild>
      <section aria-labelledby="terminals-heading">
        <CardHeader>
          <CardTitle>
            <h1 id="terminals-heading">Terminals</h1>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {directory.cores.every(({ terminals }) => terminals.length === 0) && (
            <p>There are no running terminals in this environment.</p>
          )}
          {directory.cores.map(({ coreId, terminals }) => (
            <table key={coreId}>
              <caption className="core">
                Core <code>{coreId}</code>
              </caption>
              <thead>
                <tr>
                  <th scope="col">Terminal</th>
                  <th scope="col">Address</th>
                  <th scope="col">State</th>
                </tr>
              </thead>
              <tbody>
                {terminals.map((terminal) => {
                  const title =
                    terminal.name || terminal.title || terminal.address;
                  return (
                    <tr key={terminal.address}>
                      <th scope="row">
                        {terminal.state === "live" ? (
                          <a
                            href={environmentHref(
                              terminalHref({
                                environmentId: directory.environmentId,
                                coreId,
                                address: terminal.address,
                              }),
                            )}
                          >
                            {title}
                          </a>
                        ) : (
                          title
                        )}
                      </th>
                      <td>
                        <code>{terminal.address}</code>
                      </td>
                      <td>
                        {terminal.state === "live" ? (
                          <Badge color="green">Running</Badge>
                        ) : (
                          <Badge>Finished</Badge>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ))}
        </CardContent>
      </section>
    </Card>
  );
}
