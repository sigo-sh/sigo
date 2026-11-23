import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";

import { Toaster } from "@sigla/uikit/ui/sonner";

import { opsQueryClient } from "./platform/opsQueryClient";
import { AuthGate } from "./shell/AuthGate";
import { OpsErrorBoundary } from "./shell/OpsErrorBoundary";

import "./style.css";

const root = document.getElementById("root");
if (root === null) throw new Error("#root missing");

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={opsQueryClient}>
      <OpsErrorBoundary>
        <AuthGate />
      </OpsErrorBoundary>
      <Toaster />
    </QueryClientProvider>
  </StrictMode>,
);
