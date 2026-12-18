import { initBahaaMainCore } from './bahaaMainCore.js';
import { initBahaaLicenseCore } from './bahaaLicenseCore.js';

export interface BahaaCloudSyncStatus {
  enabled: boolean;
  uid: string | null;
  dirty: boolean;
  syncing: boolean;
  lastSuccessAt: number;
  lastError: string | null;
}

declare global {
  interface Window {
    __bahaaMainCoreInitialized?: boolean;
    __bahaaLicenseCoreInitialized?: boolean;
    __bahaaCloudDbSync?: {
      pushNow: (force?: boolean) => Promise<boolean>;
      pullNow: () => Promise<boolean>;
      getStatus: () => BahaaCloudSyncStatus;
      onUserLogin: () => void;
      onUserLogout: () => void;
      markDirty: (fromRemote?: boolean) => void;
    };
    go?: (page: string) => void;
    goBackPage?: () => void;
    toggleMenu?: () => void;
    closeSidebarDrawer?: () => void;
    toggleV28AccountMenu?: (e?: Event) => void;
    closeV28AccountMenu?: () => void;
    backupExport?: () => void;
    restoreBackup?: (e: Event) => void;
    logout?: () => void;
    closeModal?: () => void;
    closeBarcodeScanner?: () => void;
    closeDocImageModal?: () => void;
    closeQuickAddModal?: () => void;
  }
}

export function bootBahaaSoftRuntime(): void {
  initBahaaMainCore();
  initBahaaLicenseCore();
}
