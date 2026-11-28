import { normalizeUserCode } from "@sigo/accounts/contract";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import {
  accountEnvironmentsQuery,
  deviceReviewQuery,
  requireAccount,
  withAccountSession,
} from "../features/account/account-session.ts";
import { AccountLoadError } from "../features/account/account-states.tsx";
import { DeviceRoutePage } from "../features/account/device-confirm.tsx";
import { selectedService } from "../features/account/service-choice.ts";
import { enforceShell } from "../features/environment/shell-guard.ts";

// `sigo login` 的设备码确认页：服务签出的 verification_uri_complete 是 `/device?service=…&user_code=…`。
// 短码缺失或格式不对时为 undefined，页面直接说明短码无效。全数字的短码会被 search 解析成数字，先转回字符串。
const deviceSearchSchema = z.object({
  user_code: z
    .preprocess(
      (value) =>
        typeof value === "string" || typeof value === "number"
          ? normalizeUserCode(String(value))
          : undefined,
      z.string().optional(),
    )
    .catch(undefined),
});

export const Route = createFileRoute("/device")({
  validateSearch: deviceSearchSchema,
  beforeLoad: async ({ context, location, search }) => {
    enforceShell(Boolean(context.host), { page: "device" });
    const service = selectedService(search);
    await requireAccount({ queryClient: context.queryClient, service, location });
  },
  loaderDeps: ({ search }) => ({ service: search.service, userCode: search.user_code }),
  loader: async ({ context: { queryClient }, deps, location, preload }) => {
    const service = selectedService(deps);
    // 读短码即把它认领到当前账号：只在真正打开确认页时读，预加载（悬停、预取）一律不读。
    if (preload || !service || !deps.userCode) return;
    const userCode = deps.userCode;
    // 配额提示读不到时不提示，不拦确认页。
    void queryClient.prefetchQuery(accountEnvironmentsQuery(service));
    await withAccountSession({ queryClient, service, location }, () =>
      queryClient.ensureQueryData(deviceReviewQuery(service, userCode)),
    );
  },
  errorComponent: AccountLoadError,
  component: DeviceRoutePage,
});
