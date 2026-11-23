import type { ChartStudyControllerContext, ToggleStudyOptions } from "./chartStudyController.types";
import {
  failStudyLocally,
  nextStudyRequestId,
  toPendingState,
  updateStudyState,
} from "./chartStudyControllerState";

function buildStudyScript(request: Readonly<Record<string, unknown>>): string {
  return `window.__manageStudy && window.__manageStudy(${JSON.stringify(request)}); true;`;
}

export function addStudy(
  context: ChartStudyControllerContext,
  name: string,
  forceOverlay: boolean,
): void {
  if (context.activeRuntime === undefined || !context.state.catalog.includes(name)) return;
  const requestId = nextStudyRequestId(context);
  context.desiredStudies.set(name, forceOverlay);
  context.pendingRequests = {
    ...context.pendingRequests,
    [name]: { requestId, operation: "adding", forceOverlay },
  };
  updateStudyState(context, {
    ...context.state,
    pending: toPendingState(context.pendingRequests),
    feedback: undefined,
  });
  try {
    if (context.transport === undefined) throw new Error("Study bridge is unavailable");
    context.transport(buildStudyScript({ type: "add", requestId, name, forceOverlay }));
  } catch (error) {
    failStudyLocally(context, name, "add", error);
  }
}

function removeStudy(context: ChartStudyControllerContext, name: string, entityId: string): void {
  if (context.activeRuntime === undefined) return;
  const requestId = nextStudyRequestId(context);
  const forceOverlay = context.desiredStudies.get(name) === true;
  context.desiredStudies.delete(name);
  context.pendingRequests = {
    ...context.pendingRequests,
    [name]: { requestId, operation: "removing", forceOverlay },
  };
  updateStudyState(context, {
    ...context.state,
    pending: toPendingState(context.pendingRequests),
    feedback: undefined,
  });
  try {
    if (context.transport === undefined) throw new Error("Study bridge is unavailable");
    context.transport(buildStudyScript({ type: "remove", requestId, name, entityId }));
  } catch (error) {
    failStudyLocally(context, name, "remove", error, entityId, forceOverlay);
  }
}

export function toggleStudy(
  context: ChartStudyControllerContext,
  name: string,
  options?: ToggleStudyOptions,
): void {
  if (context.pendingRequests[name] !== undefined) return;
  const entityId = context.state.entities[name];
  if (entityId !== undefined) {
    removeStudy(context, name, entityId);
    return;
  }
  addStudy(context, name, options?.forceOverlay === true);
}
