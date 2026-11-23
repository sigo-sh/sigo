import { useEffect } from "react";

import { useNavigate } from "@/platform/routing/useNavigate";
import { shellAdapter } from "@/platform/shell-adapter/shellAdapter";

/**
 * 壳的深链（ADR-0210 §6：桌面 `sigla://` / `sigla-testnet://`）→ App 内就地导航（不 reload）。
 * 壳已校验白名单、只交来不含 locale 段的路由，导航时补当前 locale。web 壳 = 无操作。
 */
export function ShellDeepLinks(): null {
  const deepLinks = shellAdapter().deepLinks;
  const navigate = useNavigate();

  useEffect(() => deepLinks?.onOpen((route) => navigate(route)), [deepLinks, navigate]);

  return null;
}
