import { createFileRoute } from "@tanstack/react-router";

import { SigoApp } from "../app.tsx";

export const Route = createFileRoute("/")({ component: SigoApp });
