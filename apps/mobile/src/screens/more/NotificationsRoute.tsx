import { ScrollView } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Header, Screen } from "../../ui";
import { NotificationPreferenceSection } from "./NotificationPreferenceSection";

export function NotificationsRoute() {
  const { t } = useLingui();
  return (
    <Screen surface="grouped" underHeader>
      <Header title={t`Notifications`} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="px-gutter pb-7"
      >
        <NotificationPreferenceSection />
      </ScrollView>
    </Screen>
  );
}
