import { homedir } from "node:os";
import { join } from "node:path";

import { startCompanion } from "@sigo/companion/daemon";
import { readRelayOrigin } from "@sigo/relay/contract";

import { hostMessageSchema } from "./companion-messages.ts";
import { serveRecordPort } from "./record-port.ts";

// Desktop-managed Companion: runs inside an Electron utility process, stays online after the
// window closes, and is asked to stop by the main process when the app quits.
// Before each connection, core is re-resolved in order: HC_SOCKET -> saved selection -> local scan;
// switching selection goes through the Local owner API (`/api/core/select`).
// Device management and "Add phone" tickets are called by the workbench window via the API
// (as Local owner), not through host messages.

function post(message: unknown) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Electron ParentPort is not window.postMessage and has no targetOrigin parameter.
  process.parentPort.postMessage(message);
}

const relayOrigin = readRelayOrigin(process.env.SIGO_RELAY_ORIGIN);
const started = await startCompanion({
  host: "desktop",
  stateDirectory: process.env.SIGO_STATE_DIR || join(homedir(), ".sigo"),
  // Local listener serves the desktop window (main process forwards over loopback as Local owner,
  // ADR-0014) and incoming Relay tunnels; the port is OS-assigned and the main process reads the
  // address from local credentials in the state directory.
  port: 0,
  ...(relayOrigin && { relayOrigin }),
});
// State directory is already held by another Companion (e.g., CLI sigo): do not start a second
// one; report the holder to the main process so CompanionHost enters external mode (Desktop
// connects as a client), asks this process to stop, and takes over once the holder exits.
const companion = started.kind === "started" ? started.companion : undefined;
if (started.kind === "already_running") post({ kind: "already-running", holder: started.holder });

process.parentPort.on("message", ({ data, ports }) => {
  const message = hostMessageSchema.safeParse(data);
  const [port] = ports;
  if (!message.success) {
    for (const extra of ports) extra.close();
    return;
  }
  // Data channel port (SIGO-289): terminal records flow directly between this port and the
  // window's data channel worker without passing through the main process.
  if (message.data !== "stop") {
    if (!port) return;
    const { cookie } = message.data;
    if (!companion) port.close();
    else serveRecordPort(port, (transport) => companion.openLocalRecords(cookie, transport));
    return;
  }
  void (companion?.stop() ?? Promise.resolve()).then(() => {
    process.exit(0);
  });
});
if (companion) post("ready");
