import { useCallback, useEffect, useRef, useState } from 'react';
import { requestActiveTabStatus } from '../browser/messaging/client';
import type { ActiveTabStatus } from '../browser/messaging/protocol';
import {
  hasAllHttpsPermission,
  hasSupportedJobBoardsPermission,
} from '../browser/permissions/site-permissions';

const TAB_ACCESS_PING_KEY = 'jobfit_tab_access_ping_v1';

/**
 * Broadcasts an ephemeral, non-PII timestamp ping when the user clicks the
 * JobFit toolbar icon (Popup opens), which grants Chrome `activeTab` access
 * to the active tab so an already-open Side Panel immediately refreshes its
 * access status without requiring a manual retry.
 */
export function notifyToolbarAccessGranted(): void {
  if (typeof chrome === 'undefined' || !chrome.storage?.session?.set) return;
  void chrome.storage.session.set({ [TAB_ACCESS_PING_KEY]: Date.now() }).catch(() => {});
}

/**
 * Tracks whether JobFit currently has scriptable access to the active tab
 * and whether optional 1-click site permissions have been granted, without
 * requiring the `tabs` permission.
 */
export function useActiveTabAccess() {
  const [tabStatus, setTabStatus] = useState<ActiveTabStatus | null>(null);
  const [hasSupportedBoards, setHasSupportedBoards] = useState(false);
  const [hasAllHttps, setHasAllHttps] = useState(false);
  const mountedRef = useRef(true);
  const reqGenRef = useRef(0);

  const refresh = useCallback(async () => {
    const gen = ++reqGenRef.current;
    const [res, boardsGranted, allHttpsGranted] = await Promise.all([
      requestActiveTabStatus(),
      hasSupportedJobBoardsPermission(),
      hasAllHttpsPermission(),
    ]);
    if (mountedRef.current && reqGenRef.current === gen) {
      if (res.ok) setTabStatus(res.data);
      setHasSupportedBoards(boardsGranted);
      setHasAllHttps(allHttpsGranted);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void refresh();

    const onActivated = () => void refresh();
    const onUpdated = (
      _tabId: number,
      changeInfo: chrome.tabs.TabChangeInfo,
      tab: chrome.tabs.Tab,
    ) => {
      // Refresh on 'loading' as well as 'complete' because Chrome immediately
      // revokes `activeTab` when the active tab begins a cross-origin navigation.
      if (
        tab.active &&
        (changeInfo.status === 'loading' || changeInfo.status === 'complete' || changeInfo.url)
      ) {
        void refresh();
      }
    };
    const onWindowFocused = (windowId: number) => {
      if (windowId !== chrome.windows?.WINDOW_ID_NONE) {
        void refresh();
      }
    };
    const onPermissionsChanged = () => void refresh();
    const onStorageChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName === 'session' && TAB_ACCESS_PING_KEY in changes) {
        void refresh();
      }
    };
    const onFocus = () => void refresh();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void refresh();
      }
    };

    chrome.tabs?.onActivated?.addListener(onActivated);
    chrome.tabs?.onUpdated?.addListener(onUpdated);
    chrome.windows?.onFocusChanged?.addListener(onWindowFocused);
    chrome.permissions?.onAdded?.addListener(onPermissionsChanged);
    chrome.permissions?.onRemoved?.addListener(onPermissionsChanged);
    chrome.storage?.onChanged?.addListener(onStorageChanged);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      mountedRef.current = false;
      chrome.tabs?.onActivated?.removeListener(onActivated);
      chrome.tabs?.onUpdated?.removeListener(onUpdated);
      chrome.windows?.onFocusChanged?.removeListener(onWindowFocused);
      chrome.permissions?.onAdded?.removeListener(onPermissionsChanged);
      chrome.permissions?.onRemoved?.removeListener(onPermissionsChanged);
      chrome.storage?.onChanged?.removeListener(onStorageChanged);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [refresh]);

  return { tabStatus, hasSupportedBoards, hasAllHttps, refreshTabAccess: refresh };
}
