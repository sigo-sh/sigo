import { isQuickOverlayStudy } from "./chartStudyCatalog";
import type { ChartStudyController } from "./study-bridge/chartStudyController.types";
import { createControllerContext } from "./study-bridge/chartStudyControllerState";
import { handleStudyHostMessage } from "./study-bridge/chartStudyMessages";
import { toggleStudy } from "./study-bridge/chartStudyOperations";

export type {
  ChartStudyController,
  ChartStudyFeedback,
  ChartStudyState,
} from "./study-bridge/chartStudyController.types";

export function createChartStudyController(
  initialTransport?: (script: string) => void,
  initialStudyNames: ReadonlyArray<string> = [],
): ChartStudyController {
  const context = createControllerContext(
    initialTransport,
    initialStudyNames.map((name) => [name, isQuickOverlayStudy(name)]),
  );
  return {
    getSnapshot: () => context.state,
    subscribe: (listener) => {
      context.listeners.add(listener);
      return () => context.listeners.delete(listener);
    },
    toggleStudy: (name, options) => toggleStudy(context, name, options),
    handleHostMessage: (message) => handleStudyHostMessage(context, message),
    connect: (injectJavaScript) => {
      context.transport = injectJavaScript;
      return () => {
        if (context.transport === injectJavaScript) context.transport = undefined;
      };
    },
  };
}
