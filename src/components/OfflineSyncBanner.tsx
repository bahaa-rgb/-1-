import React from 'react';
import { RefreshCw } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useOnlineSyncStatus } from '../hooks/useOnlineSyncStatus';
import { PWAInstallFloatingButton } from './PWAInstallButton';

interface OfflineSyncBannerProps {
  canInstall: boolean;
  isStandalone: boolean;
  promptInstall: () => Promise<void>;
}

export const OfflineSyncBanner: React.FC<OfflineSyncBannerProps> = ({
  canInstall,
  isStandalone,
  promptInstall,
}) => {
  const { isOnline, isLocked, syncStatus, triggerSyncNow } = useOnlineSyncStatus();

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, r) {
      if (r) {
        window.setInterval(() => {
          if (navigator.onLine) {
            void r.update();
          }
        }, 60 * 60 * 1000);
      }
    },
    onRegisterError() {
      // Service worker registration fallback silently ignored
    },
  });

  const showSyncStatusPill =
    !isLocked && (!isOnline || syncStatus.syncing || syncStatus.dirty);

  const syncPillClass = !isOnline
    ? 'is-offline'
    : syncStatus.syncing
      ? 'is-syncing'
      : syncStatus.dirty
        ? 'is-pending'
        : 'is-online';

  const syncLabel = !isOnline
    ? 'وضع عدم الاتصال — يتم الحفظ محلياً'
    : syncStatus.syncing
      ? 'جاري المزامنة السحابية...'
      : syncStatus.dirty
        ? 'تغييرات بانتظار المزامنة'
        : 'متصل ومتزامن';

  return (
    <>
      {!isLocked && (showSyncStatusPill || (canInstall && !isStandalone)) && (
        <div className="bahaa-sync-dock-float no-print" dir="rtl">
          {showSyncStatusPill && (
            <div className={`bahaa-sync-pill ${syncPillClass}`} role="status" aria-live="polite">
              <span className="bahaa-sync-dot" aria-hidden="true" />
              <span>{syncLabel}</span>
              {isOnline && syncStatus.dirty && !syncStatus.syncing && (
                <button
                  type="button"
                  className="bahaa-sync-retry"
                  onClick={() => void triggerSyncNow()}
                  title="مزامنة الآن"
                >
                  مزامنة
                </button>
              )}
            </div>
          )}
          <PWAInstallFloatingButton
            canInstall={canInstall}
            isStandalone={isStandalone}
            promptInstall={promptInstall}
          />
        </div>
      )}

      {needRefresh && (
        <div className="bahaa-pwa-update-bar no-print" dir="rtl" role="alert">
          <div>
            <strong>يتوفر تحديث جديد لنظام بهاء سوفت</strong>
            <small>اضغط تحديث لتطبيق التحسينات دون التأثير على بياناتك المحفوظة.</small>
          </div>
          <div className="bahaa-pwa-update-actions">
            <button
              type="button"
              className="btn primary small"
              onClick={() => void updateServiceWorker(true)}
            >
              <RefreshCw size={13} style={{ display: 'inline', marginLeft: 4 }} />
              تحديث الآن
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => setNeedRefresh(false)}
            >
              لاحقاً
            </button>
          </div>
        </div>
      )}
    </>
  );
};
