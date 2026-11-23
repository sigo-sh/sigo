// 规则编辑器（SIG-210 / SIG-212，两壳共用）：包住草稿 reducer 与「保存即新版本」。编辑状态的逻辑全在
// `application/views/rule-editor` 的纯函数里；这里只管 React 状态与保存请求。
import { useRef, useState } from "react";

import { sameDraftDefinition } from "../../application/views/rule-editor/draft";
import {
  ruleDraftDefinition,
  ruleIssuesOf,
  type RuleIssue,
} from "../../application/views/rule-editor/issues";
import {
  ruleEditorReducer,
  ruleEditorStateOf,
  type RuleEditorAction,
  type RuleEditorState,
  type RuleEditorStateOptions,
} from "../../application/views/rule-editor/reducer";
import { ruleEditorView } from "../../application/views/rule-editor/view";
import type { RuleEditorView } from "../../application/views/rule-editor/view.types";
import type { StrategyVersion } from "../../domain/entities/strategy";
import {
  readStrategyError,
  type StrategyErrorInfo,
} from "../../infrastructure/client/strategyErrorInfo";
import type { Session } from "./strategyQuery";
import { useSaveStrategyVersion } from "./useStrategies";

export type RuleSaveOutcome =
  | { readonly ok: true; readonly version: StrategyVersion }
  /** 本地校验没过（没发请求），或服务端以 `INVALID_DEFINITION` 退回：全部问题，已挂回草稿。 */
  | { readonly ok: false; readonly reason: "invalid"; readonly issues: readonly RuleIssue[] }
  /** 别的失败（网络、会话、配额……），壳按 `error.code` 挑文案。 */
  | { readonly ok: false; readonly reason: "error"; readonly error: StrategyErrorInfo }
  /** 纯代码版本或版本还没加载，没有可保存的草稿。 */
  | { readonly ok: false; readonly reason: "unavailable" };

export interface RuleEditor {
  /** 草稿状态；纯代码版本 / 还没加载为 null。sheet 可以拿它 fork 一份本地改，Done 时派发 `applyDraft`。 */
  readonly state: RuleEditorState | null;
  readonly view: RuleEditorView | null;
  readonly dispatch: (action: RuleEditorAction) => void;
  /**
   * 保存即新版本（spec §14.8）：先本地校验，过了才发请求；成功后以新版本为基线。存的是调用这一刻的最新草稿（同一事件里刚
   * dispatch 的也算）；请求中再调用拿到同一个结果，不重复发。
   */
  readonly save: () => Promise<RuleSaveOutcome>;
  readonly saving: boolean;
  /** 保存失败过（本地没过或被服务端退回）：壳从这时起把 `view.issues` 整列出来（失败态列出全部问题）。 */
  readonly attempted: boolean;
}

interface Store {
  /** 草稿起草自 / 保存成的版本。 */
  readonly versionId: string;
  /**
   * 刚保存成新版本时，壳手里可能还是旧版本（列表还在重拉）：旧版本 ID 也认这份草稿，免得显示回退到旧值。壳换到新版本后的
   * 第一次编辑清掉它；在那之前切回旧版本仍显示刚保存的草稿（同一条策略脚本的最新内容）。
   */
  readonly savedFrom: string | null;
  readonly state: RuleEditorState;
  readonly attempted: boolean;
}

/**
 * 编辑一个结构化版本的规则。`version` 换成别的版本就重新起草（保存出来的新版本除外）。`options.paramValues` 只在起草时读，
 * 后果见 `RuleEditorStateOptions`（壳默认不传：编辑起点是版本自己的默认值）。
 */
export function useRuleEditor(
  session: Session,
  scriptId: string,
  version: Pick<StrategyVersion, "id" | "definition"> | undefined,
  options?: RuleEditorStateOptions,
): RuleEditor {
  const saveVersion = useSaveStrategyVersion(session);
  const [store, setStore] = useState<Store | null>(null);
  // 事件处理里读写的最新草稿：同一个事件里先 dispatch 再 save（如 sheet 的 Done 接保存）时，state 还没重渲染，靠它拿到新草稿。
  // 只在事件 / 异步回调里读写，渲染只读 state。
  const latestRef = useRef<Store | null>(null);
  // 请求中的保存：再点保存拿到同一个结果，不重复发请求。
  const savingRef = useRef<Promise<RuleSaveOutcome> | null>(null);
  const versionId = version?.id ?? "";
  const definition = version?.definition;
  const drafted = (): Store | null =>
    definition === undefined
      ? null
      : {
          versionId,
          savedFrom: null,
          state: ruleEditorStateOf(definition, options),
          attempted: false,
        };
  // 草稿跟着版本走：手里的草稿属于别的版本时按当前版本重新起草（派生，不在 effect 里同步）。
  const belongs = (candidate: Store | null): candidate is Store =>
    candidate !== null && (candidate.versionId === versionId || candidate.savedFrom === versionId);
  const current = belongs(store) ? store : drafted();

  const latest = (): Store | null => (belongs(latestRef.current) ? latestRef.current : current);
  const commit = (next: Store) => {
    latestRef.current = next;
    setStore(next);
  };

  const dispatch = (action: RuleEditorAction) => {
    const base = latest();
    if (base === null) return;
    // 壳已经换到保存出来的新版本后，旧版本 ID 不再认这份草稿
    const rebased = base.versionId === versionId ? { ...base, savedFrom: null } : base;
    commit({ ...rebased, state: ruleEditorReducer(rebased.state, action) });
  };

  const submit = async (): Promise<RuleSaveOutcome> => {
    const start = latest();
    if (start === null) return { ok: false, reason: "unavailable" };
    const result = ruleDraftDefinition(start.state.draft);
    if (!result.ok) {
      commit({ ...start, attempted: true });
      return { ok: false, reason: "invalid", issues: result.issues };
    }
    const submitted = start.state.draft;
    // 请求途中切到了别的版本（在那边起草、编辑）就不动那边；草稿在请求途中又改过的不能丢：只有草稿还是发出去的那份时，
    // 才换成服务端存下的定义 / 挂上服务端退回的问题。
    const sameEditor = (now: Store | null) => now === null || now.versionId === start.versionId;
    const unchangedSince = (now: Store) => sameDraftDefinition(now.state.draft, submitted);
    try {
      const saved = await saveVersion.mutateAsync({
        scriptId,
        input: { definition: result.definition },
      });
      const now = latestRef.current;
      if (sameEditor(now)) {
        const savedState = ruleEditorStateOf(saved.definition ?? result.definition);
        commit({
          versionId: saved.id,
          savedFrom: start.versionId,
          state:
            now === null || unchangedSince(now)
              ? savedState
              : { ...savedState, draft: now.state.draft },
          attempted: false,
        });
      }
      return { ok: true, version: saved };
    } catch (error) {
      const info = readStrategyError(error);
      if (info.code !== "INVALID_DEFINITION") return { ok: false, reason: "error", error: info };
      const now = latestRef.current ?? start;
      if (sameEditor(now)) {
        commit(
          unchangedSince(now)
            ? {
                ...now,
                attempted: true,
                state: ruleEditorReducer(now.state, {
                  type: "serverRejected",
                  issues: info.definitionIssues,
                }),
              }
            : { ...now, attempted: true },
        );
      }
      // 返回的问题对应发出去的那份草稿
      return {
        ok: false,
        reason: "invalid",
        issues: ruleIssuesOf(submitted, info.definitionIssues),
      };
    }
  };

  const save = (): Promise<RuleSaveOutcome> => {
    if (savingRef.current !== null) return savingRef.current;
    const pending = submit().finally(() => {
      savingRef.current = null;
    });
    savingRef.current = pending;
    return pending;
  };

  return {
    state: current?.state ?? null,
    view: current === null ? null : ruleEditorView(current.state),
    dispatch,
    save,
    saving: saveVersion.isPending,
    attempted: current?.attempted ?? false,
  };
}
