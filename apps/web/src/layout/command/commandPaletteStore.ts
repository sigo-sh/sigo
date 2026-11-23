// ⌘K 命令面板开合 store：Sidebar 搜索按钮与全局快捷键共用同一开关。
import { create } from "zustand";

interface CommandPaletteStore {
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  readonly toggle: () => void;
}

const useCommandPaletteStore = create<CommandPaletteStore>()((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
  toggle: () => set((s) => ({ open: !s.open })),
}));

const selectOpen = (s: CommandPaletteStore) => s.open;
const selectSetOpen = (s: CommandPaletteStore) => s.setOpen;
const selectToggle = (s: CommandPaletteStore) => s.toggle;

export const useCommandPaletteOpen = () => useCommandPaletteStore(selectOpen);
export const useSetCommandPaletteOpen = () => useCommandPaletteStore(selectSetOpen);
export const useToggleCommandPalette = () => useCommandPaletteStore(selectToggle);
export const openCommandPalette = () => useCommandPaletteStore.getState().setOpen(true);
