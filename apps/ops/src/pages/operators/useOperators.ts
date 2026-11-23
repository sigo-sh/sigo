import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { opsApi, opsAuthApi, type OperatorRole, type OperatorWire } from "../../platform/opsApi";

const OPERATORS_KEY = ["ops", "operators"] as const;

/** 完整目录：只有权限管理员能读（别的角色不发请求，页面直接画无权空态）。 */
export function useOperators(enabled: boolean) {
  return useQuery({ queryKey: OPERATORS_KEY, queryFn: opsApi.operators, enabled });
}

/** 弹窗确认的一次写动作（六种之一）；错误交给弹窗自己展示，不 toast、不关弹窗。 */
export type OperatorAction =
  | {
      readonly kind: "add";
      readonly input: {
        readonly displayName: string;
        readonly email: string;
        readonly role: OperatorRole;
      };
    }
  | { readonly kind: "role"; readonly operator: OperatorWire; readonly role: OperatorRole }
  | { readonly kind: "disable" | "enable" | "unbind"; readonly operator: OperatorWire }
  | { readonly kind: "bind"; readonly operator: OperatorWire; readonly user: string };

function runAction(action: OperatorAction, note: string) {
  switch (action.kind) {
    case "add":
      return opsApi.addOperator({ ...action.input, note });
    case "role":
      return opsApi.changeOperator(action.operator.operatorId, { role: action.role, note });
    case "disable":
    case "enable":
      return opsApi.changeOperator(action.operator.operatorId, {
        status: action.kind === "disable" ? "disabled" : "active",
        note,
      });
    case "bind":
      return opsApi.bindOperatorAccount(action.operator.operatorId, { user: action.user, note });
    case "unbind":
      return opsApi.unbindOperatorAccount(action.operator.operatorId, { note });
  }
}

/** 写后目录与审计都刷新：审计里多了一条运营人员变更；停用还会放回认领的举报。 */
export function useOperatorAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ action, note }: { action: OperatorAction; note: string }) =>
      runAction(action, note),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: OPERATORS_KEY }),
        queryClient.invalidateQueries({ queryKey: ["ops", "operator-cards"] }),
        queryClient.invalidateQueries({ queryKey: ["ops", "audit"] }),
        queryClient.invalidateQueries({ queryKey: ["ops", "reports"] }),
      ]),
  });
}

/** 绑定弹窗的账号预览：按提交的查询词精确找（与服务端绑定同一查法）。 */
export function useAccountPreview(query: string) {
  return useQuery({
    queryKey: ["ops", "operator-account-preview", query],
    queryFn: () => opsApi.users(query),
    enabled: query !== "",
    staleTime: 30_000,
  });
}

/** 重置他人 TOTP（仅 access_admin）：服务端删凭据 / 恢复码并吊销目标全部会话；失败交给弹窗展示。 */
export function useResetTotp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ operatorId, note }: { readonly operatorId: string; readonly note: string }) =>
      opsAuthApi.resetTotp(operatorId, note),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["ops", "audit"] }),
  });
}
