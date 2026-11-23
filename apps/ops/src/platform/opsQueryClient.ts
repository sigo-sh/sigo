/** 运营台唯一的 React Query 客户端（SIG-262）：401 时清掉本地缓存再回登录页。 */
import { QueryClient } from "@tanstack/react-query";

export const OPS_SESSION_KEY = ["ops", "session"] as const;

export const opsQueryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
