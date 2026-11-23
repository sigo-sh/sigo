import type { ChartHostMessage, StudyCatalogMessage } from "../chartHostProtocol";
import type { ChartStudyControllerContext } from "./chartStudyController.types";
import {
  clearPendingStudy,
  settleInitialStudyRestore,
  toPendingState,
  updateStudyState,
} from "./chartStudyControllerState";
import { addStudy } from "./chartStudyOperations";

function acceptCatalog(context: ChartStudyControllerContext, message: StudyCatalogMessage): void {
  if (
    context.activeRuntime?.session === message.session &&
    context.activeRuntime.runtime === message.runtime
  ) {
    return;
  }
  context.activeRuntime = { session: message.session, runtime: message.runtime };
  context.pendingRequests = {};
  const runtimeCatalog = [...new Set(message.studies)];
  for (const name of context.desiredStudies.keys()) {
    if (!runtimeCatalog.includes(name)) context.desiredStudies.delete(name);
  }
  context.initialRestoreStudies.clear();
  for (const name of context.desiredStudies.keys()) context.initialRestoreStudies.add(name);
  updateStudyState(context, {
    catalog: runtimeCatalog,
    entities: {},
    pending: {},
    isReady: true,
    isRestoring: context.initialRestoreStudies.size > 0,
  });
  for (const [name, forceOverlay] of context.desiredStudies) addStudy(context, name, forceOverlay);
}

export function handleStudyHostMessage(
  context: ChartStudyControllerContext,
  message: ChartHostMessage,
): void {
  if (message.type === "chart-ready") {
    if (
      context.activeRuntime?.session === message.session &&
      context.activeRuntime.runtime === message.runtime
    ) {
      return;
    }
    context.activeRuntime = undefined;
    context.pendingRequests = {};
    context.initialRestoreStudies.clear();
    updateStudyState(context, {
      catalog: [],
      entities: {},
      pending: {},
      isReady: false,
      isRestoring: false,
    });
    return;
  }
  if (message.type === "study-catalog") {
    acceptCatalog(context, message);
    return;
  }
  if (
    message.type === "drawing-selection" ||
    message.type === "drawing-tool" ||
    message.type === "drawing-state" ||
    message.type === "drawings-restored" ||
    message.type === "chart-crosshair" ||
    message.type === "chart-trailing-bar"
  ) {
    return;
  }
  if (
    context.activeRuntime === undefined ||
    message.session !== context.activeRuntime.session ||
    message.runtime !== context.activeRuntime.runtime ||
    message.type === "host-error"
  ) {
    return;
  }
  const request = context.pendingRequests[message.name];
  if (request?.requestId !== message.requestId) return;

  clearPendingStudy(context, message.name);
  const isRestoring = settleInitialStudyRestore(context, message.name);
  if (message.type === "study-added") {
    updateStudyState(context, {
      ...context.state,
      entities: { ...context.state.entities, [message.name]: message.entityId },
      pending: toPendingState(context.pendingRequests),
      isRestoring,
      feedback: undefined,
    });
    return;
  }
  if (message.type === "study-removed") {
    updateStudyState(context, {
      ...context.state,
      entities: Object.fromEntries(
        Object.entries(context.state.entities).filter(([name]) => name !== message.name),
      ),
      pending: toPendingState(context.pendingRequests),
      isRestoring,
      feedback: undefined,
    });
    return;
  }
  if (message.type === "study-add-failed") {
    context.desiredStudies.delete(message.name);
    updateStudyState(context, {
      ...context.state,
      pending: toPendingState(context.pendingRequests),
      isRestoring,
      feedback: { studyName: message.name, operation: "add", error: message.error },
    });
    return;
  }
  context.desiredStudies.set(message.name, request.forceOverlay);
  updateStudyState(context, {
    ...context.state,
    pending: toPendingState(context.pendingRequests),
    isRestoring,
    feedback: { studyName: message.name, operation: "remove", error: message.error },
  });
}
