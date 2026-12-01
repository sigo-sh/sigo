import { useLayoutEffect } from "react";

export interface SpaceTabTarget {
  environmentId: string;
  coreId: string;
  spaceId: string;
  tabId: string;
}

export interface PanePosition {
  spaceId: string;
  tabId: string;
  paneId: string;
}

interface WorkspacePosition extends SpaceTabTarget {
  paneId: string | undefined;
  expanded: string | undefined;
}

let position: WorkspacePosition | undefined;

/** 返回用户点击当时已显示的标签和焦点窗格。 */
export function workspacePosition(): WorkspacePosition | undefined {
  return position;
}

export function useWorkspacePosition(
  environmentId: string,
  coreId: string,
  spaceId: string | undefined,
  tabId: string | undefined,
  paneId: string | undefined,
  expanded: string | undefined,
) {
  useLayoutEffect(() => {
    if (!spaceId || !tabId) return;
    const current = { environmentId, coreId, spaceId, tabId, paneId, expanded };
    position = current;
    return () => {
      if (position === current) position = undefined;
    };
  }, [environmentId, coreId, spaceId, tabId, paneId, expanded]);
}
