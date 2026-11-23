/**
 * 自动群配置的数据入口（SIGLA-2314 / 2346）：模板与版本历史、平台词表 / 白名单与版本历史、市场绑定、
 * 单群覆盖、建官方群。写动作成功后统一失效相关查询。
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  opsApi,
  type AutoGroupTemplateKindWire,
  type OpsAutoGroupTemplateWire,
  type OpsOfficialGroupInput,
  type OpsPlatformTermDraftWire,
  type OpsPlatformTermEntryWire,
} from "./opsApi";

const CONFIG = ["ops", "group-config"] as const;

export function useAutoGroupConfig() {
  return useQuery({ queryKey: CONFIG, queryFn: () => opsApi.groupConfig(), retry: false });
}

export function useTemplateVersions(kind: AutoGroupTemplateKindWire) {
  return useQuery({
    queryKey: [...CONFIG, "template-versions", kind],
    queryFn: () => opsApi.templateVersions(kind),
    retry: false,
  });
}

export function useOverriddenGroups(kind: AutoGroupTemplateKindWire, field: string) {
  return useQuery({
    queryKey: [...CONFIG, "overridden", kind, field],
    queryFn: () => opsApi.overriddenGroups(kind, field),
    retry: false,
  });
}

/** 加词条弹窗的现算预览（服务端与保存同一套判据）。 */
export function useBlockedTermCheck(draft: OpsPlatformTermDraftWire) {
  return useQuery({
    queryKey: [...CONFIG, "term-check", draft],
    queryFn: () => opsApi.checkBlockedTerm(draft),
    enabled: draft.pattern.trim() !== "",
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function useBlockedTermVersions() {
  return useQuery({
    queryKey: [...CONFIG, "term-versions"],
    queryFn: () => opsApi.blockedTermVersions(),
    retry: false,
  });
}

export function useLinkAllowlistVersions() {
  return useQuery({
    queryKey: [...CONFIG, "link-versions"],
    queryFn: () => opsApi.linkAllowlistVersions(),
    retry: false,
  });
}

export function useAutoGroupConfigMutations() {
  const client = useQueryClient();
  const invalidate = () => {
    void client.invalidateQueries({ queryKey: CONFIG });
  };
  const saveTemplate = useMutation({
    mutationFn: (input: {
      kind: AutoGroupTemplateKindWire;
      template: Omit<OpsAutoGroupTemplateWire, "kind" | "version">;
      reason: string;
      restoredFrom: number | null;
    }) => opsApi.saveTemplate(input.kind, input.template, input.reason, input.restoredFrom),
    onSuccess: invalidate,
    retry: false,
  });
  const saveTerms = useMutation({
    mutationFn: (input: {
      entries: Array<OpsPlatformTermEntryWire | OpsPlatformTermDraftWire>;
      reason: string;
      change: string;
    }) => opsApi.saveBlockedTerms(input.entries, input.reason, input.change),
    onSuccess: invalidate,
    retry: false,
  });
  const saveLinks = useMutation({
    mutationFn: (input: { hosts: string[]; reason: string; change: string }) =>
      opsApi.saveLinkAllowlist(input.hosts, input.reason, input.change),
    onSuccess: invalidate,
    retry: false,
  });
  return { saveTemplate, saveTerms, saveLinks };
}

export function useGroupBindings(query: string) {
  return useQuery({
    queryKey: ["ops", "group-bindings", query],
    queryFn: () => opsApi.groupBindings(query),
    enabled: query !== "",
    retry: false,
  });
}

/** 弹窗里填的目标群键 → 现算出它是谁（与查询同一个接口，按群键查）。 */
export function useBindingTarget(groupKey: string) {
  return useQuery({
    queryKey: ["ops", "group-bindings", groupKey],
    queryFn: () => opsApi.groupBindings(groupKey),
    enabled: /^(asset|outcome):.+/.test(groupKey),
    retry: false,
  });
}

export function useBindingMutations() {
  const client = useQueryClient();
  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ["ops", "group-bindings"] });
    void client.invalidateQueries({ queryKey: ["ops", "groups"] });
    void client.invalidateQueries({ queryKey: ["ops", "group"] });
  };
  const move = useMutation({
    mutationFn: opsApi.moveBindings,
    onSuccess: invalidate,
    retry: false,
  });
  const merge = useMutation({
    mutationFn: opsApi.mergeGroup,
    onSuccess: invalidate,
    retry: false,
  });
  return { move, merge };
}

export function useGroupConfigDetail(groupId: string | null) {
  return useQuery({
    queryKey: ["ops", "group-config", "group", groupId],
    queryFn: () => opsApi.groupConfigDetail(groupId ?? ""),
    enabled: groupId !== null,
    retry: false,
  });
}

export function useTemplateOverrideMutation(groupId: string | null) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { field: string; value: Record<string, unknown> | null; note: string }) =>
      opsApi.setTemplateOverride(groupId ?? "", input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: CONFIG });
      void client.invalidateQueries({ queryKey: ["ops", "group", groupId] });
    },
    retry: false,
  });
}

export function useCreateOfficialGroup() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: { group: OpsOfficialGroupInput; icon: File | null }) => {
      const created = await opsApi.createOfficialGroup(input.group);
      // 图标在群建好之后另传（与自建群同一条管线）；失败不回滚群，只提示图标没传上。
      const iconFailed =
        input.icon === null
          ? false
          : await opsApi.setOfficialGroupIcon(created.groupId, input.icon).then(
              () => false,
              () => true,
            );
      return { ...created, iconFailed };
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["ops", "groups"] });
    },
    retry: false,
  });
}
