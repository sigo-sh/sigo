interface DesktopWorkbench {
  discover(): Promise<unknown>;
}

declare global {
  interface Window {
    desktopWorkbench?: DesktopWorkbench;
  }
}

export const desktopWorkbench = window.desktopWorkbench;
