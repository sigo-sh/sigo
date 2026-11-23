// 所有者 Skill 库的读写（SIGLA-2480，ADR-0307 §11）。token 不进 queryKey，每次请求现从会话取（同 `useBotProfile`）。
// 正文只在 React Query 内存缓存里（§3.1：客户端不持久化正文、不存草稿）。
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";

import { skillVersionKey } from "@sigla/agent-tooling";
import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import type { SkillRevocationRoot, SkillRevocationStep } from "../../../domain/skills/skillLineage";
import type { SkillDraft } from "../../../domain/skills/skillRules";
import type { SkillVersionRef } from "../../../domain/skills/usage/skillsInContext";
import { withOwnerSession } from "../../../infrastructure/client/ownerSession";
import {
  BotSkillError,
  createBotSkillApi,
  type BotSkillApi,
  type OfficialSkillStatePatch,
  type SkillImportPayload,
  type SkillLibraryView,
  type SkillPinnedVersionView,
  type SkillStatePatch,
} from "../../../infrastructure/client/skills/botSkillApi";
import { SKILLS_QUERY_ROOT } from "../../../infrastructure/client/skills/skillQueryKeys";
import type { OwnerSessionRef, SkillsRuntime } from "../../../infrastructure/client/skillsRuntime";
import { useSkillsRuntime } from "../../providers/skillsRuntimeSlot";

type Session = OwnerSessionRef | null | undefined;

function skillsKey(runtime: SkillsRuntime, network: Network, session: Session) {
  return [
    SKILLS_QUERY_ROOT,
    network,
    runtime.botOrigin(),
    session?.walletAddress,
    session?.userId,
  ] as const;
}

function withApi<T>(
  runtime: SkillsRuntime,
  session: Session,
  run: (api: BotSkillApi) => Promise<T>,
): Promise<T> {
  return withOwnerSession(runtime, session, {
    run: (origin, accessToken) => run(createBotSkillApi(origin, accessToken)),
    error: (kind) => new BotSkillError(kind === "session_invalid" ? "session_invalid" : "unknown"),
    isSessionInvalid: (error) =>
      error instanceof BotSkillError && error.failure === "session_invalid",
  });
}

function useSkillLibrary<T>(
  session: Session,
  demand: MarketDataDemand,
  select: (library: SkillLibraryView) => T,
) {
  const runtime = useSkillsRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: skillsKey(runtime, network, session),
    queryFn: () => withApi(runtime, session, (api) => api.list()),
    enabled: session != null && demand.data,
    select,
  });
}

const selectSkills = (library: SkillLibraryView) => library.skills;
const selectUsage = (library: SkillLibraryView) => library.usage;
const selectBotWritesEnabled = (library: SkillLibraryView) => library.botWritesEnabled;
const selectOfficial = (library: SkillLibraryView) => library.official;
const selectOfficialCatalog = (library: SkillLibraryView) => library.officialCatalog;

/** 库列表（按 name 字典序）。屏失焦 / 进后台不拉（ADR-0130）。 */
export function useBotSkills(session: Session, demand: MarketDataDemand) {
  return useSkillLibrary(session, demand, selectSkills);
}

/** 库页底部容量行（与列表同一次请求、同一份缓存）；null = 服务端没给。 */
export function useBotSkillUsage(session: Session, demand: MarketDataDemand) {
  return useSkillLibrary(session, demand, selectUsage);
}

/** 库级开关「允许 bot 写 skill」（SIGLA-2489，ADR-0307 §8；与列表同一次请求、同一份缓存）。 */
export function useBotSkillWritesEnabled(session: Session, demand: MarketDataDemand) {
  return useSkillLibrary(session, demand, selectBotWritesEnabled);
}

/** 库里的官方引用条目（SIGLA-2494，与列表同一次请求、同一份缓存）。 */
export function useBotOfficialSkills(session: Session, demand: MarketDataDemand) {
  return useSkillLibrary(session, demand, selectOfficial);
}

/** 官方目录：在架的官方 skill 与对本所有者的状态（Add / Added / Name in use）。 */
export function useBotOfficialCatalog(session: Session, demand: MarketDataDemand) {
  return useSkillLibrary(session, demand, selectOfficialCatalog);
}

/** 官方 skill 最新版的只读内容（官方条目详情 Content tab）。`key` 为 null 不拉。 */
export function useBotOfficialSkillContent(
  session: Session,
  key: string | null,
  demand: MarketDataDemand,
) {
  const runtime = useSkillsRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: [...skillsKey(runtime, network, session), "official", key, "content"] as const,
    queryFn: () => withApi(runtime, session, (api) => api.officialContent(key ?? "")),
    enabled: session != null && key !== null && demand.data,
  });
}

/** History tab（SIGLA-2484）：全部版本元数据，新的在前。 */
export function useBotSkillVersions(session: Session, skillId: string, demand: MarketDataDemand) {
  const runtime = useSkillsRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: [...skillsKey(runtime, network, session), skillId, "versions"] as const,
    queryFn: () => withApi(runtime, session, (api) => api.versions(skillId)),
    enabled: session != null && demand.data,
  });
}

/** 库页最近活动（库状态变化，新的在前）。 */
export function useBotSkillActivity(session: Session, demand: MarketDataDemand) {
  const runtime = useSkillsRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: [...skillsKey(runtime, network, session), "activity"] as const,
    queryFn: () => withApi(runtime, session, (api) => api.activity()),
    enabled: session != null && demand.data,
  });
}

/** 单份 skill 当前版本（编辑器）。`skillId` 为 null（新建）不拉。 */
export function useBotSkill(session: Session, skillId: string | null, demand: MarketDataDemand) {
  const runtime = useSkillsRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: [...skillsKey(runtime, network, session), skillId] as const,
    queryFn: () => withApi(runtime, session, (api) => api.get(skillId ?? "")),
    enabled: session != null && skillId !== null && demand.data,
  });
}

/**
 * 一个版本的全部内容（聊天里点名 chip 点开，SIGLA-2483；History 的 View / Compare，SIGLA-2484）。skill 已删 / 版本被裁剪 → 查询报
 * `skill_not_found`。`version` 为 null 不拉（还没选版本）。
 */
export function useBotSkillVersion(
  session: Session,
  skillId: string,
  version: number | null,
  demand: MarketDataDemand,
) {
  const runtime = useSkillsRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: [...skillsKey(runtime, network, session), skillId, "version", version] as const,
    queryFn: () => withApi(runtime, session, (api) => api.version(skillId, version ?? 0)),
    enabled: session != null && version !== null && demand.data,
    retry: false,
    // 版本不可变：取过就不再重拉
    staleTime: Infinity,
  });
}

/** 一个版本的展示态：取到 / 已删或被裁剪（`removed`）/ 还在取（不在 map 里）。 */
export type SkillVersionLookup = SkillPinnedVersionView | "removed";

/**
 * 多个版本一起取（确认卡「Skills in this run」与污染来源里的 skill 名字，SIGLA-2488）：与 {@link useBotSkillVersion} 同一份缓存，版本不可变取过就
 * 不再重拉。回 `skillVersionKey(skillId, version)` → 展示态；还在取的不在 map 里。
 */
export function useBotSkillVersionLookups(
  session: Session,
  refs: readonly SkillVersionRef[],
  demand: MarketDataDemand,
): ReadonlyMap<string, SkillVersionLookup> {
  const runtime = useSkillsRuntime();
  const network = useCurrentNetwork();
  return useQueries({
    queries: refs.map((ref) => ({
      queryKey: [
        ...skillsKey(runtime, network, session),
        ref.skillId,
        "version",
        ref.version,
      ] as const,
      queryFn: () => withApi(runtime, session, (api) => api.version(ref.skillId, ref.version)),
      enabled: session != null && demand.data,
      retry: false,
      staleTime: Infinity,
    })),
    combine: (results) =>
      new Map(
        results.flatMap((result, index): [string, SkillVersionLookup][] => {
          const ref = refs[index]!;
          const key = skillVersionKey(ref.skillId, ref.version);
          if (result.isError) return [[key, "removed"]];
          return result.data === undefined ? [] : [[key, result.data]];
        }),
      ),
  });
}

function useSkillWrite<TInput, TOutput>(
  session: Session,
  write: (api: BotSkillApi, input: TInput) => Promise<TOutput>,
) {
  const runtime = useSkillsRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TInput) => withApi(runtime, session, (api) => write(api, input)),
    // 回执之后整库重拉（列表与详情同一前缀），不在本地拼
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: skillsKey(runtime, network, session) }),
  });
}

export function useCreateBotSkill(session: Session) {
  return useSkillWrite(
    session,
    (api, input: { readonly draft: SkillDraft; readonly changeNote: string }) =>
      api.create(input.draft, input.changeNote),
  );
}

export function useUpdateBotSkill(session: Session) {
  return useSkillWrite(
    session,
    (
      api,
      input: {
        readonly skillId: string;
        readonly draft: SkillDraft;
        readonly baseVersion: number;
        readonly changeNote: string;
      },
    ) => api.update(input.skillId, input.draft, input.baseVersion, input.changeNote),
  );
}

/** 恢复到 `version`（SIGLA-2484，复制成新版本）；undo = 恢复到当前版本的父版本。 */
export function useRestoreBotSkill(session: Session) {
  return useSkillWrite(
    session,
    (
      api,
      input: { readonly skillId: string; readonly version: number; readonly baseVersion: number },
    ) => api.restore(input.skillId, input.version, input.baseVersion),
  );
}

/**
 * 导入（ADR-0307 §2）：粘贴给 `text`（SIGLA-2486），上传给 `file`（原文件名 + 原始字节的 base64，SIGLA-2487）。落库停用、不可信。
 * `name` = 预览里改过的名字；`overwrite` = 覆盖同名生成新版本。撞名回 `name_taken` + `suggestedName`。
 */
export function useImportBotSkill(session: Session) {
  return useSkillWrite(session, (api, input: SkillImportPayload) => api.importSkill(input));
}

/**
 * 导出（SIGLA-2487，ADR-0307 §2）：给 `skill`（id + name，name 用作 zip 文件名）单个导出当前版本，不给即全部导出。回文件本身（文件名 + 内容），保存由壳做（web 用下载链接）。
 * 不写库，不动缓存。
 */
export function useExportBotSkills(session: Session) {
  const runtime = useSkillsRuntime();
  return useMutation({
    mutationFn: (input: { readonly skill?: { readonly skillId: string; readonly name: string } }) =>
      withApi(runtime, session, (api) =>
        input.skill === undefined
          ? api.exportAll()
          : api.exportOne(input.skill.skillId, input.skill.name),
      ),
  });
}

/** 库状态（启停 / 可见范围 / 调用方式 / 目录描述，不出版本）。 */
export function useSetBotSkillState(session: Session) {
  return useSkillWrite(
    session,
    (api, input: { readonly skillId: string; readonly patch: SkillStatePatch }) =>
      api.setState(input.skillId, input.patch),
  );
}

/**
 * 硬删（SIGLA-2485，ADR-0307 §3.3）：不可撤销。成功后先移除这份 skill 的缓存（详情 / 版本，不去重拉一个已 404 的详情），再重拉库的其余
 * 查询；详情页由调用方离开。
 */
export function useDeleteBotSkill(session: Session) {
  const runtime = useSkillsRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    /** `cascade`（SIGLA-2491）：同一事务连带撤销派生自它的 skill。 */
    mutationFn: ({ skillId, cascade }: { readonly skillId: string; readonly cascade: boolean }) =>
      withApi(runtime, session, (api) => api.remove(skillId, cascade)),
    onSettled: (_data, _error, { skillId }) => {
      const root = skillsKey(runtime, network, session);
      const ofSkill = (key: readonly unknown[]) => key[root.length] === skillId;
      queryClient.removeQueries({ queryKey: root, predicate: (query) => ofSkill(query.queryKey) });
      return queryClient.invalidateQueries({
        queryKey: root,
        predicate: (query) => !ofSkill(query.queryKey),
      });
    },
  });
}

/**
 * 级联撤销预览（SIGLA-2491，ADR-0307 §7.4）：根 skill（危险区「Revoke and trace descendants」、删除确认框列后代）或污染来源（来源与信任面板
 * 「Find skills from this source」）。`root` 为 null 不拉（对话框没开）。库变了随库前缀一起失效重拉。
 */
export function useBotSkillRevocationPreview(
  session: Session,
  root: SkillRevocationRoot | null,
  demand: MarketDataDemand,
) {
  const runtime = useSkillsRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: [...skillsKey(runtime, network, session), "revocation", root] as const,
    queryFn: () => withApi(runtime, session, (api) => api.previewRevocation(root!)),
    enabled: session != null && root !== null && demand.data,
    retry: false,
  });
}

/** 级联撤销落地（§7.4）：带预览里看到的各步；库变了回 `revocation_changed`（错误里带新预览）。成功后整库重拉。 */
export function useRevokeBotSkills(session: Session) {
  return useSkillWrite(
    session,
    (
      api,
      input: {
        readonly root: SkillRevocationRoot;
        readonly expected: readonly SkillRevocationStep[];
      },
    ) => api.revoke(input.root, input.expected),
  );
}

/** 库级设置（SIGLA-2489）：「允许 bot 写 skill」；关掉即下一 Run 起不挂 `save_skill`。 */
export function useSetBotSkillSettings(session: Session) {
  return useSkillWrite(session, (api, input: { readonly botWritesEnabled: boolean }) =>
    api.setSettings(input),
  );
}

/**
 * 撤销 bot 的一次自写（SIGLA-2489，回执上的 Undo，按审批 id）：新建的硬删、修改的恢复到父版本。成功后线程里的回执推送把那一行变成
 * 「已撤销」，库由这里重拉；写的那一版已不是当前版本 → `skill_changed`。
 */
export function useUndoBotSkillWrite(session: Session) {
  return useSkillWrite(session, (api, approvalId: string) => api.undoWrite(approvalId));
}

/** 官方条目写入后 Routine 的可解析状态可能变了（§9.4）：库与 Routine 一起重拉。 */
function useOfficialSkillWrite<TInput, TOutput>(
  session: Session,
  write: (api: BotSkillApi, input: TInput) => Promise<TOutput>,
) {
  const runtime = useSkillsRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TInput) => withApi(runtime, session, (api) => write(api, input)),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: skillsKey(runtime, network, session) }),
        queryClient.invalidateQueries({ queryKey: ["bot-routines"] }),
      ]),
  });
}

/** 从官方目录添加（SIGLA-2494，ADR-0307 §10）。 */
export function useAddOfficialSkill(session: Session) {
  return useOfficialSkillWrite(session, (api, key: string) => api.addOfficial(key));
}

/** 从库里移除官方条目（可从官方目录重新添加）。 */
export function useRemoveOfficialSkill(session: Session) {
  return useOfficialSkillWrite(session, (api, key: string) => api.removeOfficial(key));
}

/** 官方条目的启停 / 可见范围 / 调用方式。 */
export function useSetOfficialSkillState(session: Session) {
  return useOfficialSkillWrite(
    session,
    (api, input: { readonly key: string; readonly patch: OfficialSkillStatePatch }) =>
      api.setOfficialState(input.key, input.patch),
  );
}

/** 复制为我的：`title` = 官方标题的当前语言译文；回新建的所有者 skill（壳随即进编辑器）。 */
export function useCopyOfficialSkill(session: Session) {
  return useSkillWrite(session, (api, input: { readonly key: string; readonly title: string }) =>
    api.copyOfficial(input.key, input.title),
  );
}
