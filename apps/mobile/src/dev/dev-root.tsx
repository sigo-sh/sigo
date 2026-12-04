// 开发构建的根：平时就是 Sigo；收到 `sigo://dev/gallery` 深链或点开发菜单「组件 Gallery」时换成 Gallery。
// 只由 index.js 在 `__DEV__` 分支 require，生产包不含本文件及 Gallery（`bundle:check` 核对）。
import { useEffect, useState } from "react";
import { DevSettings, Linking, StyleSheet } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { useAppFonts } from "../platform/theme/fonts.ts";
import { ThemeProvider } from "../platform/theme/ThemeProvider.tsx";
import { Sigo } from "../sigo.tsx";
import { GalleryScreen } from "./gallery/gallery-screen.tsx";

export const GALLERY_LINK = "sigo://dev/gallery";

function isGalleryLink(url: string | null | undefined): boolean {
  return url?.startsWith(GALLERY_LINK) === true;
}

function GalleryApp({ onClose }: { readonly onClose: () => void }) {
  const fontsReady = useAppFonts();
  if (!fontsReady) return null;
  return (
    <GestureHandlerRootView style={styles.root}>
      <ThemeProvider>
        <SafeAreaProvider>
          <GalleryScreen onClose={onClose} />
        </SafeAreaProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}

export function DevRoot() {
  const [gallery, setGallery] = useState(false);

  useEffect(() => {
    let current = true;
    void Linking.getInitialURL()
      .then((url) => {
        if (current && isGalleryLink(url)) setGallery(true);
      })
      .catch(() => undefined);
    const urls = Linking.addEventListener("url", ({ url }) => {
      if (isGalleryLink(url)) setGallery(true);
    });
    DevSettings.addMenuItem("Component Gallery", () => setGallery(true));
    return () => {
      current = false;
      urls.remove();
    };
  }, []);

  return gallery ? <GalleryApp onClose={() => setGallery(false)} /> : <Sigo />;
}

const styles = StyleSheet.create({ root: { flex: 1 } });
