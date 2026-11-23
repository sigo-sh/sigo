import { useState } from "react";

import { createChartStudyController } from "./chartStudyController";

export function useChartStudyController(initialStudyNames: ReadonlyArray<string> = []) {
  const [controller] = useState(() => createChartStudyController(undefined, initialStudyNames));
  return controller;
}
