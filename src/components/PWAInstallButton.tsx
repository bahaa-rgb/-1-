import React from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';

interface PWAInstallProps {
  canInstall: boolean;
  isIosInstallable: boolean;
  isStandalone: boolean;
  showIosGuide: boolean;
  setShowIosGuide: (open: boolean) => void;
  promptInstall: () => Promise<void>;
}

export const PWAInstallMenuItem: React.FC<
  Pick<PWAInstallProps, 'canInstall' | 'isStandalone' | 'promptInstall'>
> = ({ canInstall, isStandalone, promptInstall }) => {
  const handleClick = () => {
    window.closeV28AccountMenu?.();
    void promptInstall();
  };

  return (
    <button
      type="button"
      id="pwaInstallMenuBtn"
      className={canInstall && !isStandalone ? 'v28-acc-item' : 'v28-acc-item hidden'}
      onClick={handleClick}
      aria-hidden={!(canInstall && !isStandalone)}
    >
      <span>📲</span>
      <span>تثبيت التطبيق على الجهاز</span>
    </button>
  );
};

export const PWAInstallFloatingButton: React.FC<
  Pick<PWAInstallProps, 'canInstall' | 'isStandalone' | 'promptInstall'>
> = ({ canInstall, isStandalone, promptInstall }) => {
  if (!canInstall || isStandalone) return null;

  return (
    <button
      type="button"
      className="bahaa-pwa-install-btn no-print"
      onClick={() => void promptInstall()}
      title="تثبيت نظام بهاء سوفت كتطبيق مستقل"
    >
      <Download size={14} aria-hidden="true" />
      <span>تثبيت التطبيق</span>
    </button>
  );
};

export const PWAInstallGuideModal: React.FC<
  Pick<PWAInstallProps, 'showIosGuide' | 'setShowIosGuide' | 'isIosInstallable'>
> = ({ showIosGuide, setShowIosGuide, isIosInstallable }) => {
  if (!showIosGuide) return null;

  return (
    <div
      className="modal-bg show"
      style={{ zIndex: 10005 }}
      onClick={(e) => {
        if (e.target === e.currentTarget) setShowIosGuide(false);
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwaIosGuideTitle"
    >
      <div className="modal" dir="rtl">
        <div className="modal-head">
          <h3 id="pwaIosGuideTitle">
            <Smartphone size={16} style={{ display: 'inline', marginLeft: 6 }} />
            تثبيت بهاء سوفت على جهازك
          </h3>
          <button
            type="button"
            className="close"
            onClick={() => setShowIosGuide(false)}
            aria-label="إغلاق"
          >
            <X size={16} />
          </button>
        </div>
        <div className="modal-body" style={{ lineHeight: 1.9 }}>
          {isIosInstallable ? (
            <>
              <p>لتثبيت نظام بهاء سوفت على شاشة هاتف iPhone أو iPad وتشغيله كتطبيق كامل:</p>
              <ol style={{ paddingRight: 20, margin: '10px 0 16px' }}>
                <li>
                  افتح الصفحة عبر متصفح <strong>Safari</strong> ثم اضغط على أيقونة{' '}
                  <strong>المشاركة</strong> <Share size={14} style={{ display: 'inline' }} /> أسفل أو أعلى الشاشة.
                </li>
                <li>
                  مرر للأسفل واختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.
                </li>
                <li>
                  اضغط <strong>إضافة (Add)</strong> ليظهر التطبيق بأيقونته الرسمية على الشاشة.
                </li>
              </ol>
            </>
          ) : (
            <>
              <p>لتثبيت نظام بهاء سوفت كتطبيق ويب مستقل يعمل بملء الشاشة:</p>
              <ul style={{ paddingRight: 20, margin: '10px 0 16px' }}>
                <li>
                  <strong>Google Chrome / Edge:</strong> اضغط على أيقونة التثبيت في شريط العنوان أو افتح قائمة المتصفح واختر <strong>تثبيت التطبيق (Install App)</strong>.
                </li>
                <li>
                  <strong>هواتف Android:</strong> من قائمة المتصفح ⋮ اختر <strong>إضافة إلى الشاشة الرئيسية / تثبيت التطبيق</strong>.
                </li>
              </ul>
            </>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn primary"
              onClick={() => setShowIosGuide(false)}
            >
              فهمت
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
