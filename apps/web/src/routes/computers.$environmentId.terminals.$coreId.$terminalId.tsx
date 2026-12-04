import { createFileRoute } from "@tanstack/react-router";

import { terminalParamsSchema } from "../features/terminals/terminal-links.ts";
import { TerminalRouteError, TerminalRoutePage } from "../features/terminals/terminal-page.tsx";

// Single Terminal view nested under its Computer's workbench: copying, refreshing, or opening in another Trusted browser lands on the same Terminal.
// Guards (Environment id, sign-in) live on the parent route; sidebar, connection state, and Relay tunnel belong to the parent workbench so switching Terminals does not reconnect the Computer.
// Terminal streams and input are long-lived connections that stay in the page component rather than the loader.
export const Route = createFileRoute("/computers/$environmentId/terminals/$coreId/$terminalId")({
  params: {
    parse: (raw) => terminalParamsSchema.parse(raw),
    stringify: (params) => params,
  },
  component: TerminalRoutePage,
  errorComponent: TerminalRouteError,
});
