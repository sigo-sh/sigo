function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.length > 0;
}

export function environmentIsComplete(environment = {}) {
  return (
    isNonEmptyString(environment.measurementMethod) &&
    isNonEmptyString(environment.osVersion) &&
    isFiniteNumber(environment.brightnessPercent) &&
    environment.brightnessPercent >= 0 &&
    environment.brightnessPercent <= 100 &&
    environment.charging === false &&
    typeof environment.lowPowerMode === "boolean" &&
    isFiniteNumber(environment.ambientCelsius) &&
    isNonEmptyString(environment.network)
  );
}

export function environmentsAreComparable(current, baseline, ambientTolerance) {
  const exactFields = [
    "measurementMethod",
    "osVersion",
    "brightnessPercent",
    "charging",
    "lowPowerMode",
    "network",
  ];
  return (
    environmentIsComplete(current) &&
    environmentIsComplete(baseline) &&
    exactFields.every((field) => current[field] === baseline[field]) &&
    Math.abs(current.ambientCelsius - baseline.ambientCelsius) <= ambientTolerance
  );
}
