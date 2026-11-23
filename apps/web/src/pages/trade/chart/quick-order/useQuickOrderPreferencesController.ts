import {
  setQuickOrderEnabled,
  setQuickOrderFloatingEnabled,
  setQuickOrderFloatingPosition,
  setQuickOrderPlusEnabled,
  useQuickOrderPreferences,
} from "@sigla/trade-settings";

interface UseQuickOrderPreferencesControllerInput {
  readonly onDisable: () => void;
  readonly onFloatingDisable: () => void;
  readonly onPlusDisable: () => void;
}

export function useQuickOrderPreferencesController({
  onDisable,
  onFloatingDisable,
  onPlusDisable,
}: UseQuickOrderPreferencesControllerInput) {
  const preferences = useQuickOrderPreferences();

  return {
    preferences,
    showFloating: preferences.enabled && preferences.floatingEnabled,
    effectivePlusEnabled: preferences.enabled && preferences.plusEnabled,
    setFloatingPosition: setQuickOrderFloatingPosition,
    setEnabled: (enabled: boolean): void => {
      setQuickOrderEnabled(enabled);
      if (!enabled) onDisable();
    },
    setFloatingEnabled: (enabled: boolean): void => {
      setQuickOrderFloatingEnabled(enabled);
      if (!enabled) onFloatingDisable();
    },
    setPlusEnabled: (enabled: boolean): void => {
      setQuickOrderPlusEnabled(enabled);
      if (!enabled) onPlusDisable();
    },
  };
}
