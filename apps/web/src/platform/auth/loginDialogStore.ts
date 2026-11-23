import { create } from "zustand";

/** 扫码登录弹窗（ADR-0207）的开合；`onConnected` = 登录成功后补执行的动作（`useLoginGuardedAction`）。 */

interface LoginDialogStore {
  readonly open: boolean;
  readonly onConnected: (() => void) | null;
  readonly show: (onConnected?: () => void) => void;
  readonly close: () => void;
  readonly complete: () => void;
}

const useLoginDialogStore = create<LoginDialogStore>()((set, get) => ({
  open: false,
  onConnected: null,
  show: (onConnected) => set({ open: true, onConnected: onConnected ?? null }),
  close: () => set({ open: false, onConnected: null }),
  complete: () => {
    const onConnected = get().onConnected;
    set({ open: false, onConnected: null });
    onConnected?.();
  },
}));

const selectOpen = (state: LoginDialogStore) => state.open;
const selectShow = (state: LoginDialogStore) => state.show;
const selectClose = (state: LoginDialogStore) => state.close;
const selectComplete = (state: LoginDialogStore) => state.complete;

export const useLoginDialogOpen = () => useLoginDialogStore(selectOpen);
export const useOpenLoginDialog = () => useLoginDialogStore(selectShow);
export const useCloseLoginDialog = () => useLoginDialogStore(selectClose);
export const useCompleteLoginDialog = () => useLoginDialogStore(selectComplete);
