import { HttpRequestError } from "@nktkas/hyperliquid";
import { QueryClient } from "@tanstack/react-query";

function retryQuery(failureCount: number, error: Error): boolean {
  if (error instanceof HttpRequestError && error.response?.status === 429) return false;
  return failureCount < 3;
}

export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: retryQuery } },
});
