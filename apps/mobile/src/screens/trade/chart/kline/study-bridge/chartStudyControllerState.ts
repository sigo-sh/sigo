import type {
  ChartStudyControllerContext,
  ChartStudyState,
  PendingStudyRequest,
  StudyPendingOperation,
} from "./chartStudyController.types";

const INITIAL_STATE: ChartStudyState = {
  catalog: [],
  entities: {},
  pending: {},
  isReady: false,
  isRestoring: false,
};

export function createControllerContext(
  transport?: (script: string) => void,
  initialStudies: ReadonlyArray<readonly [string, boolean]> = [],
): ChartStudyControllerContext {
  return {
    state: INITIAL_STATE,
    nextRequestSequence: 0,
    pendingRequests: {},
    initialRestoreStudies: new Set(),
    desiredStudies: new Map(initialStudies),
    listeners: new Set(),
    transport,
  };
}

export function updateStudyState(
  context: ChartStudyControllerContext,
  state: ChartStudyState,
): void {
  context.state = state;
  for (const listener of context.listeners) listener();
}

export function nextStudyRequestId(context: ChartStudyControllerContext): string {
  context.nextRequestSequence += 1;
  return `study-${context.nextRequestSequence}`;
}

export function clearPendingStudy(context: ChartStudyControllerContext, studyName: string): void {
  context.pendingRequests = Object.fromEntries(
    Object.entries(context.pendingRequests).filter(([name]) => name !== studyName),
  );
}

export function settleInitialStudyRestore(
  context: ChartStudyControllerContext,
  studyName: string,
): boolean {
  context.initialRestoreStudies.delete(studyName);
  return context.initialRestoreStudies.size > 0;
}

export function toPendingState(
  requests: Readonly<Record<string, PendingStudyRequest>>,
): Readonly<Record<string, StudyPendingOperation>> {
  return Object.fromEntries(
    Object.entries(requests).map(([name, request]) => [name, request.operation]),
  );
}

export function failStudyLocally(
  context: ChartStudyControllerContext,
  name: string,
  operation: "add" | "remove",
  error: unknown,
  entityId?: string,
  forceOverlay = false,
): void {
  clearPendingStudy(context, name);
  const isRestoring = settleInitialStudyRestore(context, name);
  if (operation === "add") context.desiredStudies.delete(name);
  if (operation === "remove") context.desiredStudies.set(name, forceOverlay);
  updateStudyState(context, {
    ...context.state,
    entities:
      entityId === undefined
        ? context.state.entities
        : { ...context.state.entities, [name]: entityId },
    pending: toPendingState(context.pendingRequests),
    isRestoring,
    feedback: { studyName: name, operation, error: String(error) },
  });
}
