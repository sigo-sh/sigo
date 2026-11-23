import type {
  LocalApprover,
  LocalAuthorization,
  NodeCredentials,
} from "../../shared/executorChannel";

/**
 * 这台电脑的本机权威（ADR-0262 §3，规格 §2）：节点身份（不含私钥）+ 开关 / 信任 / 审批手机，main 独占写 userData
 * `desktop-node.json`。执行器只能经 MessagePort 请求；DO 只拿镜像。文件坏了按「未接入、全关」处理（fail-closed）。
 */
export type DesktopNodeState = {
  readonly credentials: NodeCredentials | null;
  readonly authorization: LocalAuthorization;
};

const EMPTY: DesktopNodeState = {
  credentials: null,
  authorization: { enabled: false, trusted: false, approvers: [] },
};

function parse(raw: string | null): DesktopNodeState {
  if (raw === null) return EMPTY;
  try {
    const value = JSON.parse(raw) as Partial<DesktopNodeState> & { version?: number };
    const credentials = value.credentials;
    const authorization = value.authorization;
    const validCredentials =
      credentials !== null &&
      typeof credentials === "object" &&
      typeof credentials.nodeId === "string" &&
      typeof credentials.nodeRef === "string" &&
      typeof credentials.name === "string" &&
      typeof credentials.botOrigin === "string";
    return {
      credentials: validCredentials ? credentials : null,
      authorization: {
        enabled: validCredentials && authorization?.enabled === true,
        trusted: validCredentials && authorization?.trusted === true,
        approvers: Array.isArray(authorization?.approvers)
          ? (authorization.approvers as unknown[]).filter((item): item is LocalApprover => {
              const record = item as {
                approverId?: unknown;
                deviceName?: unknown;
                publicKey?: unknown;
              } | null;
              return (
                typeof record?.approverId === "string" &&
                typeof record.deviceName === "string" &&
                typeof record.publicKey === "string"
              );
            })
          : [],
      },
    };
  } catch {
    return EMPTY;
  }
}

export interface NodeStore {
  get(): DesktopNodeState;
  /** 接入成功：记下身份并打开开关（用户刚在这台电脑上点了接入）。 */
  enrolled(credentials: NodeCredentials): DesktopNodeState;
  setEnabled(enabled: boolean): DesktopNodeState;
  setTrusted(trusted: boolean): DesktopNodeState;
  /**
   * 加固确认窗硬件点击「添加」后写入（规格 §4.4，ADR-0275 §5）：只由 main 在拿到 `added` 后调。
   * 同一部手机重钉 = 替换（名字 / 公钥以新的为准）。未接入时不写。
   */
  addApprover(approver: LocalApprover): DesktopNodeState;
  removeApprover(approverId: string): DesktopNodeState;
  /** 移除 / 父会话结束：身份、信任、审批公钥全删（本机审计日志另存，不动）。 */
  forget(): DesktopNodeState;
}

export function createNodeStore(file: {
  read(): string | null;
  write(contents: string): void;
}): NodeStore {
  const save = (state: DesktopNodeState) => {
    file.write(JSON.stringify({ version: 1, ...state }));
    return state;
  };
  const update = (change: (state: DesktopNodeState) => DesktopNodeState) =>
    save(change(parse(file.read())));
  return {
    get: () => parse(file.read()),
    enrolled: (credentials) =>
      save({ credentials, authorization: { enabled: true, trusted: false, approvers: [] } }),
    setEnabled: (enabled) =>
      update((state) =>
        state.credentials === null
          ? state
          : { ...state, authorization: { ...state.authorization, enabled } },
      ),
    setTrusted: (trusted) =>
      update((state) =>
        state.credentials === null
          ? state
          : { ...state, authorization: { ...state.authorization, trusted } },
      ),
    addApprover: (approver) =>
      update((state) =>
        state.credentials === null
          ? state
          : {
              ...state,
              authorization: {
                ...state.authorization,
                approvers: [
                  ...state.authorization.approvers.filter(
                    (item) => item.approverId !== approver.approverId,
                  ),
                  approver,
                ],
              },
            },
      ),
    removeApprover: (approverId) =>
      update((state) => ({
        ...state,
        authorization: {
          ...state.authorization,
          approvers: state.authorization.approvers.filter((item) => item.approverId !== approverId),
        },
      })),
    forget: () => save(EMPTY),
  };
}
