import { View } from "react-native";

export function OwnOrderMarker({
  foreground,
  testID,
}: {
  readonly foreground: string;
  readonly testID?: string;
}) {
  return (
    <View
      accessible={false}
      className="absolute rounded-full"
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{
        backgroundColor: foreground,
        height: 4,
        left: -8,
        marginTop: -2,
        top: "50%",
        width: 4,
      }}
      testID={testID}
    />
  );
}
