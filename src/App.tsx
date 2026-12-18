import { useEffect, useRef } from 'react';
import { BRAND_LOGO_DATA_URI, TOPBAR_LOGO_DATA_URI } from './assets/bahaaImages';
import { OfflineSyncBanner } from './components/OfflineSyncBanner';
import { PWAInstallGuideModal, PWAInstallMenuItem } from './components/PWAInstallButton';
import { usePWAInstall } from './hooks/usePWAInstall';
import { bootBahaaSoftRuntime } from './legacy/initBahaaRuntime';

export default function App() {
  const bootedRef = useRef(false);
  const pwa = usePWAInstall();

  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    bootBahaaSoftRuntime();
  }, []);

  return (
    <>
      <div className="layout">
        <aside className="sidebar" id="sidebar">
          <div className="brand">
            <div className="brand-logo-wrap">
              <img className="brand-logo-img" src={BRAND_LOGO_DATA_URI} alt="شعار بهاء سوفت" />
            </div>
            <b>بهاء سوفت</b>
            <small>أصل التكنولوجيا للمحاسبة والإدارة</small>
          </div>
          <nav className="nav" id="nav" />
          <div className="sidefoot">
            الحفظ التلقائي على هذا الجهاز
            <br />
            المبرمج والمطور بهاء الكولي
          </div>
        </aside>

        <section className="main">
          <div
            id="v28SidebarBackdrop"
            className="v28-sidebar-backdrop"
            onClick={() => window.closeSidebarDrawer?.()}
            aria-hidden="true"
          />
          <header className="v28-topbar" id="v28Topbar">
            <div className="v28-tb-right">
              <div className="v28-account-wrap">
                <button
                  type="button"
                  id="v28AccountBtn"
                  className="v28-acc-pill"
                  onClick={(e) => window.toggleV28AccountMenu?.(e.nativeEvent)}
                  aria-haspopup="true"
                  aria-expanded="false"
                  title="حساب المستخدم والخيارات"
                >
                  <span className="v28-acc-globe" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none">
                      <circle cx="12" cy="12" r="9.5" stroke="#ffed0b" strokeWidth="1.9" />
                      <ellipse cx="12" cy="12" rx="4.5" ry="9.5" stroke="#ffed0b" strokeWidth="1.6" />
                      <line x1="2.8" y1="9" x2="21.2" y2="9" stroke="#ffed0b" strokeWidth="1.5" />
                      <line x1="2.8" y1="15" x2="21.2" y2="15" stroke="#ffed0b" strokeWidth="1.5" />
                    </svg>
                  </span>
                  <span id="activeUserBadge" className="v28-acc-name">
                    بهاء سوفت
                  </span>
                  <span className="v28-acc-caret" aria-hidden="true">
                    ▾
                  </span>
                </button>
                <div id="v28AccountMenu" className="v28-acc-menu hidden" role="menu">
                  <div className="v28-acc-menu-head">
                    <strong id="v28MenuUserName">المدير</strong>
                    <small id="v28MenuUserRole">صلاحيات كاملة</small>
                    <div className="v28-acc-date">
                      📅 <span id="today" />
                    </div>
                  </div>
                  <button
                    type="button"
                    id="topHomeQuickBtn"
                    className="v28-acc-item"
                    onClick={() => {
                      window.closeV28AccountMenu?.();
                      window.go?.('home');
                    }}
                  >
                    <span>🏠</span>
                    <span>القائمة الرئيسية</span>
                  </button>
                  <button
                    type="button"
                    id="topBackupBtn"
                    className="v28-acc-item"
                    onClick={() => {
                      window.closeV28AccountMenu?.();
                      window.backupExport?.();
                    }}
                  >
                    <span>💾</span>
                    <span>نسخ احتياطي للبيانات</span>
                  </button>
                  <PWAInstallMenuItem
                    canInstall={pwa.canInstall}
                    isStandalone={pwa.isStandalone}
                    promptInstall={pwa.promptInstall}
                  />
                  <button
                    type="button"
                    id="v28SignOutBtn"
                    className="v28-acc-item danger hidden"
                    onClick={() => {
                      window.closeV28AccountMenu?.();
                      window.logout?.();
                    }}
                  >
                    <span>🚪</span>
                    <span>تسجيل الخروج</span>
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              className="v28-tb-brand"
              onClick={() => window.go?.('home')}
              title="العودة للقائمة الرئيسية"
            >
              <div className="v28-tb-brand-text">
                <span className="v28-brand-home-title">بهاء سوفت</span>
                <h1 id="pageTitle" className="v28-page-title">
                  الرئيسية
                </h1>
                <small className="v28-tb-sub">نظام بهاء سوفت للمحاسبة والإدارة التجارية</small>
              </div>
              <img className="v28-tb-logo" src={TOPBAR_LOGO_DATA_URI} alt="شعار بهاء سوفت" />
            </button>

            <div className="v28-tb-left">
              <button
                type="button"
                id="v28MenuToggle"
                className="v28-hamburger"
                onClick={() => window.toggleMenu?.()}
                aria-label="فتح القائمة الجانبية"
                title="القائمة الجانبية"
              >
                <span />
                <span />
                <span />
              </button>
            </div>
          </header>

          <main className="content" id="app" />
        </section>
      </div>

      <div
        className="modal-bg"
        id="modalBg"
        onClick={(e) => {
          if (e.target === e.currentTarget) window.closeModal?.();
        }}
      >
        <div className="modal">
          <div className="modal-head">
            <h3 id="modalTitle" />
            <button type="button" className="close" onClick={() => window.closeModal?.()}>
              ✕
            </button>
          </div>
          <div className="modal-body" id="modalBody" />
        </div>
      </div>

      <div
        className="modal-bg"
        id="scannerModalBg"
        style={{ zIndex: 80 }}
        onClick={(e) => {
          if (e.target === e.currentTarget) window.closeBarcodeScanner?.();
        }}
      >
        <div className="modal">
          <div className="modal-head">
            <h3>مسح الباركود</h3>
            <button
              type="button"
              className="close"
              onClick={() => window.closeBarcodeScanner?.()}
            >
              ✕
            </button>
          </div>
          <div className="modal-body" id="scannerModalBody" />
        </div>
      </div>

      <div
        className="modal-bg"
        id="docImageModalBg"
        style={{ zIndex: 70 }}
        onClick={(e) => {
          if (e.target === e.currentTarget) window.closeDocImageModal?.();
        }}
      >
        <div className="modal doc-preview-modal">
          <div className="modal-head">
            <h3 id="docImageModalTitle">معاينة المستند</h3>
            <button
              type="button"
              className="close"
              onClick={() => window.closeDocImageModal?.()}
            >
              ✕
            </button>
          </div>
          <div className="modal-body" id="docImageModalBody" />
        </div>
      </div>

      <div
        className="modal-bg"
        id="quickAddModalBg"
        style={{ zIndex: 75 }}
        onClick={(e) => {
          if (e.target === e.currentTarget) window.closeQuickAddModal?.();
        }}
      >
        <div className="modal qa-modal" id="quickAddModalCard">
          <div className="modal-head">
            <h3 id="quickAddModalTitle">إضافة سريعة</h3>
            <button
              type="button"
              className="close"
              onClick={() => window.closeQuickAddModal?.()}
            >
              ✕
            </button>
          </div>
          <div className="modal-body" id="quickAddModalBody" />
        </div>
      </div>

      <div id="toast" className="toast hidden" />

      <button
        id="fabQuickSale"
        className="fab-quicksale hidden"
        type="button"
        title="البيع السريع (اسحب للتحريك)"
        aria-label="البيع السريع"
      >
        <span className="fab-ico">⚡</span>
        <span className="fab-txt">البيع السريع</span>
      </button>

      <nav
        id="bottomDock"
        className="bottom-dock hidden"
        dir="rtl"
        aria-label="اختصارات التنقل السريع"
      >
        <div className="bdock-shell" id="bdockShell">
          <div className="bdock-safe-fill" aria-hidden="true" />
          <svg
            className="bdock-svg"
            id="bdockSvg"
            viewBox="0 0 420 66"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="bdockFillGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" className="bdock-stop-top" />
                <stop offset="52%" className="bdock-stop-mid" />
                <stop offset="100%" className="bdock-stop-bot" />
              </linearGradient>
              <linearGradient id="bdockStrokeGrad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#0170dd" stopOpacity=".70" />
                <stop offset="28%" stopColor="#08cbfd" stopOpacity=".95" />
                <stop offset="50%" stopColor="#b8f7ff" stopOpacity="1" />
                <stop offset="72%" stopColor="#08cbfd" stopOpacity=".95" />
                <stop offset="100%" stopColor="#0170dd" stopOpacity=".70" />
              </linearGradient>
            </defs>
            <path id="bdockFillPath" fill="url(#bdockFillGrad)" />
            <path
              id="bdockStrokePath"
              fill="none"
              stroke="url(#bdockStrokeGrad)"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
          <div className="bdock-items">
            <div className="bdock-wing">
              <button
                type="button"
                className="bdock-btn"
                id="bdockBtnBack"
                data-dock="back"
                onClick={() => window.goBackPage?.()}
                title="الرجوع بين الصفحات"
                aria-label="الرجوع بين الصفحات"
              >
                <span className="bdock-ico" />
              </button>
              <button
                type="button"
                className="bdock-btn"
                id="bdockBtnSettings"
                data-dock="settings"
                onClick={() => window.go?.('settings')}
                title="الإعدادات"
                aria-label="الإعدادات"
              >
                <span className="bdock-ico" />
              </button>
            </div>
            <div className="bdock-center-slot">
              <button
                type="button"
                className="bdock-center-btn"
                id="bdockBtnQuickSale"
                data-dock="quicksale"
                onClick={() => window.go?.('quicksale')}
                title="البيع السريع"
                aria-label="البيع السريع"
              >
                <span className="bdock-center-ico" />
              </button>
            </div>
            <div className="bdock-wing">
              <button
                type="button"
                className="bdock-btn"
                id="bdockBtnCash"
                data-dock="cash"
                onClick={() => window.go?.('cash')}
                title="الصندوق والسندات"
                aria-label="الصندوق والسندات"
              >
                <span className="bdock-ico" />
              </button>
              <button
                type="button"
                className="bdock-btn"
                id="bdockBtnHome"
                data-dock="home"
                onClick={() => window.go?.('home')}
                title="الشاشة الرئيسية"
                aria-label="الشاشة الرئيسية"
              >
                <span className="bdock-ico" />
              </button>
            </div>
          </div>
        </div>
      </nav>

      <input
        id="restoreFile"
        type="file"
        accept=".json,application/json"
        className="backup-file"
        onChange={(e) => window.restoreBackup?.(e.nativeEvent)}
        aria-label="اختيار ملف النسخة الاحتياطية"
      />

      <OfflineSyncBanner
        canInstall={pwa.canInstall}
        isStandalone={pwa.isStandalone}
        promptInstall={pwa.promptInstall}
      />
      <PWAInstallGuideModal
        showIosGuide={pwa.showIosGuide}
        setShowIosGuide={pwa.setShowIosGuide}
        isIosInstallable={pwa.isIosInstallable}
      />
    </>
  );
}
