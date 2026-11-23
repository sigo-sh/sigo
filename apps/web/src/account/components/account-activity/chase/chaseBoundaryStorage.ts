import { useLocalStorageState } from "ahooks";

import type { ChaseBoundaryPlatform, StoredChaseBoundaryPreference } from "@sigla/perps";

/** Chase 距离偏好（开关 / 单位）落 localStorage，按面分 key，跨刷新保留。 */
export const webChaseBoundaryPlatform: ChaseBoundaryPlatform = {
  usePreferenceState: (surface, defaultValue) => {
    const [preference = defaultValue, setPreference] =
      useLocalStorageState<StoredChaseBoundaryPreference>(
        `sigla.chase-boundary-preference.${surface}`,
        { defaultValue },
      );
    return [
      preference,
      (update) => setPreference((current) => update(current ?? defaultValue)),
    ] as const;
  },
};
