import type { ChartHostMessage } from "../chartHostProtocol";

export type StudyPendingOperation = "adding" | "removing";

export interface ChartStudyFeedback {
  readonly studyName: string;
  readonly operation: "add" | "remove";
  readonly error: string;
}

export interface ChartStudyState {
  readonly catalog: ReadonlyArray<string>;
  readonly entities: Readonly<Record<string, string>>;
  readonly pending: Readonly<Record<string, StudyPendingOperation>>;
  readonly feedback?: ChartStudyFeedback;
  readonly isReady: boolean;
  readonly isRestoring: boolean;
}

export interface ToggleStudyOptions {
  readonly forceOverlay?: boolean;
}

export interface ChartStudyController {
  readonly getSnapshot: () => ChartStudyState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly toggleStudy: (name: string, options?: ToggleStudyOptions) => void;
  readonly handleHostMessage: (message: ChartHostMessage) => void;
  readonly connect: (injectJavaScript: (script: string) => void) => () => void;
}

export interface PendingStudyRequest {
  readonly requestId: string;
  readonly operation: StudyPendingOperation;
  readonly forceOverlay: boolean;
}

export interface ChartStudyControllerContext {
  state: ChartStudyState;
  activeRuntime?: { readonly session: string; readonly runtime: string };
  nextRequestSequence: number;
  pendingRequests: Readonly<Record<string, PendingStudyRequest>>;
  readonly initialRestoreStudies: Set<string>;
  readonly desiredStudies: Map<string, boolean>;
  readonly listeners: Set<() => void>;
  transport?: (script: string) => void;
}
