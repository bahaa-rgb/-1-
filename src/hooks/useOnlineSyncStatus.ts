import { useCallback, useEffect, useState } from 'react';
import type { BahaaCloudSyncStatus } from '../legacy/initBahaaRuntime';

export interface OnlineSyncState {
  isOnline: boolean;
  isLocked: boolean;
  syncStatus: BahaaCloudSyncStatus;
  triggerSyncNow: () => Promise<void>;
}

const DEFAULT_SYNC: BahaaCloudSyncStatus = {
  enabled: false,
  uid: null,
  dirty: false,
  syncing: false,
  lastSuccessAt: 0,
  lastError: null,
};

export function useOnlineSyncStatus(): OnlineSyncState {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [isLocked, setIsLocked] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.body.classList.contains('lic-locked') : true,
  );
  const [syncStatus, setSyncStatus] = useState<BahaaCloudSyncStatus>(() =>
    typeof window !== 'undefined' && window.__bahaaCloudDbSync?.getStatus
      ? window.__bahaaCloudDbSync.getStatus()
      : DEFAULT_SYNC,
  );

  useEffect(() => {
    const syncState = () => {
      if (window.__bahaaCloudDbSync?.getStatus) {
        setSyncStatus(window.__bahaaCloudDbSync.getStatus());
      }
    };

    const handleOnline = () => {
      setIsOnline(true);
      syncState();
    };
    const handleOffline = () => {
      setIsOnline(false);
      syncState();
    };
    const handleSyncEvent = (e: Event) => {
      const detail = (e as CustomEvent<BahaaCloudSyncStatus>).detail;
      if (detail) {
        setSyncStatus(detail);
      } else {
        syncState();
      }
    };
    const handleLockEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ locked?: boolean }>).detail;
      if (typeof detail?.locked === 'boolean') {
        setIsLocked(detail.locked);
      } else {
        setIsLocked(document.body.classList.contains('lic-locked'));
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('bahaa-sync-status', handleSyncEvent);
    window.addEventListener('bahaa-license-state', handleLockEvent);

    const timer = window.setInterval(() => {
      setIsOnline(navigator.onLine);
      setIsLocked(document.body.classList.contains('lic-locked'));
      syncState();
    }, 4000);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('bahaa-sync-status', handleSyncEvent);
      window.removeEventListener('bahaa-license-state', handleLockEvent);
      window.clearInterval(timer);
    };
  }, []);

  const triggerSyncNow = useCallback(async () => {
    if (!navigator.onLine || !window.__bahaaCloudDbSync?.pushNow) return;
    await window.__bahaaCloudDbSync.pushNow(true);
    if (window.__bahaaCloudDbSync?.getStatus) {
      setSyncStatus(window.__bahaaCloudDbSync.getStatus());
    }
  }, []);

  return {
    isOnline,
    isLocked,
    syncStatus,
    triggerSyncNow,
  };
}
