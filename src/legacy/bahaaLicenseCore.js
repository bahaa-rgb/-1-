import { FIREBASE_CONFIG, FIREBASE_SDK_URLS, bindBundledFirebase } from '../firebase/config';
import { openExternalSafeUrl } from '../utils/webBridge';

export function initBahaaLicenseCore() {
  if (window.__bahaaLicenseCoreInitialized) return;
  window.__bahaaLicenseCoreInitialized = true;
  const firebase = bindBundledFirebase();


 // Uses preserved FIREBASE_CONFIG imported from ../firebase/config

 // Uses FIREBASE_SDK_URLS imported from ../firebase/config

 // الرابط الافتراضي لموقع بهاء سوفت (يمكن تحديثه تلقائياً في أي وقت من لوحة الإدارة دون إعادة بناء APK)
 const DEFAULT_WEBSITE_URL = 'V127_موقع_بهاء_سوفت_الرسمي.html';
 const SITE_SETTINGS_LS_KEY = 'bahaa_soft_site_settings_v1';
 const OFFICIAL_BRAND_LOGO = (document.querySelector('.brand-logo-img')?.getAttribute('src') || '');

 const ANNUAL_DAYS = 365;
 const DEVICE_KEY = 'bahaa_soft_device_id_v1';
 const LAST_SEEN_KEY = 'bahaa_soft_last_server_ms_v1';
 const TIME_GUARD_KEY = 'bahaa_soft_time_guard_v6';
 const LIC_CACHE_KEY = 'bahaa_soft_lic_cache_v6';
 const SIG_SALT = 'BH$oft#Pro!2026@Kooly$LicV6*991';
 const CLOCK_ROLLBACK_TOLERANCE_MS = 120000;

 // ============ نظام الدخول التجريبي المجاني لمدة 3 أيام (72 ساعة) ============
 const TRIAL_DURATION_MS = 72 * 60 * 60 * 1000;
 const TRIAL_LS_KEY = 'bahaa_soft_trial_v1';
 const TRIAL_IDB_NAME = 'bahaa_soft_trial_idb_v1';
 const TRIAL_IDB_STORE = 'trial_meta';
 const TRIAL_IDB_KEY = 'device_trial';

 let isTrialSessionActive = false;
 let currentTrialRecord = null;
 let pendingOwnerRegistration = false;
 let trialCheck30sInterval = null;
 let trialUiTickInterval = null;
 let trialExactExpireTimer = null;
 let trialMonoBaseMs = 0;
 let trialMonoBasePerf = 0;

 function computeTrialSig(rec){
  return computeIntegritySig([
   'TRIAL3D',
   rec.deviceId || '',
   String(rec.trialStartedAt || 0),
   String(rec.trialExpiresAt || 0),
   String(rec.lastSeenAt || 0),
   rec.active ? '1' : '0',
   rec.expired ? '1' : '0'
  ].join('|'));
 }

 function verifyTrialRecord(rec){
  if(!rec || typeof rec !== 'object') return null;
  if(!rec.trialStartedAt || !rec.trialExpiresAt || !rec.deviceId) return null;
  if(rec.sig !== computeTrialSig(rec)) return null;
  if((rec.trialExpiresAt - rec.trialStartedAt) > TRIAL_DURATION_MS + 1000) return null;
  if(rec.trialExpiresAt <= rec.trialStartedAt) return null;
  return rec;
 }

 function signTrialRecord(rec){
  const clean = {
   deviceId: rec.deviceId || getDeviceId(),
   trialStartedAt: Math.floor(Number(rec.trialStartedAt) || 0),
   trialExpiresAt: Math.floor(Number(rec.trialExpiresAt) || 0),
   lastSeenAt: Math.floor(Number(rec.lastSeenAt) || 0),
   active: !!rec.active,
   expired: !!rec.expired
  };
  clean.sig = computeTrialSig(clean);
  return clean;
 }

 function openTrialIdb(){
  return new Promise((resolve) => {
   if(typeof indexedDB === 'undefined'){ resolve(null); return; }
   try{
    const req = indexedDB.open(TRIAL_IDB_NAME, 1);
    req.onupgradeneeded = () => {
     const dbRef = req.result;
     if(!dbRef.objectStoreNames.contains(TRIAL_IDB_STORE)){
      dbRef.createObjectStore(TRIAL_IDB_STORE);
     }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
   }catch{ resolve(null); }
  });
 }

 async function readTrialFromIdb(){
  const idb = await openTrialIdb();
  if(!idb) return { state: 'unavailable', data: null };
  return new Promise((resolve) => {
   try{
    const tx = idb.transaction(TRIAL_IDB_STORE, 'readonly');
    const getReq = tx.objectStore(TRIAL_IDB_STORE).get(TRIAL_IDB_KEY);
    getReq.onsuccess = () => {
     const raw = getReq.result;
     if(!raw){ resolve({ state: 'missing', data: null }); return; }
     const parsed = typeof raw === 'string' ? decodePayload(raw) : raw;
     const valid = verifyTrialRecord(parsed);
     resolve(valid ? { state: 'ok', data: valid } : { state: 'tampered', data: null });
    };
    getReq.onerror = () => resolve({ state: 'unavailable', data: null });
   }catch{ resolve({ state: 'unavailable', data: null }); }
  });
 }

 async function writeTrialToIdb(signedRec){
  const idb = await openTrialIdb();
  if(!idb) return;
  try{
   const tx = idb.transaction(TRIAL_IDB_STORE, 'readwrite');
   tx.objectStore(TRIAL_IDB_STORE).put(encodePayload(signedRec), TRIAL_IDB_KEY);
  }catch{}
 }

 function readTrialFromLocalStorage(){
  const raw = localStorage.getItem(TRIAL_LS_KEY);
  if(!raw) return { state: 'missing', data: null };
  const parsed = decodePayload(raw);
  const valid = verifyTrialRecord(parsed);
  return valid ? { state: 'ok', data: valid } : { state: 'tampered', data: null };
 }

 function saveTrialDual(rec){
  const signed = signTrialRecord(rec);
  currentTrialRecord = signed;
  try{ localStorage.setItem(TRIAL_LS_KEY, encodePayload(signed)); }catch{}
  writeTrialToIdb(signed);
  return signed;
 }

 function getEffectiveTrialNowMs(rec){
  const r = rec || currentTrialRecord;
  const localNow = Date.now();
  const monoNow = trialMonoBaseMs > 0
   ? (trialMonoBaseMs + Math.max(0, perfNow() - trialMonoBasePerf))
   : 0;
  const estServerNow = syncedServerMs > 0 ? estimatedServerNowMs() : 0;
  const maxNow = Math.max(
   localNow,
   Number(r?.lastSeenAt || 0),
   Number(persistedLocalWatermarkMs || 0),
   Number(persistedServerMs || 0),
   monoNow,
   estServerNow
  );
  if(trialMonoBaseMs === 0 || maxNow > monoNow){
   trialMonoBaseMs = maxNow;
   trialMonoBasePerf = perfNow();
  }
  return maxNow;
 }

 function formatTrialRemainingHM(msLeft){
  if(msLeft <= 0) return 'انتهت المدة';
  const totalMins = Math.max(1, Math.ceil(msLeft / 60000));
  const days = Math.floor(totalMins / 1440);
  const hours = Math.floor((totalMins % 1440) / 60);
  const mins = totalMins % 60;
  const parts = [];
  if(days > 0) parts.push(days + ' يوم');
  if(hours > 0) parts.push(hours + ' ساعة');
  parts.push(mins + ' دقيقة');
  return parts.join(' و ');
 }

 function reconcileTrialRecords(lsRes, idbRes){
  if(lsRes.state === 'tampered' || idbRes.state === 'tampered'){
   return { state: 'tampered', data: null };
  }
  const a = lsRes.state === 'ok' ? lsRes.data : null;
  const b = idbRes.state === 'ok' ? idbRes.data : null;
  if(!a && !b) return { state: 'missing', data: null };
  if(a && !b){
   saveTrialDual(a);
   return { state: 'ok', data: a };
  }
  if(!a && b){
   // استعادة معرّف الجهاز والسجل في حال تم مسح localStorage
   if(b.deviceId){
    try{ localStorage.setItem(DEVICE_KEY, b.deviceId); }catch{}
   }
   saveTrialDual(b);
   return { state: 'ok', data: b };
  }
  const merged = signTrialRecord({
   deviceId: b.deviceId || a.deviceId || getDeviceId(),
   trialStartedAt: Math.min(a.trialStartedAt, b.trialStartedAt),
   trialExpiresAt: Math.min(a.trialExpiresAt, b.trialExpiresAt),
   lastSeenAt: Math.max(a.lastSeenAt, b.lastSeenAt),
   active: a.active && b.active && !a.expired && !b.expired,
   expired: !!(a.expired || b.expired)
  });
  saveTrialDual(merged);
  return { state: 'ok', data: merged };
 }

 async function loadReconciledTrial(){
  const lsRes = readTrialFromLocalStorage();
  const idbRes = await readTrialFromIdb();
  return reconcileTrialRecords(lsRes, idbRes);
 }

 function stopTrialTimers(){
  if(trialCheck30sInterval){ clearInterval(trialCheck30sInterval); trialCheck30sInterval = null; }
  if(trialUiTickInterval){ clearInterval(trialUiTickInterval); trialUiTickInterval = null; }
  if(trialExactExpireTimer){ clearTimeout(trialExactExpireTimer); trialExactExpireTimer = null; }
 }

 function isTrialValidRecord(rec){
  if(!rec) return false;
  if(rec.expired) return false;
  const nowMs = getEffectiveTrialNowMs(rec);
  return nowMs < rec.trialExpiresAt;
 }

 function deactivateTrialForPaidLicense(){
  if(!isTrialSessionActive) return;
  stopTrialTimers();
  isTrialSessionActive = false;
  if(currentTrialRecord){
   saveTrialDual({
    ...currentTrialRecord,
    active: false,
    lastSeenAt: getEffectiveTrialNowMs(currentTrialRecord)
   });
  }
  updateTrialIndicatorsUI();
  if(typeof window.updateTopUserUI === 'function') window.updateTopUserUI();
 }

 function updateTrialIndicatorsUI(){
  const inTrial = !!(isTrialSessionActive && currentTrialRecord && !currentTrialRecord.expired);
  const nowMs = getEffectiveTrialNowMs(currentTrialRecord);
  const leftMs = inTrial ? Math.max(0, currentTrialRecord.trialExpiresAt - nowMs) : 0;

  const accBtn = document.getElementById('v28AccountBtn');
  const badge = document.getElementById('activeUserBadge');
  const mn = document.getElementById('v28MenuUserName');
  const mr = document.getElementById('v28MenuUserRole');
  if(accBtn) accBtn.classList.toggle('is-trial-mode', inTrial);
  if(badge){
   badge.classList.toggle('is-trial-badge', inTrial);
   if(inTrial) badge.textContent = 'تجريبي';
  }
  if(inTrial){
   if(mn) mn.textContent = 'وضع تجريبي (المدير)';
   if(mr) mr.textContent = 'صلاحيات كاملة — فترة تجريبية 3 أيام';
  }

  const menu = document.getElementById('v28AccountMenu');
  if(menu){
   let box = document.getElementById('v28TrialStatusBox');
   let actBtn = document.getElementById('v28TrialActivateBtn');
   let outBtn = document.getElementById('v28TrialLogoutBtn');
   if(inTrial){
    if(!box){
     box = document.createElement('div');
     box.id = 'v28TrialStatusBox';
     box.className = 'v28-trial-box';
     const head = menu.querySelector('.v28-acc-menu-head');
     if(head && head.nextSibling) menu.insertBefore(box, head.nextSibling);
     else menu.appendChild(box);
    }
    box.innerHTML = `
     <div class="v28-trial-box-title">
      <span>🚀 فترة تجريبية مجانية</span>
      <span class="t-pill">3 أيام</span>
     </div>
     <div class="v28-trial-rem">⏳ المتبقي: <b id="v28TrialRemVal">${formatTrialRemainingHM(leftMs)}</b></div>`;

    if(!actBtn){
     actBtn = document.createElement('button');
     actBtn.id = 'v28TrialActivateBtn';
     actBtn.type = 'button';
     actBtn.className = 'v28-acc-item trial-activate-btn';
     actBtn.innerHTML = '<span>🔑</span><span>تفعيل النظام الآن</span>';
     actBtn.onclick = () => {
      if(typeof window.closeV28AccountMenu === 'function') window.closeV28AccountMenu();
      window.openTrialActivationScreen();
     };
     menu.appendChild(actBtn);
    }
    if(!outBtn){
     outBtn = document.createElement('button');
     outBtn.id = 'v28TrialLogoutBtn';
     outBtn.type = 'button';
     outBtn.className = 'v28-acc-item danger trial-logout-btn';
     outBtn.innerHTML = '<span>🚪</span><span>تسجيل الخروج من النظام التجريبي</span>';
     outBtn.onclick = () => {
      if(typeof window.closeV28AccountMenu === 'function') window.closeV28AccountMenu();
      window.bahaaLogoutTrial(true);
     };
     menu.appendChild(outBtn);
    }
    box.classList.remove('hidden');
    actBtn.classList.remove('hidden');
    outBtn.classList.remove('hidden');
   }else{
    if(box) box.classList.add('hidden');
    if(actBtn) actBtn.classList.add('hidden');
    if(outBtn) outBtn.classList.add('hidden');
   }
  }

  const sidebar = document.getElementById('sidebar');
  if(sidebar){
   let card = document.getElementById('sidebarTrialCard');
   if(inTrial){
    if(!card){
     card = document.createElement('div');
     card.id = 'sidebarTrialCard';
     card.className = 'sidebar-trial-card';
     const foot = sidebar.querySelector('.sidefoot');
     if(foot) sidebar.insertBefore(card, foot);
     else sidebar.appendChild(card);
    }
    card.innerHTML = `
     <div class="st-head"><span>🚀 فترة تجريبية مجانية (3 أيام)</span></div>
     <div class="st-meta">
      <div><span>البدء:</span><b>${formatDateTimeAr(currentTrialRecord.trialStartedAt)}</b></div>
      <div><span>الانتهاء:</span><b>${formatDateTimeAr(currentTrialRecord.trialExpiresAt)}</b></div>
      <div><span>المتبقي:</span><b id="sidebarTrialRemVal" style="color:#ffed0b">${formatTrialRemainingHM(leftMs)}</b></div>
     </div>
     <div class="st-actions">
      <button type="button" class="st-btn st-btn-act" onclick="if(typeof closeSidebarDrawer==='function')closeSidebarDrawer();window.openTrialActivationScreen()">🔑 تفعيل النسخة الكاملة</button>
      <button type="button" class="st-btn st-btn-out" onclick="if(typeof closeSidebarDrawer==='function')closeSidebarDrawer();window.bahaaLogoutTrial(true)">🚪 تسجيل الخروج من النظام التجريبي</button>
     </div>`;
    card.classList.remove('hidden');
   }else if(card){
    card.classList.add('hidden');
   }
  }
 }

 function showTrialExpiredModal(reason=''){
  stopTrialTimers();
  clearTimers();
  isTrialSessionActive = false;
  if(currentTrialRecord){
   saveTrialDual({
    ...currentTrialRecord,
    active: false,
    expired: true,
    lastSeenAt: getEffectiveTrialNowMs(currentTrialRecord)
   });
  }
  updateTrialIndicatorsUI();
  setAppLocked(true);
  activeLockRenderer = () => showTrialExpiredModal(reason);

  const devId = getDeviceId();
  const waMsg = encodeURIComponent(
   `مرحباً، انتهت الفترة التجريبية المجانية (3 أيام) في نظام بهاء سوفت وأرغب في تفعيل النسخة الكاملة.\nمعرّف الجهاز: ${devId}`
  );
  const startTxt = currentTrialRecord?.trialStartedAt ? formatDateTimeAr(currentTrialRecord.trialStartedAt) : '—';
  const endTxt = currentTrialRecord?.trialExpiresAt ? formatDateTimeAr(currentTrialRecord.trialExpiresAt) : '—';

  mountOverlay(`
   <div class="lic-card">
    <div class="lic-brand-head">
     <div class="lic-logo-box"><img src="${OFFICIAL_BRAND_LOGO}" alt="شعار بهاء سوفت"></div>
     <div style="margin-bottom:8px"><span class="lic-badge expired">⏳ انتهت المدة التجريبية</span></div>
     <h2>انتهت الفترة التجريبية المجانية (3 أيام)</h2>
     <p>${reason || 'شكراً لتجربتك نظام بهاء سوفت. لمتابعة العمل بجميع المميزات يرجى تفعيل النسخة الكاملة.'}</p>
    </div>
    <div class="lic-trial-safe-note">
     💾 اطمئن: جميع البيانات والفواتير والأصناف المدخلة خلال التجربة محفوظة بالكامل على جهازك، ويمكنك الاستمرار بها فور التفعيل.
    </div>
    <div class="lic-grid">
     <div class="lic-box"><span>بدء التجربة</span><b>${startTxt}</b></div>
     <div class="lic-box"><span>انتهاء التجربة</span><b>${endTxt}</b></div>
     <div class="lic-box" style="grid-column:1/-1;text-align:center"><span>معرّف الجهاز</span><b class="lic-ltr" style="font-family:monospace;text-align:center">${devId}</b></div>
    </div>
    <div class="lic-actions">
     <button type="button" class="btn primary wide" id="trialExpActivateBtn">🔑 تفعيل النظام الآن</button>
     <a class="btn wa-btn wide" target="_blank" href="https://wa.me/967775412283?text=${waMsg}" style="text-align:center;text-decoration:none;padding:11px">💬 طلب التفعيل عبر واتساب (775412283)</a>
     <button type="button" class="btn danger wide" id="trialExpLogoutBtn">🚪 تسجيل الخروج من النظام التجريبي</button>
    </div>
    <div class="lic-foot"><span></span><b>المبرمج والمطور بهاء الكولي</b><span></span></div>
   </div>`);

  document.getElementById('trialExpActivateBtn').onclick = () => window.openTrialActivationScreen();
  document.getElementById('trialExpLogoutBtn').onclick = () => window.bahaaLogoutTrial(false);
 }

 function checkTrialStatusNow(){
  if(!isTrialSessionActive) return true;
  if(!currentTrialRecord){
   showTrialExpiredModal();
   return false;
  }
  const nowMs = getEffectiveTrialNowMs(currentTrialRecord);
  if(nowMs > currentTrialRecord.lastSeenAt){
   saveTrialDual({ ...currentTrialRecord, lastSeenAt: nowMs });
  }
  if(nowMs > persistedLocalWatermarkMs){
   saveTimeGuard(false, nowMs);
  }
  if(currentTrialRecord.expired || nowMs >= currentTrialRecord.trialExpiresAt){
   showTrialExpiredModal();
   return false;
  }
  return true;
 }
 window.checkBahaaTrialNow = checkTrialStatusNow;

 function startTrialTimers(){
  stopTrialTimers();
  if(!isTrialSessionActive || !currentTrialRecord) return;
  const left = currentTrialRecord.trialExpiresAt - getEffectiveTrialNowMs(currentTrialRecord);
  if(left <= 0){
   showTrialExpiredModal();
   return;
  }
  trialExactExpireTimer = setTimeout(() => {
   checkTrialStatusNow();
  }, Math.min(left + 250, 2147483000));

  trialCheck30sInterval = setInterval(async () => {
   if(!isTrialSessionActive) return;
   if(navigator.onLine !== false && currentAuthUser && fs){
    try{ await getServerNowMs(currentAuthUser.uid); }catch{}
   }
   if(checkTrialStatusNow()){
    const res = await loadReconciledTrial();
    if(res.state === 'tampered' || (res.data && (res.data.expired || getEffectiveTrialNowMs(res.data) >= res.data.trialExpiresAt))){
     showTrialExpiredModal();
    }
   }
  }, 30000);

  trialUiTickInterval = setInterval(() => {
   if(!isTrialSessionActive || !currentTrialRecord) return;
   const rem = currentTrialRecord.trialExpiresAt - getEffectiveTrialNowMs(currentTrialRecord);
   if(rem <= 0){
    showTrialExpiredModal();
    return;
   }
   const remText = formatTrialRemainingHM(rem);
   const elMenu = document.getElementById('v28TrialRemVal');
   const elSide = document.getElementById('sidebarTrialRemVal');
   if(elMenu) elMenu.textContent = remText;
   if(elSide) elSide.textContent = remText;
  }, 15000);
 }

 function enterTrialMode(rec){
  isTrialSessionActive = true;
  currentTrialRecord = saveTrialDual({ ...rec, active: true, expired: false });
  trialMonoBaseMs = getEffectiveTrialNowMs(currentTrialRecord);
  trialMonoBasePerf = perfNow();

  const localAuth = document.getElementById('authScreen');
  if(localAuth){ localAuth.classList.add('hidden'); localAuth.style.display = 'none'; }
  unlockApp();
  refreshAppAfterSessionUnlock();
  startTrialTimers();
  if(typeof window.updateTopUserUI === 'function') window.updateTopUserUI();
  updateTrialIndicatorsUI();
  if(typeof window.renderContactLicensePanel === 'function') window.renderContactLicensePanel();
 }

 async function handleStartOrResumeTrial(errElId){
  const errEl = document.getElementById(errElId || 'licErr');
  const loaded = await loadReconciledTrial();
  if(loaded.state === 'tampered'){
   if(errEl) errEl.textContent = 'تم اكتشاف تعديل في بيانات الفترة التجريبية على هذا الجهاز. يرجى تفعيل النظام.';
   return;
  }
  const nowMs = getEffectiveTrialNowMs(loaded.data);
  if(loaded.state === 'ok' && loaded.data){
   if(loaded.data.expired || nowMs >= loaded.data.trialExpiresAt){
    saveTrialDual({ ...loaded.data, active: false, expired: true, lastSeenAt: nowMs });
    if(errEl) errEl.textContent = 'انتهت الفترة التجريبية المجانية (3 أيام) لهذا الجهاز مسبقاً. يرجى تسجيل الدخول وتفعيل النظام.';
    showTrialExpiredModal();
    return;
   }
   enterTrialMode({ ...loaded.data, lastSeenAt: nowMs });
   if(typeof window.toast === 'function') window.toast('تم الدخول في الوضع التجريبي — المتبقي: ' + formatTrialRemainingHM(loaded.data.trialExpiresAt - nowMs));
   return;
  }
  const fresh = {
   deviceId: getDeviceId(),
   trialStartedAt: nowMs,
   trialExpiresAt: nowMs + TRIAL_DURATION_MS,
   lastSeenAt: nowMs,
   active: true,
   expired: false
  };
  enterTrialMode(fresh);
  if(typeof window.toast === 'function') window.toast('مرحباً بك! تم تفعيل الفترة التجريبية المجانية لمدة 3 أيام بكامل الصلاحيات.');
 }

 window.bahaaLogoutTrial = function(askConfirm=true){
  if(askConfirm && !confirm('هل تريد تسجيل الخروج من النظام التجريبي؟\nستبقى بياناتك محفوظة، ولن يُصفّر عدّاد الـ 3 أيام.')) return;
  stopTrialTimers();
  isTrialSessionActive = false;
  if(currentTrialRecord){
   const nowMs = getEffectiveTrialNowMs(currentTrialRecord);
   saveTrialDual({
    ...currentTrialRecord,
    active: false,
    expired: currentTrialRecord.expired || nowMs >= currentTrialRecord.trialExpiresAt,
    lastSeenAt: nowMs
   });
  }
  updateTrialIndicatorsUI();
  if(typeof window.updateTopUserUI === 'function') window.updateTopUserUI();
  setAppLocked(true);
  if(navigator.onLine === false && !auth){
   showOfflineRequiredModal('تم تسجيل الخروج من النظام التجريبي. يمكنك العودة لاستكمال المدة المتبقية أو التفعيل عند توفر الإنترنت.');
  }else{
   showFirebaseLoginModal();
  }
 };

 window.openTrialActivationScreen = function(){
  if(currentAuthUser){
   showRenewModal('أدخل كود التفعيل لتشغيل النسخة الكاملة مع الاحتفاظ بكامل بياناتك.', currentLicense, isTrialSessionActive && !isLicenseLocked);
  }else{
   showFirebaseLoginModal('سجّل الدخول أو أنشئ حساباً جديداً لإدخال كود التفعيل وتشغيل النسخة الكاملة.');
  }
 };

 if(typeof window.go === 'function' && !window.__bahaaTrialGoWrapped){
  window.__bahaaTrialGoWrapped = true;
  const _trialOrigGo = window.go;
  window.go = function(v, opts){
   if(isTrialSessionActive && !checkTrialStatusNow()) return;
   return _trialOrigGo.apply(this, arguments);
  };
 }

 if(typeof window.updateTopUserUI === 'function' && !window.__bahaaTrialUiWrapped){
  window.__bahaaTrialUiWrapped = true;
  const _trialOrigUi = window.updateTopUserUI;
  window.updateTopUserUI = function(){
   const r = _trialOrigUi.apply(this, arguments);
   updateTrialIndicatorsUI();
   return r;
  };
 }

 function buildTrialLoginButtonHtml(){
  const lsRes = readTrialFromLocalStorage();
  const rec = lsRes.state === 'ok' ? lsRes.data : currentTrialRecord;
  const nowMs = getEffectiveTrialNowMs(rec);
  const isExpired = lsRes.state === 'tampered' || !!(rec && (rec.expired || nowMs >= rec.trialExpiresAt));
  const hasRemaining = !isExpired && !!(rec && rec.trialExpiresAt > nowMs);
  const btnCls = isExpired ? 'lic-trial-btn wide is-expired' : 'lic-trial-btn wide';
  const btnLabel = isExpired
   ? `<span>⏳ انتهت الفترة التجريبية (3 أيام)</span><span class="trial-gold-tag">مطلوب التفعيل</span>`
   : `<span>🚀 دخول تجريبي مجاني (3 أيام)</span><span class="trial-gold-tag">مجاني</span>`;
  const noteHtml = isExpired
   ? `<p class="lic-trial-note expired">انتهت الفترة التجريبية المجانية لهذا الجهاز مسبقاً — يرجى تسجيل الدخول وتفعيل النظام للاستمرار.</p>`
   : (hasRemaining
     ? `<p class="lic-trial-note">جرّب جميع أقسام النظام بالكامل مجاناً لمدة 3 أيام — المتبقي حالياً: <b>${formatTrialRemainingHM(rec.trialExpiresAt - nowMs)}</b></p>`
     : `<p class="lic-trial-note">جرّب جميع أقسام النظام بالكامل مجاناً لمدة 3 أيام — متاح لمرة واحدة فقط لهذا الجهاز</p>`);
  return `<div class="lic-trial-wrap wide"><button type="button" class="${btnCls}" id="licTrialStartBtn">${btnLabel}</button>${noteHtml}</div>`;
 }

 function refreshTrialButtonInOverlay(){
  const btn = document.getElementById('licTrialStartBtn');
  if(!btn) return;
  const wrap = btn.closest('.lic-trial-wrap');
  if(!wrap) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = buildTrialLoginButtonHtml();
  const newWrap = tmp.firstElementChild;
  if(newWrap){
   wrap.replaceWith(newWrap);
   const newBtn = document.getElementById('licTrialStartBtn');
   if(newBtn){
    const errId = document.getElementById('licErr') ? 'licErr' : 'licOfflineErr';
    newBtn.onclick = () => handleStartOrResumeTrial(errId);
   }
  }
 }
 const BOOT_PERF_MS = (typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : 0;

 // ============ أدوات التوقيع والترميز المحلي الموثوق (تعمل بدون إنترنت وداخل APK) ============
 function computeIntegritySig(rawStr){
  const input = String(rawStr || '') + '|' + SIG_SALT;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for(let i = 0; i < input.length; i++){
   const c = input.charCodeAt(i);
   h1 ^= c;
   h1 = Math.imul(h1, 0x01000193);
   h2 ^= (c + i * 31);
   h2 = Math.imul(h2, 0x85ebca6b);
   h2 = (h2 << 13) | (h2 >>> 19);
  }
  h1 ^= h2 >>> 7;
  h2 ^= h1 >>> 11;
  return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0'));
 }

 function encodePayload(obj){
  const json = JSON.stringify(obj);
  try{
   return btoa(unescape(encodeURIComponent(json)));
  }catch{
   return json;
  }
 }

 function decodePayload(str){
  if(!str) return null;
  try{
   if(str.trim().startsWith('{')) return JSON.parse(str);
   return JSON.parse(decodeURIComponent(escape(atob(str))));
  }catch{
   return null;
  }
 }

 function getDeviceId(){
  let devId = localStorage.getItem(DEVICE_KEY);
  if(!devId){
   const raw = [navigator.userAgent, screen.width, screen.height, Intl.DateTimeFormat().resolvedOptions().timeZone, Date.now(), Math.random()].join('|');
   let hash = 0;
   for(let i=0;i<raw.length;i++) hash = ((hash<<5)-hash) + raw.charCodeAt(i) | 0;
   devId = 'DEV-' + Math.abs(hash).toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2,6).toUpperCase();
   localStorage.setItem(DEVICE_KEY, devId);
  }
  return devId;
 }

 // ============ إدارة الوقت والحماية ضد إرجاع وتغيير ساعة الجهاز ============
 let syncedServerMs = 0;
 let syncedPerfMs = 0;
 let serverClockOffsetMs = 0;
 let cachedClockOffsetMs = 0;
 let persistedServerMs = 0;
 let persistedLocalWatermarkMs = 0;
 let timeGuardTampered = false;

 function perfNow(){
  return (typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : 0;
 }

 function makeTimeGuardSig(tObj){
  return computeIntegritySig([tObj.dev, tObj.srv, tObj.wm, tObj.off].join('|'));
 }

 function loadTimeGuard(){
  const devId = getDeviceId();
  const legacyServerMs = Number(localStorage.getItem(LAST_SEEN_KEY) || 0) || 0;
  persistedServerMs = legacyServerMs;
  persistedLocalWatermarkMs = legacyServerMs;
  timeGuardTampered = false;
  const raw = localStorage.getItem(TIME_GUARD_KEY);
  if(!raw) return;
  const parsed = decodePayload(raw);
  if(!parsed || typeof parsed !== 'object' || parsed.dev !== devId || parsed.s !== makeTimeGuardSig(parsed)){
   // تجاهل السجل التالف أو القديم بهدوء دون قفل الحساب المفعّل أوفلاين
   timeGuardTampered = false;
   return;
  }
  persistedServerMs = Math.max(legacyServerMs, Number(parsed.srv || 0) || 0);
  persistedLocalWatermarkMs = Math.max(persistedServerMs, Number(parsed.wm || 0) || 0);
  cachedClockOffsetMs = Number(parsed.off || 0) || 0;
 }

 function saveTimeGuard(isAuthoritativeServer, nowMs){
  const devId = getDeviceId();
  if(isAuthoritativeServer){
   // وقت خادم Firebase هو المرجع الأعلى دائماً لتصفير أي انحراف سابق وتحديث localStorage وIndexedDB معاً
   persistedServerMs = nowMs;
   persistedLocalWatermarkMs = nowMs;
   cachedClockOffsetMs = serverClockOffsetMs;
   timeGuardTampered = false;
   try{ localStorage.setItem(LAST_SEEN_KEY, String(Math.floor(persistedServerMs))); }catch{}
  }else{
   if(nowMs > persistedLocalWatermarkMs) persistedLocalWatermarkMs = nowMs;
  }
  const obj = {
   dev: devId,
   srv: Math.floor(persistedServerMs),
   wm: Math.floor(persistedLocalWatermarkMs),
   off: Math.floor(syncedServerMs ? serverClockOffsetMs : cachedClockOffsetMs)
  };
  obj.s = makeTimeGuardSig(obj);
  const enc = encodePayload(obj);
  try{ localStorage.setItem(TIME_GUARD_KEY, enc); }catch{}
  if(typeof vaultIdbPut === 'function'){ vaultIdbPut(LIC_IDB_TIME_KEY, enc); }
 }

 function anchorServerTime(serverMs){
  syncedServerMs = serverMs;
  syncedPerfMs = perfNow();
  serverClockOffsetMs = serverMs - Date.now();
  cachedClockOffsetMs = serverClockOffsetMs;
  saveTimeGuard(true, serverMs);
 }

 function detectClockRollback(refSyncedAtMs=0, refOffsetMs=null){
  // إلغاء القفل الخاطئ عند إغلاق الإنترنت والاكتفاء بالعدّاد التصاعدي estimatedServerNowMs بصمت
  return false;
 }

 function estimatedServerNowMs(){
  const activeOffset = syncedServerMs ? serverClockOffsetMs : cachedClockOffsetMs;
  const wallNow = Date.now() + activeOffset;
  if(syncedServerMs > 0){
   const monoNow = syncedServerMs + Math.max(0, perfNow() - syncedPerfMs);
   return Math.max(monoNow, wallNow, persistedLocalWatermarkMs);
  }
  const sessionElapsed = Math.max(0, perfNow() - BOOT_PERF_MS);
  const floorNow = persistedLocalWatermarkMs > 0 ? (persistedLocalWatermarkMs + sessionElapsed) : 0;
  return Math.max(wallNow, floorNow);
 }

 // ============ الذاكرة المحلية الآمنة للترخيص (IndexedDB + LocalStorage + SHA-256 Seal — تعمل أوفلاين بدون Cloud Functions) ============
 const LIC_IDB_NAME = 'bahaa_soft_lic_vault_idb_v1';
 const LIC_IDB_STORE = 'signed_licenses';
 const LIC_IDB_CERT_KEY = 'active_cert_v2';
 const LIC_IDB_DEV_KEY = 'device_id_v1';
 const LIC_IDB_TIME_KEY = 'time_guard_v1';
 const LIC_SIGNED_LS_KEY = 'bahaa_soft_lic_cache_v7';
 const LIC_EXPLICIT_LOGOUT_KEY = 'bahaa_soft_explicit_logout_v1';

 // دالة SHA-256 نقية تعمل أوفلاين بالكامل على جميع البيئات (file:// الكمبيوتر + Android WebView + HTML/PWA)
 const bahaaSha256Hex = (function(){
  const K256 = [
   0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
   0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
   0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
   0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
   0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
   0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
   0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
   0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ];
  return function sha256Hex(str){
   const bytes = new TextEncoder().encode(String(str || ''));
   const l = bytes.length;
   const bitLenHi = Math.floor((l * 8) / 0x100000000);
   const bitLenLo = (l * 8) >>> 0;
   const padLen = ((l + 8) >> 6) + 1;
   const w = new Uint32Array(padLen * 16);
   for(let i = 0; i < l; i++) w[i >> 2] = (w[i >> 2] | (bytes[i] << (24 - (i & 3) * 8))) >>> 0;
   w[l >> 2] = (w[l >> 2] | (0x80 << (24 - (l & 3) * 8))) >>> 0;
   w[w.length - 2] = bitLenHi;
   w[w.length - 1] = bitLenLo;

   let h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a;
   let h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
   const m = new Uint32Array(64);
   const rotr = (x, n) => ((x >>> n) | (x << (32 - n))) >>> 0;

   for(let off = 0; off < w.length; off += 16){
    for(let i = 0; i < 16; i++) m[i] = w[off + i];
    for(let i = 16; i < 64; i++){
     const s0 = (rotr(m[i-15],7) ^ rotr(m[i-15],18) ^ (m[i-15] >>> 3)) >>> 0;
     const s1 = (rotr(m[i-2],17) ^ rotr(m[i-2],19) ^ (m[i-2] >>> 10)) >>> 0;
     m[i] = (m[i-16] + s0 + m[i-7] + s1) >>> 0;
    }
    let a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,h=h7;
    for(let i = 0; i < 64; i++){
     const S1 = (rotr(e,6) ^ rotr(e,11) ^ rotr(e,25)) >>> 0;
     const ch = ((e & f) ^ ((~e) & g)) >>> 0;
     const t1 = (h + S1 + ch + K256[i] + m[i]) >>> 0;
     const S0 = (rotr(a,2) ^ rotr(a,13) ^ rotr(a,22)) >>> 0;
     const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
     const t2 = (S0 + maj) >>> 0;
     h=g; g=f; f=e; e=(d + t1) >>> 0; d=c; c=b; b=a; a=(t1 + t2) >>> 0;
    }
    h0=(h0+a)>>>0; h1=(h1+b)>>>0; h2=(h2+c)>>>0; h3=(h3+d)>>>0;
    h4=(h4+e)>>>0; h5=(h5+f)>>>0; h6=(h6+g)>>>0; h7=(h7+h)>>>0;
   }
   return [h0,h1,h2,h3,h4,h5,h6,h7].map(v => (v >>> 0).toString(16).padStart(8, '0')).join('');
  };
 })();

 function canonicalJsonStringify(val){
  if(val === null || typeof val !== 'object') return JSON.stringify(val);
  if(Array.isArray(val)) return '[' + val.map(v => canonicalJsonStringify(v === undefined ? null : v)).join(',') + ']';
  const keys = Object.keys(val).filter(k => val[k] !== undefined).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJsonStringify(val[k])).join(',') + '}';
 }

 let inMemoryVaultRecord = null;

 function openLicenseVaultIdb(){
  return new Promise((resolve) => {
   if(typeof indexedDB === 'undefined'){ resolve(null); return; }
   try{
    const req = indexedDB.open(LIC_IDB_NAME, 1);
    req.onupgradeneeded = () => {
     const dbRef = req.result;
     if(!dbRef.objectStoreNames.contains(LIC_IDB_STORE)){
      dbRef.createObjectStore(LIC_IDB_STORE);
     }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
   }catch{ resolve(null); }
  });
 }

 async function vaultIdbPut(key, val){
  const idb = await openLicenseVaultIdb();
  if(!idb) return;
  try{
   await new Promise((resolve) => {
    const tx = idb.transaction(LIC_IDB_STORE, 'readwrite');
    tx.objectStore(LIC_IDB_STORE).put(val, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
   });
  }catch{}
 }

 async function vaultIdbGet(key){
  const idb = await openLicenseVaultIdb();
  if(!idb) return null;
  return new Promise((resolve) => {
   try{
    const tx = idb.transaction(LIC_IDB_STORE, 'readonly');
    const req = tx.objectStore(LIC_IDB_STORE).get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => resolve(null);
   }catch{ resolve(null); }
  });
 }

 async function vaultIdbDelete(key){
  const idb = await openLicenseVaultIdb();
  if(!idb) return;
  try{
   await new Promise((resolve) => {
    const tx = idb.transaction(LIC_IDB_STORE, 'readwrite');
    tx.objectStore(LIC_IDB_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
   });
  }catch{}
 }

 function makeLicenseCacheSig(c){
  const clean = { ...c };
  delete clean.sig;
  delete clean.sig256;
  const body = canonicalJsonStringify(clean);
  const k1 = bahaaSha256Hex(SIG_SALT + '|' + (clean.deviceId || '') + '|BAHAA_V124_OFFLINE_SEAL|' + body);
  return bahaaSha256Hex(k1 + '|' + SIG_SALT + '|' + (clean.uid || '') + '|' + (clean.plan || ''));
 }

 function normalizeOfflineRecord(lic, extra={}){
  const expiresMs = lic.plan === 'lifetime'
   ? null
   : (lic.expiresAt?.toMillis
      ? lic.expiresAt.toMillis()
      : (typeof lic.expiresAtMs === 'number'
         ? lic.expiresAtMs
         : (typeof lic.expiresMs === 'number' ? lic.expiresMs : 0)));
  const activatedAtMs = lic.activatedAt?.toMillis
   ? lic.activatedAt.toMillis()
   : (typeof lic.activatedAtMs === 'number'
      ? lic.activatedAtMs
      : (lic.updatedAt?.toMillis ? lic.updatedAt.toMillis() : (lic.createdAt?.toMillis ? lic.createdAt.toMillis() : Math.floor(syncedServerMs || estimatedServerNowMs()))));
  const role = extra.role || lic.role || 'admin';
  const payload = {
   uid: lic.uid || currentAuthUser?.uid || '',
   ownerUid: extra.ownerUid || lic.ownerUid || lic.uid || currentAuthUser?.uid || '',
   email: lic.email || currentAuthUser?.email || '',
   displayName: extra.displayName || lic.displayName || currentAuthUser?.displayName || lic.email || currentAuthUser?.email || (role === 'employee' ? 'موظف' : 'المدير الرئيسي'),
   jobTitle: extra.jobTitle ?? lic.jobTitle ?? '',
   role,
   isPrimaryAdmin: role === 'admin',
   permissions: Array.isArray(extra.permissions) ? [...extra.permissions] : (Array.isArray(lic.permissions) ? [...lic.permissions] : []),
   permActions: extra.permActions || lic.permActions || {},
   permWarehouses: extra.permWarehouses || lic.permWarehouses || {},
   allowedWarehouses: Array.isArray(extra.allowedWarehouses) ? [...extra.allowedWarehouses] : (Array.isArray(lic.allowedWarehouses) ? [...lic.allowedWarehouses] : []),
   allowedCashIds: Array.isArray(extra.allowedCashIds) ? [...extra.allowedCashIds] : (Array.isArray(lic.allowedCashIds) ? [...lic.allowedCashIds] : []),
   allowedBankIds: Array.isArray(extra.allowedBankIds) ? [...extra.allowedBankIds] : (Array.isArray(lic.allowedBankIds) ? [...lic.allowedBankIds] : []),
   sessionVersion: Number(extra.sessionVersion ?? lic.sessionVersion ?? 1),
   plan: lic.plan || 'none',
   status: lic.status || 'active',
   deviceId: lic.deviceId || getDeviceId(),
   activatedAtMs: Math.floor(activatedAtMs || 0),
   expiresMs,
   expiresAtMs: expiresMs,
   lastKey: lic.lastKey || lic.licenseCode || '',
   licenseCode: lic.licenseCode || lic.lastKey || '',
   licenseRev: Number(lic.licenseRev || 1),
   syncedAtMs: Math.floor(syncedServerMs || lic.syncedAtMs || estimatedServerNowMs()),
   clockOffsetMs: Math.floor(syncedServerMs ? serverClockOffsetMs : (typeof lic.clockOffsetMs === 'number' ? lic.clockOffsetMs : cachedClockOffsetMs)),
   expiredLocked: !!extra.expiredLocked,
   reason: extra.reason || ''
  };
  payload.sig256 = makeLicenseCacheSig(payload);
  return payload;
 }

 function validateOfflineRecord(parsed){
  if(!parsed || typeof parsed !== 'object') return { state: 'missing', data: null };
  if(!parsed.sig256 || parsed.sig256 !== makeLicenseCacheSig(parsed)){
   return { state: 'tampered', data: null };
  }
  if(parsed.deviceId && parsed.deviceId !== getDeviceId()){
   return { state: 'device_mismatch', data: parsed };
  }
  return { state: 'ok', data: parsed };
 }

 function saveSignedLicenseCache(lic, extra={}){
  if(!lic) return null;
  const payload = normalizeOfflineRecord(lic, extra);
  inMemoryVaultRecord = payload;
  const encoded = encodePayload(payload);
  if(!extra.expiredLocked && payload.plan && payload.plan !== 'none' && payload.plan !== 'trial' && payload.status === 'active'){
   try{ localStorage.removeItem(LIC_EXPLICIT_LOGOUT_KEY); }catch{}
  }
  try{ localStorage.setItem(LIC_SIGNED_LS_KEY, encoded); }catch{}
  if(payload.deviceId){
   try{ localStorage.setItem(DEVICE_KEY, payload.deviceId); }catch{}
   vaultIdbPut(LIC_IDB_DEV_KEY, payload.deviceId);
  }
  if(payload.licenseCode){
   try{ localStorage.setItem('bahaa_soft_activation_code_v1', payload.licenseCode); }catch{}
  }
  vaultIdbPut(LIC_IDB_CERT_KEY, encoded);
  const tgRaw = localStorage.getItem(TIME_GUARD_KEY);
  if(tgRaw) vaultIdbPut(LIC_IDB_TIME_KEY, tgRaw);
  return payload;
 }

 function isStaleClockLockRecord(rec){
  if(!rec || !rec.expiredLocked) return false;
  const r = String(rec.reason || '');
  return r.includes('تاريخ ووقت') || r.includes('تلاعب');
 }

 function sanitizeVaultRecord(rec){
  if(!rec) return rec;
  if(isStaleClockLockRecord(rec)){
   return normalizeOfflineRecord(rec, { expiredLocked: false, reason: '' });
  }
  return rec;
 }

 function readSignedLicenseCache(){
  if(inMemoryVaultRecord){
   const memCheck = validateOfflineRecord(inMemoryVaultRecord);
   if(memCheck.state === 'ok'){
    memCheck.data = sanitizeVaultRecord(memCheck.data);
    inMemoryVaultRecord = memCheck.data;
    return memCheck;
   }
  }
  const raw = localStorage.getItem(LIC_SIGNED_LS_KEY);
  if(!raw) return { state: 'missing', data: null };
  const parsed = decodePayload(raw);
  const res = validateOfflineRecord(parsed);
  if(res.state === 'ok'){
   const wasStale = isStaleClockLockRecord(res.data);
   res.data = sanitizeVaultRecord(res.data);
   inMemoryVaultRecord = res.data;
   if(wasStale){
    const enc = encodePayload(res.data);
    try{ localStorage.setItem(LIC_SIGNED_LS_KEY, enc); }catch{}
    if(typeof vaultIdbPut === 'function') vaultIdbPut(LIC_IDB_CERT_KEY, enc);
   }
  }
  return res;
 }

 async function reconcileVaultTimeAndDeviceFromIdb(){
  try{
   const idbDev = await vaultIdbGet(LIC_IDB_DEV_KEY);
   const lsDev = localStorage.getItem(DEVICE_KEY);
   if(idbDev && !lsDev){
    try{ localStorage.setItem(DEVICE_KEY, idbDev); }catch{}
   }else if(lsDev && !idbDev){
    await vaultIdbPut(LIC_IDB_DEV_KEY, lsDev);
   }
   const idbTg = await vaultIdbGet(LIC_IDB_TIME_KEY);
   if(!syncedServerMs && idbTg){
    const parsed = decodePayload(idbTg);
    if(parsed && typeof parsed === 'object' && parsed.dev === getDeviceId() && parsed.s === makeTimeGuardSig(parsed)){
     persistedServerMs = Math.max(persistedServerMs, Number(parsed.srv || 0) || 0);
     persistedLocalWatermarkMs = Math.max(persistedLocalWatermarkMs, Number(parsed.wm || 0) || 0);
     if(typeof parsed.off === 'number') cachedClockOffsetMs = parsed.off;
    }
   }
  }catch{}
 }

 async function readReconciledSignedLicenseVault(){
  await reconcileVaultTimeAndDeviceFromIdb();
  const lsRes = readSignedLicenseCache();
  const idbRaw = await vaultIdbGet(LIC_IDB_CERT_KEY);
  const idbParsed = typeof idbRaw === 'string' ? decodePayload(idbRaw) : idbRaw;
  const idbRes = idbRaw ? validateOfflineRecord(idbParsed) : { state: 'missing', data: null };

  if(lsRes.state === 'ok' && lsRes.data) lsRes.data = sanitizeVaultRecord(lsRes.data);
  if(idbRes.state === 'ok' && idbRes.data) idbRes.data = sanitizeVaultRecord(idbRes.data);

  if(lsRes.state === 'ok' && idbRes.state === 'ok'){
   const lsSync = Number(lsRes.data.syncedAtMs || 0);
   const idbSync = Number(idbRes.data.syncedAtMs || 0);
   const lsRev = Number(lsRes.data.licenseRev || 1);
   const idbRev = Number(idbRes.data.licenseRev || 1);
   let newest;
   if(idbRev !== lsRev){
    newest = idbRev > lsRev ? idbRes.data : lsRes.data;
   }else if(idbSync !== lsSync){
    newest = idbSync > lsSync ? idbRes.data : lsRes.data;
   }else if(idbRes.data.expiredLocked && !lsRes.data.expiredLocked){
    newest = idbRes.data;
   }else{
    newest = lsRes.data;
   }
   inMemoryVaultRecord = newest;
   const enc = encodePayload(newest);
   try{ localStorage.setItem(LIC_SIGNED_LS_KEY, enc); }catch{}
   await vaultIdbPut(LIC_IDB_CERT_KEY, enc);
   return { state: 'ok', data: newest };
  }
  if(idbRes.state === 'ok'){
   inMemoryVaultRecord = idbRes.data;
   const enc = encodePayload(idbRes.data);
   try{ localStorage.setItem(LIC_SIGNED_LS_KEY, enc); }catch{}
   await vaultIdbPut(LIC_IDB_CERT_KEY, enc);
   return idbRes;
  }
  if(lsRes.state === 'ok'){
   await vaultIdbPut(LIC_IDB_CERT_KEY, encodePayload(lsRes.data));
   return lsRes;
  }
  if(lsRes.state === 'tampered' || idbRes.state === 'tampered'){
   return { state: 'tampered', data: null };
  }
  if(lsRes.state === 'device_mismatch' || idbRes.state === 'device_mismatch'){
   return { state: 'device_mismatch', data: lsRes.data || idbRes.data };
  }
  return { state: 'missing', data: null };
 }

 function clearSignedLicenseCache(){
  inMemoryVaultRecord = null;
  try{ localStorage.removeItem(LIC_SIGNED_LS_KEY); }catch{}
  try{ localStorage.removeItem(LIC_CACHE_KEY); }catch{}
  vaultIdbDelete(LIC_IDB_CERT_KEY);
 }

 // ============ حالة التطبيق والتحميل الديناميكي لـ Firebase ============
 let auth = null;
 let fs = null;
 let firebaseLoadPromise = null;
 let authListenerAttached = false;
 let authInitialResolved = false;
 let authWaitResolvers = [];

 let cachedSiteSettings = (function(){ try{ const r = localStorage.getItem(SITE_SETTINGS_LS_KEY); return r ? JSON.parse(r) : null; }catch{ return null; } })();
 let siteSettingsUnsub = null;
 let currentLicense = null;
 let currentAuthUser = null;
 let expireTimer = null;
 let expireCheckInterval = null;
 let watermarkInterval = null;
 let statusModalInterval = null;
 let contactStatusInterval = null;
 let licenseUnsub = null;
 let verifyingPromise = null;

 let isLicenseLocked = true; // قفل افتراضي فوري (Fail-Closed)
 let activeLockRenderer = null;
 let isRenderingOverlay = false;
 let domGuardObserver = null;

 function withTimeout(promise, ms, timeoutMsg='انتهت مهلة الاتصال بالإنترنت'){
  let timer = null;
  return Promise.race([
   promise,
   new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(timeoutMsg)), ms);
   })
  ]).finally(() => { if(timer) clearTimeout(timer); });
 }

 function loadExternalScript(url, timeoutMs=9000){
  return new Promise((resolve, reject) => {
   const existing = Array.from(document.scripts).find(s => s.src === url);
   if(existing && existing.dataset.loaded === '1'){ resolve(); return; }
   const s = document.createElement('script');
   let done = false;
   const finish = (ok, err) => {
    if(done) return;
    done = true;
    clearTimeout(t);
    if(ok){ s.dataset.loaded = '1'; resolve(); }
    else { try{ s.remove(); }catch{} reject(err || new Error('فشل تحميل ملف الاتصال')); }
   };
   const t = setTimeout(() => finish(false, new Error('تعذر الاتصال بالخادم (انتهت المهلة)')), timeoutMs);
   s.src = url;
   s.async = false;
   s.onload = () => finish(true);
   s.onerror = () => finish(false, new Error('لا يوجد اتصال بالإنترنت'));
   document.head.appendChild(s);
  });
 }

 async function ensureFirebaseReady(){
  if(auth && fs) return { auth, fs };
  if(typeof firebase !== 'undefined' && firebase.auth && firebase.firestore){
   if(!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
   auth = firebase.auth();
   fs = firebase.firestore();
   attachAuthStateListener();
   return { auth, fs };
  }
  if(!firebaseLoadPromise){
   firebaseLoadPromise = (async () => {
    if(navigator.onLine === false) throw new Error('لا يوجد اتصال بالإنترنت');
    for(const url of FIREBASE_SDK_URLS){
     await loadExternalScript(url, 9000);
    }
    if(typeof firebase === 'undefined' || !firebase.auth || !firebase.firestore){
     throw new Error('تعذر تهيئة خدمة التراخيص');
    }
    if(!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
    auth = firebase.auth();
    fs = firebase.firestore();
    attachAuthStateListener();
    return { auth, fs };
   })().catch((err) => {
    firebaseLoadPromise = null;
    throw err;
   });
  }
  return firebaseLoadPromise;
 }

 function waitForAuthUser(timeoutMs=6000){
  if(currentAuthUser) return Promise.resolve(currentAuthUser);
  if(auth && auth.currentUser){
   currentAuthUser = auth.currentUser;
   return Promise.resolve(currentAuthUser);
  }
  if(authInitialResolved) return Promise.resolve(currentAuthUser);
  return new Promise((resolve) => {
   const t = setTimeout(() => resolve(auth?.currentUser || currentAuthUser || null), timeoutMs);
   authWaitResolvers.push((u) => { clearTimeout(t); resolve(u); });
  });
 }

 function isNetworkError(err){
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  if(navigator.onLine === false) return true;
  return (
   code.includes('unavailable') ||
   code.includes('network') ||
   code.includes('deadline-exceeded') ||
   msg.includes('offline') ||
   msg.includes('network') ||
   msg.includes('failed to fetch') ||
   msg.includes('load failed') ||
   msg.includes('client is offline') ||
   msg.includes('الاتصال') ||
   msg.includes('الإنترنت') ||
   msg.includes('المهلة') ||
   msg.includes('failed to get document')
  );
 }

 // ============ إعدادات الموقع الإلكتروني + نظام التحديثات الذكي المركزي ============
 const DEFAULT_UPDATE_BANNER = "data:image/jpeg;base64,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";
 const DISMISSED_UPDATE_KEY = 'bahaa_soft_dismissed_update_v1';
 const FALLBACK_UPDATE_DOC_ID = 'BAHAA_SYSTEM_UPDATE_CFG';
 let primarySystemUpdate = null;
 let fallbackSystemUpdate = null;
 let fallbackUpdateUnsub = null;
 let latestPublishedSystemUpdate = null;
 let lastAutoNotifiedUpdateId = '';

 function isValidRemoteApkUrl(raw){
  const val = String(raw || '').trim();
  if(!val || /\s/.test(val)) return false;
  try{
   const u = new URL(val);
   return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname && u.hostname.includes('.');
  }catch{ return false; }
 }

 function cleanUpdateVer(v){
  return String(v || '').trim().replace(/^v/i, '');
 }

 function getDismissedUpdateState(){
  try{
   return JSON.parse(localStorage.getItem(DISMISSED_UPDATE_KEY) || 'null');
  }catch{ return null; }
 }

 function setDismissedUpdateState(upd){
  if(!upd || !upd.updateId) return;
  try{
   localStorage.setItem(DISMISSED_UPDATE_KEY, JSON.stringify({
    updateId: upd.updateId,
    version: cleanUpdateVer(upd.version),
    dismissedAt: Date.now()
   }));
  }catch{}
 }

 function closeSystemUpdateBanner(){
  const el = document.getElementById('bahaaSystemUpdateOverlay');
  if(el) el.remove();
 }

 function trackSystemUpdateDownloadClick(upd){
  if(!upd || !upd.updateId || !fs) return;
  const uid = currentAuthUser?.uid || currentLicense?.uid || readSignedLicenseCache().data?.uid || '';
  if(!uid) return;
  const ver = cleanUpdateVer(upd.version);
  const devId = getDeviceId();
  const email = currentAuthUser?.email || currentLicense?.email || readSignedLicenseCache().data?.email || '';
  try{
   fs.collection('licenses').doc(uid).set({
    lastUpdateClickId: upd.updateId,
    lastUpdateClickVersion: ver,
    lastUpdateClickAt: firebase.firestore.FieldValue.serverTimestamp(),
    updateClickMap: {
     [upd.updateId]: { version: ver, clickedAtMs: Date.now() }
    }
   }, { merge: true }).catch(() => {});
  }catch(e){}
  try{
   fs.collection('license_pings').doc(uid).set({
    lastUpdateClickId: upd.updateId,
    lastUpdateClickVersion: ver,
    lastUpdateClickAt: firebase.firestore.FieldValue.serverTimestamp(),
    email,
    deviceId: devId
   }, { merge: true }).catch(() => {});
  }catch(e){}
 }

 function renderSystemUpdateBannerModal(upd){
  if(!upd || !isValidRemoteApkUrl(upd.apkUrl)) return false;
  closeSystemUpdateBanner();
  const escTxt = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const appIconSrc = document.querySelector('.v28-tb-logo')?.getAttribute('src') || OFFICIAL_BRAND_LOGO;
  const bannerSrc = (upd.bannerMode === 'custom' && upd.bannerImage) ? upd.bannerImage : DEFAULT_UPDATE_BANNER;
  const ver = cleanUpdateVer(upd.version || '');
  const installedVer = typeof window.getBahaaInstalledVersion === 'function' ? window.getBahaaInstalledVersion() : (typeof window.getBahaaAppVersion === 'function' ? window.getBahaaAppVersion() : '1.9.9');
  const desc = String(upd.message || 'للحصول على أحدث المميزات والتحسينات في نظام بهاء سوفت، يُنصح بتحميل التحديث الجديد الآن.').trim();
  const feats = Array.isArray(upd.features)
   ? upd.features.map(x => String(x || '').trim()).filter(Boolean)
   : String(upd.featuresText || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);

  const wrap = document.createElement('div');
  wrap.id = 'bahaaSystemUpdateOverlay';
  wrap.className = 'sys-upd-overlay';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-label', 'يتوفر تحديث جديد لنظام بهاء سوفت');
  wrap.innerHTML = `
   <div class="sys-upd-card">
    <div class="sys-upd-hero">
     <img src="${bannerSrc}" alt="تحديث بهاء سوفت">
     <button type="button" class="sys-upd-x" id="sysUpdCloseX" title="إغلاق">✕</button>
    </div>
    <div class="sys-upd-body">
     <div class="sys-upd-head">
      <div class="sys-upd-app-ico"><img src="${appIconSrc}" alt="بهاء سوفت"></div>
      <div class="sys-upd-titles">
       <div class="sys-upd-app-row">
        <strong>بهاء سوفت</strong>
        ${ver ? `<span class="sys-upd-ver-pill">الإصدار v${escTxt(ver)}</span>` : ''}
       </div>
       <div class="sys-upd-headline">🔔 يتوفر تحديث جديد ${ver ? `(الحالي v${escTxt(installedVer)} ← الجديد v${escTxt(ver)})` : ''}</div>
      </div>
     </div>
     <div class="sys-upd-desc">${escTxt(desc)}</div>
     ${feats.length ? `<ul class="sys-upd-feats">${feats.map(f => '<li>' + escTxt(f) + '</li>').join('')}</ul>` : ''}
     <div class="sys-upd-actions">
      <button type="button" class="sys-upd-btn-green" id="sysUpdDownloadBtn">⬇ حمل الآن</button>
      <button type="button" class="sys-upd-btn-blue" id="sysUpdLaterBtn">ليس الآن</button>
     </div>
    </div>
   </div>`;
  document.body.appendChild(wrap);

  const dismissNow = () => {
   setDismissedUpdateState(upd);
   closeSystemUpdateBanner();
  };

  document.getElementById('sysUpdLaterBtn').onclick = dismissNow;
  document.getElementById('sysUpdCloseX').onclick = dismissNow;
  document.getElementById('sysUpdDownloadBtn').onclick = () => {
   trackSystemUpdateDownloadClick(upd);
   const url = String(upd.apkUrl || '').trim();
   if(isValidRemoteApkUrl(url)){
    openExternalSafeUrl(url);
   }
   setDismissedUpdateState(upd);
   closeSystemUpdateBanner();
  };
  return true;
 }

 function evaluateSystemUpdateBanner(forceOpen=false, fromRealtime=false){
  const upd = latestPublishedSystemUpdate;
  if(!upd || upd.status !== 'published' || !isValidRemoteApkUrl(upd.apkUrl)){
   closeSystemUpdateBanner();
   return false;
  }
  if(isLicenseLocked) return false;

  const installedVer = typeof window.getBahaaInstalledVersion === 'function' ? window.getBahaaInstalledVersion() : '1.9.9';
  const targetVer = cleanUpdateVer(upd.version);

  if(!forceOpen){
   // إذا كان المستخدم يملك نفس الإصدار أو أحدث منه بالفعل فلا نعرض النافذة
   if(targetVer && typeof window.compareAppVersions === 'function' && window.compareAppVersions(installedVer, targetVer) >= 0){
    closeSystemUpdateBanner();
    return false;
   }
   // عدم إعادة إظهار نفس التحديث بعد إغلاقه بزر "ليس الآن"
   const dismissed = getDismissedUpdateState();
   if(dismissed && dismissed.updateId && dismissed.updateId === upd.updateId){
    return false;
   }
  }

  const opened = renderSystemUpdateBannerModal(upd);
  if(opened && fromRealtime && lastAutoNotifiedUpdateId !== upd.updateId){
   lastAutoNotifiedUpdateId = upd.updateId;
   if(typeof window.toast === 'function') window.toast('🔔 يتوفر تحديث جديد لنظام بهاء سوفت' + (targetVer ? ' (v' + targetVer + ')' : ''));
  }
  return opened;
 }

 window.openBahaaSystemUpdateBanner = function(force=true){
  return evaluateSystemUpdateBanner(!!force, false);
 };

 function pickNewestSystemUpdate(a, b){
  if(!a) return b || null;
  if(!b) return a || null;
  const ta = Date.parse(a.updatedAtIso || a.publishedAtIso || '') || 0;
  const tb = Date.parse(b.updatedAtIso || b.publishedAtIso || '') || 0;
  return tb > ta ? b : a;
 }

 function syncMergedSystemUpdate(fromRealtime=false){
  latestPublishedSystemUpdate = pickNewestSystemUpdate(primarySystemUpdate, fallbackSystemUpdate);
  if(!latestPublishedSystemUpdate || latestPublishedSystemUpdate.status !== 'published'){
   closeSystemUpdateBanner();
  }else{
   evaluateSystemUpdateBanner(false, fromRealtime);
  }
 }

 function applySiteSettingsData(s, fromRealtime=false){
  if(!s) return;
  primarySystemUpdate = s.systemUpdate || null;
  syncMergedSystemUpdate(fromRealtime);
 }

 function stopFallbackUpdateListener(){
  if(fallbackUpdateUnsub){ try{ fallbackUpdateUnsub(); }catch{} fallbackUpdateUnsub = null; }
 }

 function watchFallbackUpdateRealtime(user){
  if(fallbackUpdateUnsub || !fs || !user) return;
  try{
   fallbackUpdateUnsub = fs.collection('license_keys').doc(FALLBACK_UPDATE_DOC_ID).onSnapshot((snap) => {
    if(!snap.exists) return;
    fallbackSystemUpdate = snap.data()?.systemUpdate || null;
    syncMergedSystemUpdate(true);
   }, () => {});
  }catch(e){}
 }

 async function fetchFallbackSystemUpdate(user){
  if(!fs || !user) return null;
  try{
   const snap = await withTimeout(fs.collection('license_keys').doc(FALLBACK_UPDATE_DOC_ID).get(), 7000);
   if(snap.exists){
    fallbackSystemUpdate = snap.data()?.systemUpdate || null;
    syncMergedSystemUpdate(false);
   }
  }catch(e){}
  watchFallbackUpdateRealtime(user);
  return fallbackSystemUpdate;
 }

 function persistSiteSettingsCache(data){
  if(!data || typeof data !== 'object') return;
  try{
   const slim = {
    websiteUrl: String(data.websiteUrl || '').trim(),
    downloadUrl: String(data.downloadUrl || '').trim(),
    appVersion: String(data.appVersion || '').trim(),
    supportWa: String(data.supportWa || '').trim(),
    announcement: String(data.announcement || '').trim()
   };
   localStorage.setItem(SITE_SETTINGS_LS_KEY, JSON.stringify(slim));
  }catch(e){}
 }

 function resolveLocalWebsiteUrl(){
  try{
   if(location.protocol === 'http:' || location.protocol === 'https:' || location.protocol === 'file:'){
    return new URL(DEFAULT_WEBSITE_URL, location.href).href;
   }
  }catch(e){}
  return encodeURI(DEFAULT_WEBSITE_URL);
 }

 function openWebsiteFrameViewer(targetUrl, settings){
  const prev = document.getElementById('bahaaPortalOverlay');
  if(prev) prev.remove();
  const wrap = document.createElement('div');
  wrap.id = 'bahaaPortalOverlay';
  wrap.className = 'lic-overlay';
  wrap.style.cssText = 'z-index:100005;padding:0;align-items:stretch;justify-content:stretch;background:#00143d;';
  const safeUrl = String(targetUrl || '').replace(/"/g, '&quot;');
  wrap.innerHTML = `
   <div style="display:flex;flex-direction:column;width:100%;height:100%;background:#00143d;">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;background:linear-gradient(90deg,#002865,#015bc4);border-bottom:2px solid #08cbfd;color:#fff;flex-shrink:0;flex-wrap:wrap;">
     <div style="display:flex;align-items:center;gap:8px;font-weight:900;font-size:14px;">
      <span>🌐</span><span>الموقع الرسمي — بهاء سوفت</span>
     </div>
     <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
      <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" class="btn small primary" style="text-decoration:none;padding:6px 11px;">↗ فتح بمتصفح مستقل</a>
      <button type="button" id="bahaaViewerFallbackBtn" class="btn small" style="padding:6px 11px;">📖 الملخص السريع</button>
      <button type="button" id="bahaaViewerCloseBtn" class="btn small danger" style="padding:6px 12px;">✕ رجوع للنظام</button>
     </div>
    </div>
    <iframe id="bahaaWebsiteIframe" src="${safeUrl}" title="الموقع الرسمي لبهاء سوفت" style="flex:1;width:100%;height:100%;border:0;background:#00143d;"></iframe>
   </div>`;
  document.body.appendChild(wrap);
  const closeBtn = document.getElementById('bahaaViewerCloseBtn');
  if(closeBtn) closeBtn.onclick = () => wrap.remove();
  const fbBtn = document.getElementById('bahaaViewerFallbackBtn');
  if(fbBtn) fbBtn.onclick = () => openEmbeddedWebsitePortal(settings);
 }

 function watchSiteSettingsRealtime(){
  if(siteSettingsUnsub || !fs) return;
  try{
   siteSettingsUnsub = fs.collection('site_settings').doc('public').onSnapshot((snap) => {
    if(!snap.exists) return;
    cachedSiteSettings = snap.data();
    persistSiteSettingsCache(cachedSiteSettings);
    applySiteSettingsData(cachedSiteSettings, true);
   }, () => {});
  }catch(e){}
 }
 async function fetchSiteSettings(){
  if(!fs) return cachedSiteSettings;
  try{
   const snap = await withTimeout(fs.collection('site_settings').doc('public').get(), 7000);
   if(snap.exists){
    cachedSiteSettings = snap.data();
    persistSiteSettingsCache(cachedSiteSettings);
    applySiteSettingsData(cachedSiteSettings, false);
   }
  }catch(e){}
  watchSiteSettingsRealtime();
  return cachedSiteSettings;
 }

 window.openBahaaOfficialWebsite = function(){
  // تحديث الإعدادات في الخلفية دون تأخير أو تعطيل نافذة المتصفح (منع Popup Blocker)
  if(navigator.onLine !== false){ fetchSiteSettings().catch(() => {}); }
  const settings = cachedSiteSettings || null;
  const remoteUrl = String(settings?.websiteUrl || '').trim();

  // 1) إذا تم ربط رابط إلكتروني مباشر (https://...) من لوحة الإدارة نفتحُه فوراً
  if(remoteUrl && /^https?:\/\//i.test(remoteUrl)){
   if(openExternalSafeUrl(remoteUrl)) return;
  }

  openEmbeddedWebsitePortal(settings);
 };

 async function openEmbeddedWebsitePortal(settings){
  let updatesHtml = '';
  if(fs){
   try{
    const snap = await withTimeout(fs.collection('site_updates').orderBy('createdAt','desc').limit(5).get(), 7000);
    if(!snap.empty){
     updatesHtml = snap.docs.map(d => {
      const u = d.data();
      const pts = (Array.isArray(u.points) ? u.points : String(u.details||'').split(/\r?\n/).filter(Boolean));
      return `<div class="lic-portal-card"><h4>🚀 ${u.version||''} — ${u.title||''}</h4>${pts.length?`<ul style="margin:4px 0;padding-right:18px">${pts.map(p=>`<li>${p}</li>`).join('')}</ul>`:''}</div>`;
     }).join('');
    }
   }catch(e){}
  }
  if(!updatesHtml){
   updatesHtml = `<div class="lic-portal-card"><h4>🚀 الإصدار التجاري المحدّث (v${typeof window.getBahaaAppVersion==="function"?window.getBahaaAppVersion():"1.28.0"})</h4><p>تحديثات مستمرة لنظام بهاء سوفت برو مع نظام التراخيص السحابي، تعدد المخازن، صور الأصناف، ومشاركة الفواتير عبر واتساب.</p></div>`;
  }
  const dlUrl = settings?.downloadUrl || 'https://www.mediafire.com/folder/358xfo65eotps/%D8%AA%D8%AD%D8%AF%D9%8A%D8%AB%D8%A7%D8%AA+%D8%A8%D9%87%D8%A7%D8%A1+%D8%B3%D9%88%D9%81%D8%AA+%D8%A7%D9%84%D9%85%D8%AD%D8%A7%D8%B3%D8%A8%D9%8A';
  const prev = document.getElementById('bahaaPortalOverlay');
  if(prev) prev.remove();
  const wrap = document.createElement('div');
  wrap.id = 'bahaaPortalOverlay';
  wrap.className = 'lic-overlay';
  wrap.style.zIndex = '100005';
  wrap.innerHTML = `
   <div class="lic-card" style="width:min(540px,100%)">
    <div class="lic-brand-head">
     <div class="lic-logo-box"><img src="${OFFICIAL_BRAND_LOGO}" alt="شعار بهاء سوفت"></div>
     <h2>الموقع الرسمي — بهاء سوفت برو</h2>
     <p>التحديثات المستمرة · شرح الاستخدام · طريقة التفعيل</p>
    </div>
    <div class="lic-portal-box">
     ${updatesHtml}
     <div class="lic-portal-card">
      <h4>📖 شرح الاستخدام السريع</h4>
      <p>1) أضف بيانات منشأتك والعملة من الإعدادات.<br>2) أضف مخازنك وأصنافك مع الباركود والصور.<br>3) ابدأ البيع السريع والفواتير وشاركها عبر واتساب.<br>4) احفظ نسخة احتياطية دورية لبياناتك بضغطة زر.</p>
     </div>
     <div class="lic-portal-card">
      <h4>🔑 طريقة تفعيل النظام</h4>
      <p>أنشئ حساباً جديداً، ثم تواصل معنا عبر واتساب (+967775412283) لاختيار الباقة (مؤقت / سنوي / مدى الحياة) واستلام كود التفعيل وإدخاله مباشرة في التطبيق.</p>
     </div>
    </div>
    <div class="lic-actions">
     <a class="btn primary wide" target="_blank" href="${resolveLocalWebsiteUrl()}" style="text-align:center;text-decoration:none;padding:10px">🌐 فتح ملف الموقع الرسمي الكامل</a>
     <a class="btn wide" target="_blank" href="${dlUrl}" style="text-align:center;text-decoration:none;padding:10px">⬇ فتح صفحة التحديثات والتحميل</a>
     <a class="btn wa-btn" target="_blank" href="https://wa.me/967775412283" style="text-align:center;text-decoration:none;padding:10px">💬 واتساب الدعم</a>
     <button type="button" class="btn danger" onclick="document.getElementById('bahaaPortalOverlay')?.remove()">إغلاق</button>
    </div>
   </div>`;
  document.body.appendChild(wrap);
 }

 // ============ دوال مساعدة للنصوص والتواريخ ============
 function cleanEmail(val){
  return String(val || '')
   .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
   .replace(/[٠-٩]/g, d => '0123456789'['٠١٢٣٤٥٦٧٨٩'.indexOf(d)])
   .replace(/[۰-۹]/g, d => '0123456789'['۰۱۲۳۴۵۶۷۸۹'.indexOf(d)])
   .replace(/\s+/g, '')
   .trim()
   .toLowerCase();
 }

 function translateAuthError(err){
  const code = err?.code || '';
  if(code === 'auth/invalid-email') return 'صيغة البريد الإلكتروني غير صحيحة، تأكد من كتابته بالإنجليزية بدون مسافات.';
  if(code === 'auth/email-already-in-use') return 'هذا البريد مسجّل مسبقاً، اضغط على "تسجيل الدخول" بدلاً من إنشاء حساب جديد.';
  if(code === 'auth/user-not-found' || code === 'auth/wrong-password' || code === 'auth/invalid-credential') return 'البريد الإلكتروني أو كلمة المرور غير صحيحة. إذا كنت عميلاً جديداً اضغط على "إنشاء حساب جديد".';
  if(code === 'auth/weak-password') return 'كلمة المرور ضعيفة، يجب أن تتكون من 6 أحرف أو أرقام على الأقل.';
  if(code === 'auth/too-many-requests') return 'تمت محاولات كثيرة متتالية، انتظر قليلاً ثم أعد المحاولة.';
  if(code === 'auth/network-request-failed' || code === 'unavailable') return 'تعذر الاتصال بالإنترنت، يرجى تشغيل الإنترنت والمحاولة مرة أخرى.';
  if(code === 'permission-denied') return 'تم رفض الصلاحية من خادم Firebase. تأكد من نشر قواعد Firestore.';
  return err?.message || 'حدث خطأ غير متوقع، حاول مرة أخرى.';
 }

 function formatDateTimeAr(ms){
  if(!ms) return '—';
  const d = new Date(ms);
  if(isNaN(d.getTime())) return '—';
  return d.toLocaleString('ar-YE', {
   year: 'numeric', month: '2-digit', day: '2-digit',
   hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true
  });
 }

 function formatRemainingAr(msLeft){
  if(msLeft <= 0) return 'منتهي';
  const totalSecs = Math.ceil(msLeft / 1000);
  const days = Math.floor(totalSecs / 86400);
  const hours = Math.floor((totalSecs % 86400) / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  const parts = [];
  if(days > 0) parts.push(days + ' يوم');
  if(hours > 0) parts.push(hours + ' ساعة');
  if(mins > 0) parts.push(mins + ' دقيقة');
  if(days === 0) parts.push(secs + ' ثانية');
  return parts.join(' و ');
 }

 function planTitleAr(plan){
  if(plan === 'lifetime') return 'ترخيص مدى الحياة';
  if(plan === 'annual') return 'اشتراك سنوي';
  if(plan === 'temp') return 'اشتراك مؤقت';
  return 'غير مفعّل';
 }

 window.getBahaaLinkedDeviceInfo = () => ({
  deviceId: getDeviceId(),
  email: currentAuthUser?.email || currentLicense?.email || readSignedLicenseCache().data?.email || ''
 });

 // ============ المؤقتات وحماية القفل ============
 function clearTimers(){
  if(expireTimer){ clearTimeout(expireTimer); expireTimer = null; }
  if(expireCheckInterval){ clearInterval(expireCheckInterval); expireCheckInterval = null; }
  if(statusModalInterval){ clearInterval(statusModalInterval); statusModalInterval = null; }
  if(contactStatusInterval){ clearInterval(contactStatusInterval); contactStatusInterval = null; }
 }

 function stopLicenseListener(){
  if(licenseUnsub){ try{ licenseUnsub(); }catch{} licenseUnsub = null; }
 }

 function setAppLocked(locked){ try{window.dispatchEvent(new CustomEvent("bahaa-license-state",{detail:{locked:!!locked,trial:!!isTrialSessionActive}}))}catch{}
  isLicenseLocked = !!locked;
  if(isLicenseLocked){
   document.body.classList.add('lic-locked');
   if(typeof window.closeModal === 'function'){ try{ window.closeModal(); }catch{} }
  }else{
   activeLockRenderer = null;
   document.body.classList.remove('lic-locked');
  }
 }

 function removeLicenseOverlay(){
  isRenderingOverlay = true;
  try{
   const el = document.getElementById('bahaaLicenseOverlay');
   if(el) el.remove();
  }finally{
   isRenderingOverlay = false;
  }
 }

 function unlockApp(){
  setAppLocked(false);
  removeLicenseOverlay();
  setTimeout(() => evaluateSystemUpdateBanner(false, false), 150);
 }

 function startDomGuard(){
  if(domGuardObserver || typeof MutationObserver === 'undefined') return;
  domGuardObserver = new MutationObserver(() => {
   if(!isLicenseLocked || isRenderingOverlay) return;
   if(!document.body.classList.contains('lic-locked')){
    document.body.classList.add('lic-locked');
   }
   const ov = document.getElementById('bahaaLicenseOverlay');
   if(!ov || ov.style.display === 'none' || ov.style.visibility === 'hidden' || ov.hidden){
    if(typeof activeLockRenderer === 'function') activeLockRenderer();
   }
  });
  domGuardObserver.observe(document.body, { childList: true, attributes: true, attributeFilter: ['class'] });
 }

 function startWatermarkTicker(){
  if(watermarkInterval) return;
  const tick = () => {
   const now = estimatedServerNowMs();
   if(now > persistedLocalWatermarkMs){
    saveTimeGuard(false, now);
   }
   if(isTrialSessionActive){
    checkTrialStatusNow();
   }else if(!isLicenseLocked && currentLicense && currentLicense.plan !== 'lifetime' && currentLicense.expiresMs){
    if(now >= currentLicense.expiresMs){
     lockOnExpiry();
    }
   }
  };
  watermarkInterval = setInterval(tick, 5000);
  window.addEventListener('pagehide', tick);
  window.addEventListener('beforeunload', tick);
 }

 // ============ تقييم حالة الترخيص (أونلاين وأوفلاين) ============
 function evaluateLicenseData(data, nowMs){
  const deviceId = getDeviceId();
  if(!data) return { ok: false, reason: 'الحساب غير مفعّل. يرجى إدخال كود التفعيل لتشغيل النظام.', license: null };

  if(data.status === 'suspended'){
   return { ok: false, reason: 'تم إيقاف هذا الترخيص من قبل الإدارة.', license: data };
  }

  if(data.deviceId && data.deviceId !== deviceId){
   return {
    ok: false,
    reason: 'هذا الترخيص مرتبط بجهاز آخر. يُسمح بجهاز واحد فقط لكل ترخيص.',
    license: data
   };
  }

  if(data.plan === 'trial' || data.plan === 'none' || !data.plan){
   return {
    ok: false,
    reason: 'يرجى إدخال كود التفعيل لتشغيل النسخة التجارية من نظام بهاء سوفت.',
    license: { ...data, expiresMs: 0, nowMs }
   };
  }

  if(data.plan === 'lifetime'){
   return { ok: true, license: { ...data, expiresMs: null, nowMs } };
  }

  const expiresMs = data.expiresAt?.toMillis
   ? data.expiresAt.toMillis()
   : (typeof data.expiresAtMs === 'number'
      ? data.expiresAtMs
      : (typeof data.expiresMs === 'number' ? data.expiresMs : 0));
  const licObj = { ...data, expiresMs, nowMs };
  const isStaleClockLock = isStaleClockLockRecord(data);

  if((data.expiredLocked && !isStaleClockLock) || !expiresMs || nowMs >= expiresMs){
   const msg = data.plan === 'temp'
    ? 'انتهى الوقت المحدد للكود المؤقت. تم قفل الحساب، يرجى تجديد الاشتراك للمتابعة.'
    : 'انتهت صلاحية الاشتراك. يرجى تجديد الترخيص للمتابعة.';
   return { ok: false, reason: msg, license: licObj };
  }

  return { ok: true, license: licObj };
 }

 function lockOnClockTamper(){
  // لا يتم قفل المستخدم بسبب فرق الساعة؛ يتحقق النظام فقط من انتهاء مهلة الكود الفعلية
  if(currentLicense && currentLicense.plan !== 'lifetime' && currentLicense.expiresMs && estimatedServerNowMs() >= currentLicense.expiresMs){
   lockOnExpiry();
  }
 }

 function lockOnExpiry(){
  clearTimers();
  const msg = currentLicense?.plan === 'temp'
   ? 'انتهى الوقت المحدد للكود المؤقت. تم قفل الحساب، يرجى تجديد الاشتراك للمتابعة.'
   : 'انتهت صلاحية الاشتراك. يرجى تجديد الترخيص للمتابعة.';
  if(currentLicense){
   currentLicense = { ...currentLicense, expiredLocked: true };
   saveSignedLicenseCache(currentLicense, { expiredLocked: true, reason: msg });
  }
  saveTimeGuard(false, estimatedServerNowMs());
  if(typeof window.renderContactLicensePanel === 'function') window.renderContactLicensePanel();
  showRenewModal(msg, currentLicense, false);
 }

 function scheduleExpirationLock(lic){
  clearTimers();
  if(!lic || lic.plan === 'lifetime' || !lic.expiresMs) return;

  const checkExpired = () => {
   if(!currentLicense || currentLicense.plan === 'lifetime') return;
   const now = estimatedServerNowMs();
   if(now >= currentLicense.expiresMs){
    lockOnExpiry();
   }
  };

  const remaining = lic.expiresMs - estimatedServerNowMs();
  if(remaining <= 0){
   lockOnExpiry();
   return;
  }

  const delay = Math.min(remaining + 200, 2147483000);
  expireTimer = setTimeout(() => {
   if(estimatedServerNowMs() >= lic.expiresMs) lockOnExpiry();
   else scheduleExpirationLock(lic);
  }, delay);

  expireCheckInterval = setInterval(checkExpired, 1000);
 }

 // ============ الاتصال بخادم Firebase والتحقق المباشر ============
 async function getServerNowMs(uid){
  await ensureFirebaseReady();
  const pingRef = fs.collection('license_pings').doc(uid);
  await withTimeout(pingRef.set({ ts: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true }), 10000);
  const snap = await withTimeout(pingRef.get({ source: 'server' }), 10000);
  const serverMs = snap.data()?.ts?.toMillis ? snap.data().ts.toMillis() : Date.now();
  anchorServerTime(serverMs);
  return serverMs;
 }

 function restoreSessionFromOfflineRecord(p){
  if(!p || p.status !== 'active') return false;
  if(p.role === 'employee'){
   const safePerms = (Array.isArray(p.permissions) ? p.permissions : []).filter(k => k !== 'users');
   if(!safePerms.length) return false;
   return applySealedSession({
    role: 'employee',
    isPrimaryAdmin: false,
    id: p.uid,
    firebaseUid: p.uid,
    ownerUid: p.ownerUid,
    email: p.email || '',
    displayName: p.displayName || p.email || 'موظف',
    jobTitle: p.jobTitle || '',
    active: true,
    approved: true,
    sessionVersion: Number(p.sessionVersion || 1),
    permissions: safePerms,
    permActions: p.permActions || {},
    permWarehouses: p.permWarehouses || {},
    allowedWarehouses: Array.isArray(p.allowedWarehouses) ? p.allowedWarehouses : [],
    allowedCashIds: Array.isArray(p.allowedCashIds) ? p.allowedCashIds : [],
    allowedBankIds: Array.isArray(p.allowedBankIds) ? p.allowedBankIds : []
   });
  }
  return applySealedSession({
   role: 'admin',
   isPrimaryAdmin: true,
   id: 'ADMIN',
   firebaseUid: p.uid,
   ownerUid: p.uid,
   email: p.email || '',
   displayName: p.displayName || p.email || 'المدير الرئيسي',
   active: true,
   approved: true,
   permissions: typeof window.navItems !== 'undefined' ? window.navItems.map(x => x[0]) : []
  });
 }

 function watchLicenseRealtime(user){
  stopLicenseListener();
  if(!user || !fs) return;
  licenseUnsub = fs.collection('licenses').doc(user.uid).onSnapshot((snap) => {
   if(!snap.exists) return;
   const data = snap.data();
   const nowMs = estimatedServerNowMs();
   const res = evaluateLicenseData(data, nowMs);
   currentLicense = res.license || data;
   if(res.ok){
    const saved = saveSignedLicenseCache(currentLicense, {
     role: 'admin',
     ownerUid: user.uid,
     displayName: user.displayName || user.email || 'المدير الرئيسي',
     expiredLocked: false,
     reason: ''
    });
    currentLicense = saved || currentLicense;
    restoreSessionFromOfflineRecord(currentLicense);
    if(typeof window.renderContactLicensePanel === 'function') window.renderContactLicensePanel();
    deactivateTrialForPaidLicense();
    unlockApp();
    scheduleExpirationLock(currentLicense);
   }else{
    // عند انقطاع الإنترنت: لا نعتمد على لقطة كاش قديمة لقفل حساب مفعّل ما لم تنتهِ مهلته الفعلية
    if(snap.metadata && snap.metadata.fromCache && navigator.onLine === false){
     return;
    }
    // استجابة صريحة من Firestore (إيقاف / انتهاء / تعارض جهاز / غير مفعل)
    if(data.status === 'suspended' || (data.deviceId && data.deviceId !== getDeviceId()) || !data.plan || data.plan === 'trial' || data.plan === 'none'){
     clearSignedLicenseCache();
    }else{
     saveSignedLicenseCache(currentLicense, {
      role: 'admin',
      ownerUid: user.uid,
      expiredLocked: true,
      reason: res.reason || ''
     });
    }
    applySealedSession(null);
    clearTimers();
    if(typeof window.renderContactLicensePanel === 'function') window.renderContactLicensePanel();
    showRenewModal(res.reason, currentLicense, false);
   }
  }, (err) => {
   // انقطاع الاتصال المؤقت لا يمسح الترخيص المحلي ولا يقفل النظام
   console.warn('License realtime listener paused (offline/network):', err);
  });
 }

 async function verifyUserLicense(user, force=false){
  if(verifyingPromise){
   if(!force) return verifyingPromise;
   try{ await verifyingPromise; }catch{}
  }
  const run = (async () => {
   await ensureFirebaseReady();
   currentAuthUser = user;
   const deviceId = getDeviceId();
   const nowMs = await getServerNowMs(user.uid);
   const licRef = fs.collection('licenses').doc(user.uid);
   const snap = await withTimeout(licRef.get({ source: 'server' }), 10000);

   if(!snap.exists){
    const expiredAt = firebase.firestore.Timestamp.fromMillis(nowMs - 60000);
    const initLic = {
     uid: user.uid,
     email: user.email || '',
     plan: 'trial',
     status: 'active',
     deviceId: deviceId,
     createdAt: firebase.firestore.FieldValue.serverTimestamp(),
     expiresAt: expiredAt
    };
    await withTimeout(licRef.set(initLic), 10000);
    const res = evaluateLicenseData(initLic, nowMs);
    currentLicense = res.license;
    saveSignedLicenseCache(currentLicense, { expiredLocked: false, reason: res.reason });
    watchLicenseRealtime(user);
    return res;
   }

   const data = snap.data();
   if(!data.deviceId && data.status !== 'suspended'){
    await withTimeout(licRef.update({ deviceId }), 10000);
    data.deviceId = deviceId;
   }

   const res = evaluateLicenseData(data, nowMs);
   currentLicense = res.license || data;
   if(res.ok){
    currentLicense = saveSignedLicenseCache(currentLicense, {
     role: 'admin',
     ownerUid: user.uid,
     displayName: user.displayName || user.email || 'المدير الرئيسي',
     expiredLocked: false,
     reason: ''
    }) || currentLicense;
   }else if(data.status === 'suspended' || (data.deviceId && data.deviceId !== getDeviceId()) || !data.plan || data.plan === 'trial' || data.plan === 'none'){
    clearSignedLicenseCache();
   }else{
    saveSignedLicenseCache(currentLicense, {
     role: 'admin',
     ownerUid: user.uid,
     expiredLocked: true,
     reason: res.reason || ''
    });
   }
   if(typeof window.renderContactLicensePanel === 'function') window.renderContactLicensePanel();
   watchLicenseRealtime(user);
   if(res.ok) scheduleExpirationLock(currentLicense);
   else clearTimers();
   return res;
  })();

  verifyingPromise = run;
  try{
   return await run;
  }finally{
   if(verifyingPromise === run) verifyingPromise = null;
  }
 }

 async function redeemActivationKey(codeRaw){
  const code = String(codeRaw || '').replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\s]/g, '').toUpperCase();
  if(!code) throw new Error('أدخل كود التفعيل أولاً');
  if(navigator.onLine === false) throw new Error('لا يوجد اتصال بالإنترنت حالياً. يرجى تشغيل الإنترنت ثم الضغط على "تفعيل الكود الآن".');

  await ensureFirebaseReady();
  const user = await waitForAuthUser(6000);
  if(!user){
   showFirebaseLoginModal('يرجى تسجيل الدخول بحسابك أولاً لإتمام تفعيل الكود الجديد.');
   throw new Error('يرجى تسجيل الدخول أولاً');
  }
  currentAuthUser = user;

  const nowMs = await getServerNowMs(currentAuthUser.uid);
  const keyRef = fs.collection('license_keys').doc(code);
  const licRef = fs.collection('licenses').doc(currentAuthUser.uid);

  await withTimeout(fs.runTransaction(async (tx) => {
   const [keySnap, licSnap] = await Promise.all([tx.get(keyRef), tx.get(licRef)]);
   if(!keySnap.exists) throw new Error('كود التفعيل غير صحيح');
   const keyData = keySnap.data();
   if(keyData.isSystemConfig || code === FALLBACK_UPDATE_DOC_ID) throw new Error('كود التفعيل غير صحيح');
   if(keyData.used) throw new Error('هذا الكود مستخدم مسبقاً');
   const existingLic = licSnap.exists ? licSnap.data() : null;
   if(existingLic && existingLic.status === 'suspended'){
    throw new Error('تم إيقاف هذا الحساب من قِبل الإدارة.');
   }
   if(existingLic && existingLic.deviceId && existingLic.deviceId !== getDeviceId() && existingLic.plan && existingLic.plan !== 'trial' && existingLic.plan !== 'none'){
    throw new Error('هذا الحساب مربوط بجهاز آخر. لا يُسمح بالتفعيل على جهاز آخر دون موافقة المدير وتصفير الجهاز.');
   }

   const plan = keyData.plan === 'lifetime' ? 'lifetime' : (keyData.plan === 'temp' ? 'temp' : 'annual');

   let newExpiresAt = null;
   if(plan === 'temp'){
    const keyExpMs = keyData.expiresAt?.toMillis ? keyData.expiresAt.toMillis() : 0;
    if(!keyExpMs || keyExpMs <= nowMs){
     throw new Error('انتهت صلاحية هذا الكود المؤقت ولم يعد صالحاً للاستخدام');
    }
    newExpiresAt = keyData.expiresAt;
   }else if(plan === 'annual'){
    const days = Number(keyData.days || ANNUAL_DAYS);
    newExpiresAt = firebase.firestore.Timestamp.fromMillis(nowMs + days * 86400000);
   }

   tx.update(keyRef, {
    used: true,
    usedBy: currentAuthUser.uid,
    usedAt: firebase.firestore.FieldValue.serverTimestamp()
   });

   tx.set(licRef, {
    uid: currentAuthUser.uid,
    email: currentAuthUser.email || '',
    plan,
    status: 'active',
    deviceId: getDeviceId(),
    activatedAt: firebase.firestore.Timestamp.fromMillis(nowMs),
    expiresAt: newExpiresAt,
    lastKey: code,
    licenseRev: Number(existingLic?.licenseRev || 0) + 1,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
   }, { merge: true });
  }), 15000);

  return await verifyUserLicense(currentAuthUser, true);
 }

 // ============ شاشات القفل والتفعيل والدخول ============
 function mountOverlay(html){
  isRenderingOverlay = true;
  try{
   const old = document.getElementById('bahaaLicenseOverlay');
   if(old) old.remove();
   const div = document.createElement('div');
   div.id = 'bahaaLicenseOverlay';
   div.className = 'lic-overlay';
   div.innerHTML = html;
   document.body.appendChild(div);
   return div;
  }finally{
   isRenderingOverlay = false;
  }
 }

 function showVerifyingModal(){
  setAppLocked(true);
  activeLockRenderer = () => showVerifyingModal();
  mountOverlay(`
   <div class="lic-card">
    <div class="lic-brand-head">
     <div class="lic-logo-box"><img src="${OFFICIAL_BRAND_LOGO}" alt="شعار بهاء سوفت"></div>
     <h2>بهاء سوفت — التحقق من الترخيص</h2>
     <p>جارٍ التحقق من حالة الاشتراك والترخيص، يرجى الانتظار لحظة...</p>
    </div>
    <div class="lic-foot"><span></span><b>المبرمج والمطور بهاء الكولي</b><span></span></div>
   </div>`);
 }

 function showOfflineRequiredModal(msg=''){
  clearTimers();
  stopLicenseListener();
  setAppLocked(true);
  activeLockRenderer = () => showOfflineRequiredModal(msg);
  const devId = getDeviceId();
  const waMsg = encodeURIComponent(`مرحباً، أرغب في تفعيل اشتراك بهاء سوفت\nمعرّف الجهاز: ${devId}`);
  mountOverlay(`
   <div class="lic-card">
    <div class="lic-brand-head">
     <div class="lic-logo-box"><img src="${OFFICIAL_BRAND_LOGO}" alt="شعار بهاء سوفت"></div>
     <h2>تفعيل النظام مطلوب</h2>
     <p>${msg || 'لا يمكن تشغيل النظام بدون تفعيل. يرجى الاتصال بالإنترنت لتسجيل الدخول وإدخال كود التفعيل.'}</p>
    </div>
    <div class="lic-grid">
     <div class="lic-box" style="grid-column:1/-1;text-align:center"><span>معرّف الجهاز</span><b style="font-family:monospace">${devId}</b></div>
    </div>
    <div id="licOfflineErr" class="lic-err"></div>
    <div class="lic-actions">
     <button type="button" class="btn primary wide" id="licRetryOnlineBtn">🔄 إعادة المحاولة بعد الاتصال بالإنترنت</button>
     ${buildTrialLoginButtonHtml()}
     <a class="btn wa-btn wide" target="_blank" href="https://wa.me/967775412283?text=${waMsg}" style="text-align:center;text-decoration:none;padding:10px">💬 طلب كود تفعيل عبر واتساب</a>
     <button type="button" class="lic-web-btn wide" onclick="window.openBahaaOfficialWebsite()">🌐 زيارة موقعنا الإلكتروني</button>
    </div>
    <div class="lic-foot"><span></span><b>المبرمج والمطور بهاء الكولي</b><span></span></div>
   </div>`);

  const trialBtnOff = document.getElementById('licTrialStartBtn');
  if(trialBtnOff) trialBtnOff.onclick = () => handleStartOrResumeTrial('licOfflineErr');
  loadReconciledTrial().then(() => refreshTrialButtonInOverlay());
  const retryBtn = document.getElementById('licRetryOnlineBtn');
  if(retryBtn){
   retryBtn.onclick = async () => {
    const errEl = document.getElementById('licOfflineErr');
    if(errEl) errEl.textContent = 'جارٍ الاتصال بالخادم...';
    try{
     await ensureFirebaseReady();
     const user = await waitForAuthUser(6000);
     if(!user){ showFirebaseLoginModal(); return; }
     const staffRes = await resolveEmployeeLoginOrNull(user);
     if(staffRes && staffRes.ok){
      deactivateTrialForPaidLicense();
      unlockApp();
      refreshAppAfterSessionUnlock();
      return;
     }
     const res = await verifyUserLicense(user, true);
     if(res && res.ok){
      restoreSessionFromOfflineRecord(res.license);
      deactivateTrialForPaidLicense();
      unlockApp();
      refreshAppAfterSessionUnlock();
      if(window.__bahaaCloudDbSync) window.__bahaaCloudDbSync.connect(fs, { ownerUid: user.uid, isAdmin: true, actorUid: user.uid, actorEmail: user.email || '', actorName: user.displayName || user.email || 'المدير', actorRole: 'المدير' }).catch(() => {});
      syncAdminStaffFromFirestore(user.uid).catch(() => {});
      startAdminStaffRealtimeWatch(user.uid);
     }else if(res) showRenewModal(res.reason, res.license, false);
    }catch(e){
     if(errEl) errEl.textContent = translateAuthError(e);
    }
   };
  }
 }

 function showFirebaseLoginModal(errMsg=''){
  clearTimers();
  stopLicenseListener();
  stopStaffRealtimeListener();
  setAppLocked(true);
  activeLockRenderer = () => showFirebaseLoginModal(errMsg);
  mountOverlay(`
   <div class="lic-card">
    <div class="lic-brand-head">
     <div class="lic-logo-box"><img src="${OFFICIAL_BRAND_LOGO}" alt="شعار بهاء سوفت"></div>
     <h2>بهاء سوفت — النسخة التجارية</h2>
     <p>سجّل الدخول ببريدك الإلكتروني وكلمة المرور (للمدير أو الموظف المعتمد)، أو أنشئ حساب مالك نظام جديد.</p>
    </div>
    <form id="licAuthForm" novalidate>
     <div class="field"><label>البريد الإلكتروني</label><input name="email" type="email" dir="ltr" style="direction:ltr;text-align:left" autocomplete="email" autocapitalize="none" autocorrect="off" spellcheck="false" required placeholder="example@gmail.com"></div>
     <div class="field">
      <label>كلمة المرور</label>
      <div class="split" style="gap:6px">
       <input id="licLoginPassword" name="password" type="password" dir="ltr" style="direction:ltr;text-align:left" autocomplete="current-password" required minlength="6" placeholder="••••••••">
       <button type="button" class="btn small" id="licLoginEyeBtn" style="flex:0 0 auto;min-height:46px" title="إظهار / إخفاء كلمة المرور">👁</button>
      </div>
     </div>
     <div id="licErr" class="lic-err">${errMsg}</div>
     <div class="lic-actions">
      <button type="submit" class="btn primary wide">تسجيل الدخول</button>
      <button type="button" class="btn success wide" id="licRegisterBtn">إنشاء حساب مالك نظام جديد</button>
      ${buildTrialLoginButtonHtml()}
      <button type="button" class="lic-web-btn wide" onclick="window.openBahaaOfficialWebsite()">🌐 زيارة موقعنا الإلكتروني</button>
     </div>
    </form>
    <div class="lic-foot"><span></span><b>المبرمج والمطور بهاء الكولي</b><span></span></div>
   </div>`);

  const form = document.getElementById('licAuthForm');
  const errEl = document.getElementById('licErr');
  const eyeBtn = document.getElementById('licLoginEyeBtn');
  if(eyeBtn){
   eyeBtn.onclick = () => {
    const inp = document.getElementById('licLoginPassword');
    if(!inp) return;
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    eyeBtn.textContent = show ? '🙈' : '👁';
   };
  }

  async function handleAuth(isRegister){
   const email = cleanEmail(form.email.value);
   form.email.value = email;
   const pass = form.password.value;
   if(!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){
    errEl.textContent = 'يرجى إدخال بريد إلكتروني صحيح بالإنجليزية (مثل name@gmail.com).';
    return;
   }
   if(!pass || pass.length < 6){
    errEl.textContent = 'كلمة المرور يجب أن تكون 6 أحرف أو أرقام على الأقل.';
    return;
   }
   if(navigator.onLine === false){
    errEl.textContent = 'لا يوجد اتصال بالإنترنت حالياً. يرجى تشغيل الإنترنت لتسجيل الدخول وتفعيل النظام.';
    return;
   }
   // زر «إنشاء حساب جديد» مخصص لحساب مالك النظام والترخيص فقط ولا يمكنه تجاوز موافقة المدير لإنشاء موظف
   if(isRegister && typeof window.db !== 'undefined' && Array.isArray(window.db.users)){
    const dupStaff = window.db.users.some(u => cleanEmail(u.email) === email);
    if(dupStaff){
     errEl.textContent = 'هذا البريد مسجل كحساب موظف لدى المدير. اضغط على "تسجيل الدخول" بدلاً من إنشاء حساب جديد.';
     return;
    }
   }
   errEl.textContent = isRegister ? 'جارٍ إنشاء حساب مالك النظام...' : 'جارٍ تسجيل الدخول والتحقق من الصلاحيات...';
   try{
    try{ localStorage.removeItem(LIC_EXPLICIT_LOGOUT_KEY); }catch{}
    await ensureFirebaseReady();
    if(isRegister){
     pendingOwnerRegistration = true;
     await auth.createUserWithEmailAndPassword(email, pass);
    }else{
     pendingOwnerRegistration = false;
     await auth.signInWithEmailAndPassword(email, pass);
    }
   }catch(e){
    pendingOwnerRegistration = false;
    errEl.textContent = translateAuthError(e);
   }
  }

  form.onsubmit = (e)=>{ e.preventDefault(); handleAuth(false); };
  document.getElementById('licRegisterBtn').onclick = ()=> handleAuth(true);
  const trialBtn = document.getElementById('licTrialStartBtn');
  if(trialBtn) trialBtn.onclick = () => handleStartOrResumeTrial('licErr');
  loadReconciledTrial().then(() => refreshTrialButtonInOverlay());
 }

 function showRenewModal(reason='', lic=null, allowBack=false){
  if(!allowBack){
   setAppLocked(true);
   activeLockRenderer = () => showRenewModal(reason, lic, false);
  }
  const existingCodeInput = document.querySelector('#licRedeemForm input[name="code"]');
  const preservedCode = existingCodeInput ? existingCodeInput.value : '';
  const wasFocused = existingCodeInput && document.activeElement === existingCodeInput;

  const cached = readSignedLicenseCache().data;
  const devId = getDeviceId();
  const email = currentAuthUser?.email || lic?.email || cached?.email || '—';
  const waMsg = encodeURIComponent(`مرحباً، أرغب في تفعيل/تجديد اشتراك بهاء سوفت\nالحساب: ${email}\nمعرّف الجهاز: ${devId}`);
  const offlineHint = (navigator.onLine === false && !allowBack)
   ? 'لا يوجد اتصال بالإنترنت حالياً — يرجى تشغيل الإنترنت لإدخال كود التجديد.'
   : '';

  mountOverlay(`
   <div class="lic-card">
    <div class="lic-brand-head">
     <div class="lic-logo-box"><img src="${OFFICIAL_BRAND_LOGO}" alt="شعار بهاء سوفت"></div>
     <h2>تفعيل وتجديد الاشتراك</h2>
     <p id="licRenewReason">${reason || 'أدخل كود التفعيل لتشغيل النسخة التجارية المدفوعة.'}</p>
    </div>
    <div class="lic-grid">
     <div class="lic-box"><span>الحساب</span><b>${email}</b></div>
     <div class="lic-box"><span>معرّف الجهاز</span><b style="font-family:monospace">${devId}</b></div>
    </div>
    <form id="licRedeemForm">
     <div class="field"><label>كود التفعيل (مؤقت / سنوي / مدى الحياة)</label><input name="code" type="text" dir="ltr" required placeholder="مثال: BST-XXXX-XXXX" style="text-transform:uppercase;direction:ltr;text-align:center"></div>
     <div id="licRedeemErr" class="lic-err">${offlineHint}</div>
     <div class="lic-actions">
      <button type="submit" class="btn primary wide">تفعيل الكود الآن</button>
      <button type="button" class="btn wide" id="licRetryVerifyBtn">🔄 إعادة التحقق من الاشتراك</button>
      <a class="btn wa-btn wide" target="_blank" href="https://wa.me/967775412283?text=${waMsg}" style="text-align:center;text-decoration:none;padding:10px">💬 طلب كود تفعيل عبر واتساب</a>
      <button type="button" class="lic-web-btn wide" onclick="window.openBahaaOfficialWebsite()">🌐 زيارة موقعنا الإلكتروني</button>
      ${allowBack ? '<button type="button" class="btn wide" id="licBackBtn">رجوع للنظام</button>' : ''}
      <button type="button" class="btn danger wide" id="licSignOutBtn">تسجيل الخروج من الحساب</button>
     </div>
    </form>
   </div>`);

  const newCodeInput = document.querySelector('#licRedeemForm input[name="code"]');
  if(newCodeInput && preservedCode){
   newCodeInput.value = preservedCode;
   if(wasFocused) newCodeInput.focus();
  }

  document.getElementById('licRedeemForm').onsubmit = async (e)=>{
   e.preventDefault();
   const errEl = document.getElementById('licRedeemErr');
   errEl.textContent = 'جارٍ تفعيل الكود...';
   try{
    const res = await redeemActivationKey(e.target.code.value);
    if(res && res.ok){
     restoreSessionFromOfflineRecord(res.license);
     deactivateTrialForPaidLicense();
     unlockApp();
     refreshAppAfterSessionUnlock();
     if(currentAuthUser && window.__bahaaCloudDbSync){
      window.__bahaaCloudDbSync.connect(fs, { ownerUid: currentAuthUser.uid, isAdmin: true, actorUid: currentAuthUser.uid, actorEmail: currentAuthUser.email || '', actorName: currentAuthUser.displayName || currentAuthUser.email || 'المدير', actorRole: 'المدير' }).catch(() => {});
      startAdminStaffRealtimeWatch(currentAuthUser.uid);
     }
     if(typeof window.toast==='function') window.toast('تم تفعيل الكود وحفظ نسخة الترخيص للعمل دون إنترنت بنجاح!');
    }else if(res){
     errEl.textContent = res.reason;
    }
   }catch(err){
    errEl.textContent = translateAuthError(err);
   }
  };

  const retryVerifyBtn = document.getElementById('licRetryVerifyBtn');
  if(retryVerifyBtn){
   retryVerifyBtn.onclick = async () => {
    const errEl = document.getElementById('licRedeemErr');
    if(navigator.onLine === false){
     const localOk = await evaluateOfflineFallbackForUser(false);
     if(localOk){
      if(typeof window.toast === 'function') window.toast('تم التحقق من الترخيص المحلي وفتح النظام بنجاح!');
      return;
     }
     if(errEl) errEl.textContent = 'لا يوجد اتصال بالإنترنت حالياً. يرجى تشغيل الإنترنت ثم إعادة المحاولة.';
     return;
    }
    if(errEl) errEl.textContent = 'جارٍ التحقق من حالة الاشتراك...';
    try{
     await ensureFirebaseReady();
     const u = currentAuthUser || await waitForAuthUser(6000);
     if(!u){
      showFirebaseLoginModal('يرجى تسجيل الدخول بحسابك للتحقق من الاشتراك.');
      return;
     }
     const res = await verifyUserLicense(u, true);
     if(res && res.ok){
      restoreSessionFromOfflineRecord(res.license);
      deactivateTrialForPaidLicense();
      unlockApp();
      refreshAppAfterSessionUnlock();
      if(window.__bahaaCloudDbSync){
       window.__bahaaCloudDbSync.connect(fs, { ownerUid: u.uid, isAdmin: true, actorUid: u.uid, actorEmail: u.email || '', actorName: u.displayName || u.email || 'المدير', actorRole: 'المدير' }).catch(() => {});
       startAdminStaffRealtimeWatch(u.uid);
      }
      if(typeof window.toast === 'function') window.toast('تم التحقق من اشتراكك الساري وفتح النظام بنجاح!');
     }else if(res && errEl){
      errEl.textContent = res.reason || 'الاشتراك منتهٍ أو غير مفعّل. يرجى إدخال كود تجديد.';
     }
    }catch(err){
     if(errEl) errEl.textContent = translateAuthError(err);
    }
   };
  }

  const backBtn = document.getElementById('licBackBtn');
  if(backBtn){
   backBtn.onclick = () => {
    if(!isLicenseLocked) removeLicenseOverlay();
   };
  }
  document.getElementById('licSignOutBtn').onclick = () => window.bahaaSignOutLicense();
 }

 window.bahaaSignOutLicense = async function(){
  try{ localStorage.setItem(LIC_EXPLICIT_LOGOUT_KEY, '1'); }catch{}
  clearTimers();
  stopLicenseListener();
  stopStaffRealtimeListener();
  clearSignedLicenseCache();
  clearSignedStaffCache();
  applySealedSession(null);
  currentLicense = null;
  currentAuthUser = null;
  try{
   if(auth) await auth.signOut();
  }catch(e){}
  if(typeof window.updateTopUserUI === 'function') window.updateTopUserUI();
  if(navigator.onLine === false && !auth){
   showOfflineRequiredModal('تم تسجيل الخروج. يرجى الاتصال بالإنترنت لتسجيل الدخول وتفعيل النظام.');
  }else{
   showFirebaseLoginModal();
  }
 };

 // ============ لوحة حالة الترخيص والعداد المباشر ============
 function buildLicenseStatusHtml(isModal){
  if(isTrialSessionActive && currentTrialRecord){
   const nowMs = getEffectiveTrialNowMs(currentTrialRecord);
   const leftMs = Math.max(0, currentTrialRecord.trialExpiresAt - nowMs);
   const countdownId = isModal ? 'licLiveCountdown' : 'contactLicLiveCountdown';
   const pre = isModal ? 'closeModal();' : '';
   return {
    lic: { plan: 'trial_3d', expiresMs: currentTrialRecord.trialExpiresAt },
    countdownId,
    html: `
    <div style="text-align:center;margin-bottom:12px">
     <span class="lic-badge temp">🚀 فترة تجريبية مجانية (3 أيام) — نشطة</span>
    </div>
    <div class="lic-grid">
     <div class="lic-box"><span>نوع الاشتراك</span><b>فترة تجريبية مجانية (3 أيام)</b></div>
     <div class="lic-box"><span>تاريخ ووقت البدء</span><b>${formatDateTimeAr(currentTrialRecord.trialStartedAt)}</b></div>
     <div class="lic-box"><span>تاريخ ووقت الانتهاء</span><b>${formatDateTimeAr(currentTrialRecord.trialExpiresAt)}</b></div>
     <div class="lic-box"><span>الوقت المتبقي</span><b id="${countdownId}">${formatRemainingAr(leftMs)}</b></div>
     <div class="lic-box" style="grid-column:1/-1;text-align:center"><span>معرّف الجهاز المربوط</span><b class="lic-ltr" style="font-family:monospace;text-align:center">${getDeviceId()}</b></div>
    </div>
    <div class="lic-actions">
     <button type="button" class="btn primary wide" onclick="${pre}window.openTrialActivationScreen()">🔑 تفعيل النسخة الكاملة</button>
     <button type="button" class="btn danger wide" onclick="${pre}window.bahaaLogoutTrial(true)">🚪 تسجيل الخروج من النظام التجريبي</button>
     <button type="button" class="lic-web-btn wide" onclick="${pre}window.openBahaaOfficialWebsite()">🌐 زيارة موقعنا الإلكتروني</button>
    </div>`
   };
  }
  const lic = currentLicense || readSignedLicenseCache().data || {};
  const hasLic = !!(lic && lic.plan && lic.plan !== 'none' && lic.plan !== 'trial');
  const planName = planTitleAr(lic.plan);
  const isSuspended = lic.status === 'suspended';
  const isExpired = hasLic && lic.plan !== 'lifetime' && ((lic.expiredLocked && !isStaleClockLockRecord(lic)) || (lic.expiresMs && estimatedServerNowMs() >= lic.expiresMs));
  const badgeClass = (isSuspended || !hasLic || isExpired) ? 'expired' : (lic.plan === 'temp' ? 'temp' : 'active');
  const badgeText = isSuspended ? (planName + ' — موقوف') : (!hasLic ? 'غير مفعّل' : (isExpired ? (planName + ' — منتهي') : (planName + ' — نشط')));
  const expText = lic.plan === 'lifetime' ? 'غير محدود' : (lic.expiresMs ? formatDateTimeAr(lic.expiresMs) : '—');
  const remText = lic.plan === 'lifetime' ? '∞' : (lic.expiresMs ? formatRemainingAr((lic.expiresMs || 0) - estimatedServerNowMs()) : '—');
  const countdownId = isModal ? 'licLiveCountdown' : 'contactLicLiveCountdown';
  const pre = isModal ? 'closeModal();' : '';
  const emailVal = currentAuthUser?.email || lic.email || '—';
  return {
   lic,
   countdownId,
   html: `
   <div style="text-align:center;margin-bottom:12px">
    <span class="lic-badge ${badgeClass}">${badgeText}</span>
   </div>
   <div class="lic-grid">
    <div class="lic-box"><span>الحساب</span><b class="lic-ltr">${emailVal}</b></div>
    <div class="lic-box"><span>تاريخ ووقت الانتهاء</span><b>${expText}</b></div>
    <div class="lic-box"><span>الوقت المتبقي</span><b id="${countdownId}">${remText}</b></div>
    <div class="lic-box"><span>معرّف الجهاز المربوط</span><b class="lic-ltr" style="font-family:monospace">${getDeviceId()}</b></div>
   </div>
   <div class="lic-actions">
    <button type="button" class="btn primary wide" onclick="${pre}window.openRenewLicenseModal()">إدخال كود جديد / ترقية</button>
    <button type="button" class="lic-web-btn wide" onclick="${pre}window.openBahaaOfficialWebsite()">🌐 زيارة موقعنا الإلكتروني</button>
    <button type="button" class="btn danger wide" onclick="${pre}window.bahaaSignOutLicense()">تسجيل الخروج من حساب الترخيص</button>
   </div>`
  };
 }

 window.renderContactLicensePanel = function(){
  if(contactStatusInterval){ clearInterval(contactStatusInterval); contactStatusInterval = null; }
  const bodyEl = document.getElementById('contactLicenseBody');
  if(!bodyEl) return;
  const built = buildLicenseStatusHtml(false);
  bodyEl.style.textAlign = 'right';
  bodyEl.style.padding = '0';
  bodyEl.style.color = '';
  bodyEl.style.fontWeight = '';
  bodyEl.innerHTML = built.html;
  if(built.lic.plan !== 'lifetime' && built.lic.expiresMs){
   contactStatusInterval = setInterval(()=>{
    const el = document.getElementById('contactLicLiveCountdown');
    if(!el){ clearInterval(contactStatusInterval); contactStatusInterval = null; return; }
    const left = built.lic.expiresMs - (isTrialSessionActive ? getEffectiveTrialNowMs(currentTrialRecord) : estimatedServerNowMs());
    el.textContent = formatRemainingAr(left);
    if(left <= 0 && !isLicenseLocked){ if(isTrialSessionActive) showTrialExpiredModal(); else lockOnExpiry(); }
   }, 1000);
  }
 };

 window.openLicenseStatusModal = function(){
  if(statusModalInterval){ clearInterval(statusModalInterval); statusModalInterval = null; }
  const built = buildLicenseStatusHtml(true);
  if(typeof window.modal === 'function') window.modal('حالة الترخيص والاشتراك', built.html);
  if(built.lic.plan !== 'lifetime' && built.lic.expiresMs){
   statusModalInterval = setInterval(()=>{
    const el = document.getElementById('licLiveCountdown');
    if(!el){ clearInterval(statusModalInterval); statusModalInterval = null; return; }
    const left = built.lic.expiresMs - (isTrialSessionActive ? getEffectiveTrialNowMs(currentTrialRecord) : estimatedServerNowMs());
    el.textContent = formatRemainingAr(left);
    if(left <= 0 && !isLicenseLocked){ if(isTrialSessionActive) showTrialExpiredModal(); else lockOnExpiry(); }
   }, 1000);
  }
 };

 window.openRenewLicenseModal = ()=> showRenewModal(
  'يمكنك إدخال كود تفعيل جديد (مؤقت / سنوي / مدى الحياة). وسيُحسب وقت الانتهاء مباشرة حسب الكود الجديد.',
  currentLicense,
  !isLicenseLocked
 );

 function injectLicenseMenuButton(){
  const menu = document.getElementById('v28AccountMenu');
  if(!menu) return;
  if(!document.getElementById('licStatusMenuBtn')){
   const btn = document.createElement('button');
   btn.id = 'licStatusMenuBtn';
   btn.type = 'button';
   btn.className = 'v28-acc-item';
   btn.innerHTML = '<span>🔑</span><span>حالة الترخيص والاشتراك</span>';
   btn.onclick = ()=>{ if(typeof window.closeV28AccountMenu==='function') window.closeV28AccountMenu(); window.openLicenseStatusModal(); };
   menu.appendChild(btn);
  }
  if(!document.getElementById('licWebsiteMenuBtn')){
   const wbtn = document.createElement('button');
   wbtn.id = 'licWebsiteMenuBtn';
   wbtn.type = 'button';
   wbtn.className = 'v28-acc-item';
   wbtn.innerHTML = '<span>🌐</span><span>زيارة موقعنا الإلكتروني</span>';
   wbtn.onclick = ()=>{ if(typeof window.closeV28AccountMenu==='function') window.closeV28AccountMenu(); window.openBahaaOfficialWebsite(); };
   menu.appendChild(wbtn);
  }
 }

 // ============ ربط Firebase Auth والتزامن الصارم V124 (Fail-Closed — بدون صلاحيات محلية) ============
 const __sessionBridgeV124 = typeof window.__bahaaClaimSessionBridgeV124 === 'function'
  ? window.__bahaaClaimSessionBridgeV124('BAHAA_V124_SEALED_FIREBASE_BRIDGE_TOKEN')
  : null;
 if(__sessionBridgeV124){
  __sessionBridgeV124.bindTrialChecker(() => !!(isTrialSessionActive && currentTrialRecord && !currentTrialRecord.expired));
 }

 function applySealedSession(sess){
  if(!__sessionBridgeV124) return false;
  if(!sess){
   __sessionBridgeV124.clearSession();
   return true;
  }
  return __sessionBridgeV124.setSession({ ...sess, verifiedFromFirebase: true });
 }

 const STAFF_CACHE_KEY = 'bahaa_soft_staff_cache_v1';
 let staffRealtimeUnsub = null;
 let employeeOwnerLicUnsub = null;
 let ownerStaffRealtimeUnsub = null;
 let ownerStaffRealtimeUid = '';

 function stopAdminStaffRealtimeWatch(){
  if(ownerStaffRealtimeUnsub){ try{ ownerStaffRealtimeUnsub(); }catch{} ownerStaffRealtimeUnsub = null; }
  ownerStaffRealtimeUid = '';
 }

 function stopStaffRealtimeListener(){
  if(staffRealtimeUnsub){ try{ staffRealtimeUnsub(); }catch{} staffRealtimeUnsub = null; }
  if(employeeOwnerLicUnsub){ try{ employeeOwnerLicUnsub(); }catch{} employeeOwnerLicUnsub = null; }
  stopAdminStaffRealtimeWatch();
 }

 // في V124 لا يُسمح بتخزين أو قراءة صلاحيات الموظفين من localStorage/sessionStorage
 function clearSignedStaffCache(){
  try{ localStorage.removeItem(STAFF_CACHE_KEY); }catch{}
  try{ sessionStorage.removeItem('bahaa_soft_active_staff_session_v1'); }catch{}
 }
 clearSignedStaffCache();

 function refreshAppAfterSessionUnlock(){
  if(typeof window.migratePartyBalances === 'function') window.migratePartyBalances();
  if(typeof window.firstAllowedView === 'function'){
   const first = window.firstAllowedView();
   if(typeof window.current !== 'undefined' && typeof window.hasPermission === 'function' && !window.hasPermission(window.current)){
    window.current = first || 'home';
   }
  }
  if(typeof window.render === 'function') window.render();
  if(typeof window.updateTopUserUI === 'function') window.updateTopUserUI();
  if(typeof window.updateBottomDock === 'function') window.updateBottomDock();
 }

 async function callAdminBackend(action, body, opts){
  const allowFallback = !!(opts && opts.allowFallback);
  const configured = String((typeof window.db !== 'undefined' && window.db?.settings?.adminApiUrl) || window.BAHAA_ADMIN_API_URL || '').trim().replace(/\/+$/, '');
  if(!configured) return null;
  if(!auth || !auth.currentUser) throw new Error('جلسة المدير غير نشطة.');
  const idToken = await auth.currentUser.getIdToken(true);
  let resp;
  try{
   resp = await withTimeout(fetch(`${configured}/${action}`, {
    method: 'POST',
    headers: {
     'Content-Type': 'application/json',
     'Authorization': 'Bearer ' + idToken
    },
    body: JSON.stringify(body || {})
   }), 15000, 'انتهت مهلة الاتصال بالخادم الإداري');
  }catch(netErr){
   console.warn(`Admin backend (${action}) unreachable:`, netErr);
   if(allowFallback){
    if(typeof window.toast === 'function'){
     window.toast('ℹ تعذر الوصول إلى رابط Cloud Functions — تم استخدام الربط المباشر مع Firebase Auth وFirestore');
    }
    return null;
   }
   const err = new Error('تعذر الوصول إلى رابط Cloud Functions (' + configured + '/' + action + '). تأكد من نشر functions/index.js على مشروع bahaasoftpro أو تحقق من الاتصال بالإنترنت وإعدادات CORS.');
   err.isBackendUnreachable = true;
   throw err;
  }
  if(resp.status === 404 && allowFallback){
   console.warn(`Admin backend endpoint (${action}) returned 404; falling back to direct Firebase flow.`);
   if(typeof window.toast === 'function'){
    window.toast('ℹ دالة الخادم غير منشورة بعد — تم استخدام الربط المباشر مع Firebase Auth وFirestore');
   }
   return null;
  }
  const data = await resp.json().catch(() => ({}));
  if(!resp.ok){
   const err = new Error(resp.status === 404
    ? 'دالة الخادم (' + action + ') غير موجودة على الرابط المضبوط. تأكد من نشر functions/index.js على Firebase.'
    : (data.error || 'رفض الخادم الإداري تنفيذ العملية'));
   if(data.details && data.details.authUid) err.pendingAuthUid = data.details.authUid;
   throw err;
  }
  return data;
 }

 // إنشاء حساب موظف في Firebase Auth عبر تطبيق ثانوي معزول (بدون تسجيل خروج المدير) مع دعم التراجع Rollback
 async function createEmployeeAuthIsolated(email, password, displayName){
  await ensureFirebaseReady();
  const workerName = 'BahaaStaffWorker_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  const secondaryApp = firebase.initializeApp(FIREBASE_CONFIG, workerName);
  const secondaryAuth = secondaryApp.auth();
  try{
   if(firebase.auth?.Auth?.Persistence?.NONE){
    await secondaryAuth.setPersistence(firebase.auth.Auth.Persistence.NONE);
   }
  }catch{}
  let cred;
  try{
   cred = await withTimeout(secondaryAuth.createUserWithEmailAndPassword(email, password), 15000);
   if(displayName){
    try{ await cred.user.updateProfile({ displayName }); }catch{}
   }
  }catch(err){
   try{ await secondaryApp.delete(); }catch{}
   throw err;
  }
  const uid = cred.user.uid;
  return {
   uid,
   async rollback(){
    let ok = false;
    try{
     await withTimeout(cred.user.delete(), 10000);
     ok = true;
    }catch{
     ok = false;
    }finally{
     try{ await secondaryAuth.signOut(); }catch{}
     try{ await secondaryApp.delete(); }catch{}
    }
    return ok;
   },
   async cleanup(){
    try{ await secondaryAuth.signOut(); }catch{}
    try{ await secondaryApp.delete(); }catch{}
   }
  };
 }

 function tsToIsoSafe(val){
  if(!val) return '';
  if(typeof val.toDate === 'function'){ try{ return val.toDate().toISOString(); }catch{ return ''; } }
  if(typeof val === 'number' && Number.isFinite(val)){ try{ return new Date(val).toISOString(); }catch{ return ''; } }
  if(typeof val === 'string') return val;
  return '';
 }

 function applyStaffSnapshotToLocalUsers(snap, ownerUid){
  if(!snap || typeof window.db === 'undefined') return { count: 0, changed: false };
  window.db.users = Array.isArray(window.db.users) ? window.db.users : [];
  const cloudActiveUids = new Set();
  const cloudDeletedUids = new Set();
  let changed = false;

  snap.forEach((docSnap) => {
   const s = docSnap.data();
   if(!s) return;
   const uid = s.uid || docSnap.id;
   if(s.deleted){
    cloudDeletedUids.add(uid);
    return;
   }
   cloudActiveUids.add(uid);
   const mail = cleanEmail(s.email || '');
   const idx = window.db.users.findIndex(u => (u.firebaseUid && u.firebaseUid === uid) || (mail && cleanEmail(u.email) === mail));
   const prev = idx >= 0 ? window.db.users[idx] : null;
   const lastLoginIso = tsToIsoSafe(s.lastLoginAt) || tsToIsoSafe(s.lastLoginAtMs) || (prev?.lastLoginAt || '');
   const lastLoginMs = Number(s.lastLoginAtMs || (s.lastLoginAt?.toMillis ? s.lastLoginAt.toMillis() : 0) || prev?.lastLoginAtMs || 0);
   const mergedRec = {
    id: prev ? prev.id : window.id(),
    displayName: String(s.displayName || prev?.displayName || mail || 'موظف'),
    jobTitle: String(s.jobTitle ?? prev?.jobTitle ?? ''),
    username: mail || prev?.username || uid,
    email: mail,
    firebaseUid: uid,
    ownerUid,
    role: 'employee',
    active: s.active !== false,
    permissions: Array.isArray(s.permissions) ? s.permissions.filter(k => k !== 'users') : [],
    permActions: s.permActions || {},
    permWarehouses: s.permWarehouses || {},
    allowedWarehouses: Array.isArray(s.allowedWarehouses) ? [...s.allowedWarehouses] : [],
    allowedCashIds: Array.isArray(s.allowedCashIds) ? [...s.allowedCashIds] : [],
    allowedBankIds: Array.isArray(s.allowedBankIds) ? [...s.allowedBankIds] : [],
    migrationStatus: 'linked',
    createdAt: tsToIsoSafe(s.createdAt) || prev?.createdAt || new Date().toISOString(),
    updatedAt: tsToIsoSafe(s.updatedAt) || prev?.updatedAt || '',
    lastLoginAt: lastLoginIso,
    lastLoginAtMs: lastLoginMs || 0,
    lastLoginDeviceId: String(s.lastLoginDeviceId || prev?.lastLoginDeviceId || ''),
    createdBy: s.createdBy || prev?.createdBy || (currentAuthUser?.email || 'المدير'),
    createdByUid: s.createdByUid || ownerUid
   };
   delete mergedRec.password; delete mergedRec.confirmPassword; delete mergedRec.hash; delete mergedRec.salt;
   if(idx >= 0){
    const nextObj = { ...prev, ...mergedRec };
    if(JSON.stringify(prev) !== JSON.stringify(nextObj)){
     window.db.users[idx] = nextObj;
     changed = true;
    }
   }else{
    window.db.users.push(mergedRec);
    changed = true;
   }
  });

  // إزالة الحسابات المحذوفة سحابياً من جدول العرض فقط (دون المساس بأي عملية محاسبية سابقة)
  if(cloudDeletedUids.size){
   const before = window.db.users.length;
   window.db.users = window.db.users.filter(u => !(u.firebaseUid && cloudDeletedUids.has(u.firebaseUid)));
   if(window.db.users.length !== before) changed = true;
  }

  if(changed){
   if(typeof window.__bahaaLocalSaveNoPush === 'function') window.__bahaaLocalSaveNoPush();
   else if(typeof window.save === 'function') window.save();
   const modalOpen = !!document.getElementById('modalBg')?.classList.contains('show');
   if(!modalOpen && typeof window.current !== 'undefined' && window.current === 'users' && typeof window.usersPage === 'function'){
    window.usersPage();
   }
  }
  return { count: cloudActiveUids.size, changed };
 }

 async function syncAdminStaffFromFirestore(ownerUid){
  if(!fs || !ownerUid || typeof window.db === 'undefined') return { count: 0 };
  const snap = await withTimeout(fs.collection('tenants').doc(ownerUid).collection('staff').get({ source: 'server' }), 10000);
  const res = applyStaffSnapshotToLocalUsers(snap, ownerUid);
  return { count: res.count };
 }

 function startAdminStaffRealtimeWatch(ownerUid){
  if(!fs || !ownerUid) return;
  if(ownerStaffRealtimeUnsub && ownerStaffRealtimeUid === ownerUid) return;
  stopAdminStaffRealtimeWatch();
  ownerStaffRealtimeUid = ownerUid;
  try{
   ownerStaffRealtimeUnsub = fs.collection('tenants').doc(ownerUid).collection('staff').onSnapshot((snap) => {
    applyStaffSnapshotToLocalUsers(snap, ownerUid);
   }, (err) => {
    if(!isNetworkError(err)) console.warn('Owner staff realtime watch warning:', err);
   });
  }catch(e){
   console.warn('Owner staff realtime init warning:', e);
  }
 }

 function assertVerifiedOwnerForAdminOp(){
  if(navigator.onLine === false) throw new Error('لا يوجد اتصال بالإنترنت. تتطلب إدارة حسابات الموظفين اتصالاً مباشراً بـ Firebase.');
  const adminUser = auth?.currentUser || currentAuthUser;
  if(!adminUser) throw new Error('جلسة المدير في Firebase غير نشطة. أعد تسجيل الدخول بحساب المدير الرئيسي.');
  if(typeof window.isAdmin === 'function' && !window.isAdmin()) throw new Error('عملية مرفوضة: إدارة المستخدمين متاحة للمدير الرئيسي الموثّق فقط.');
  return adminUser;
 }

 function buildFirestoreStaffBatch(ownerUid, adminEmail, targetUid, data){
  const cleanPerms = (Array.isArray(data.permissions) ? data.permissions : []).filter(k => k !== 'users');
  const cleanActions = {};
  if(data.permActions && typeof data.permActions === 'object'){
   for(const k of cleanPerms){
    if(Array.isArray(data.permActions[k])){
     cleanActions[k] = data.permActions[k].filter(a => a === 'add' || a === 'edit' || a === 'delete');
    }
   }
  }
  const email = cleanEmail(data.email || '');
  const displayName = String(data.displayName || email || 'موظف').trim();
  const jobTitle = String(data.jobTitle || '').trim();
  const staffDoc = {
   uid: targetUid,
   ownerUid,
   email,
   displayName,
   jobTitle,
   role: 'employee',
   active: data.active !== false,
   approved: true,
   deleted: false,
   permissions: cleanPerms,
   permActions: cleanActions,
   permWarehouses: data.permWarehouses || {},
   allowedWarehouses: Array.isArray(data.allowedWarehouses) ? data.allowedWarehouses : [],
   allowedCashIds: Array.isArray(data.allowedCashIds) ? data.allowedCashIds : [],
   allowedBankIds: Array.isArray(data.allowedBankIds) ? data.allowedBankIds : [],
   createdBy: adminEmail || '',
   createdByUid: ownerUid,
   createdAt: firebase.firestore.FieldValue.serverTimestamp(),
   updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
   sessionVersion: 1
  };
  const batch = fs.batch();
  batch.set(fs.collection('tenants').doc(ownerUid).collection('staff').doc(targetUid), staffDoc);
  batch.set(fs.collection('staff_directory').doc(targetUid), {
   uid: targetUid,
   ownerUid,
   email,
   displayName,
   role: 'employee',
   active: staffDoc.active,
   approved: true,
   deleted: false,
   updatedAt: firebase.firestore.FieldValue.serverTimestamp()
  });
  return batch;
 }

 function explainFirestoreRejection(err, actionLabel){
  const code = String(err?.code || '');
  if(code.includes('permission-denied')){
   return `رفض Firestore عملية (${actionLabel}) بسبب قواعد الأمان (permission-denied). لم يتم الحفظ؛ انشر قواعد firestore.rules المرفقة لإصدار V124 وتحقق من سريان اشتراك المدير.`;
  }
  if(isNetworkError(err)){
   return `تعذر الاتصال بـ Firestore أثناء (${actionLabel}). تحقق من الإنترنت وحاول مجدداً؛ لم يتم اعتماد أي تغيير محلي.`;
  }
  return translateAuthError(err);
 }

 window.bahaaFirebaseStaffAdmin = {
  async syncFromCloud(){
   await ensureFirebaseReady();
   const adminUser = assertVerifiedOwnerForAdminOp();
   return await syncAdminStaffFromFirestore(adminUser.uid);
  },

  async createEmployee(data){
   await ensureFirebaseReady();
   const adminUser = assertVerifiedOwnerForAdminOp();
   const ownerUid = adminUser.uid;
   const email = cleanEmail(data.email);

   const serverRes = await callAdminBackend('adminCreateEmployee', { ...data, email }, { allowFallback: true });
   if(serverRes && serverRes.uid){
    return { uid: serverRes.uid, ownerUid: serverRes.ownerUid || ownerUid };
   }

   let authHandle = null;
   try{
    authHandle = await createEmployeeAuthIsolated(email, data.password, data.displayName);
   }catch(err){
    if(err?.code === 'auth/email-already-in-use'){
     throw new Error('هذا البريد الإلكتروني مسجل مسبقاً في Firebase Authentication.');
    }
    throw new Error(translateAuthError(err));
   }

   try{
    const batch = buildFirestoreStaffBatch(ownerUid, adminUser.email, authHandle.uid, { ...data, email });
    await withTimeout(batch.commit(), 12000);
    await authHandle.cleanup();
    return { uid: authHandle.uid, ownerUid };
   }catch(fsErr){
    // فشل حفظ سجل Firestore بعد إنشاء Auth: تنفيذ التراجع الفوري لحذف الحساب اليتيم
    const rolledBack = await authHandle.rollback();
    const baseMsg = explainFirestoreRejection(fsErr, 'حفظ سجل الموظف');
    if(rolledBack){
     throw new Error(baseMsg + ' (تم التراجع الآمن وحذف حساب المصادقة الجديد تلقائياً دون ترك حساب يتيم).');
    }
    const pendingErr = new Error('أُنشئ حساب المصادقة (UID: ' + authHandle.uid + ') لكن فشل حفظ سجل الصلاحيات في Firestore: ' + baseMsg);
    pendingErr.pendingAuthUid = authHandle.uid;
    pendingErr.ownerUid = ownerUid;
    throw pendingErr;
   }
  },

  async completeEmployeeLink(data){
   await ensureFirebaseReady();
   const adminUser = assertVerifiedOwnerForAdminOp();
   const ownerUid = adminUser.uid;
   if(!data?.firebaseUid || data.firebaseUid === ownerUid) throw new Error('معرّف الموظف غير صالح لإكمال الربط.');

   const serverRes = await callAdminBackend('adminCreateEmployee', { ...data, retryLinkUid: data.firebaseUid }, { allowFallback: true });
   if(serverRes && serverRes.uid) return { ok: true, uid: serverRes.uid };

   try{
    const batch = buildFirestoreStaffBatch(ownerUid, adminUser.email, data.firebaseUid, data);
    await withTimeout(batch.commit(), 12000);
    return { ok: true, uid: data.firebaseUid };
   }catch(fsErr){
    throw new Error(explainFirestoreRejection(fsErr, 'إكمال ربط الموظف'));
   }
  },

  async updateEmployee(data){
   await ensureFirebaseReady();
   const adminUser = assertVerifiedOwnerForAdminOp();
   const ownerUid = adminUser.uid;
   if(!data?.firebaseUid || data.firebaseUid === ownerUid) throw new Error('لا يمكن تعديل حساب المدير الرئيسي من قائمة الموظفين.');

   const serverRes = await callAdminBackend('adminUpdateEmployee', data, { allowFallback: true });
   if(serverRes) return serverRes;

   try{
    const cleanPerms = (Array.isArray(data.permissions) ? data.permissions : []).filter(k => k !== 'users');
    const cleanActions = {};
    if(data.permActions && typeof data.permActions === 'object'){
     for(const k of cleanPerms){
      if(Array.isArray(data.permActions[k])){
       cleanActions[k] = data.permActions[k].filter(a => a === 'add' || a === 'edit' || a === 'delete');
      }
     }
    }
    const patch = {
     uid: data.firebaseUid,
     ownerUid,
     role: 'employee',
     displayName: String(data.displayName || '').trim(),
     jobTitle: String(data.jobTitle || '').trim(),
     active: data.active !== false,
     approved: true,
     deleted: false,
     permissions: cleanPerms,
     permActions: cleanActions,
     permWarehouses: data.permWarehouses || {},
     allowedWarehouses: Array.isArray(data.allowedWarehouses) ? data.allowedWarehouses : [],
     allowedCashIds: Array.isArray(data.allowedCashIds) ? data.allowedCashIds : [],
     allowedBankIds: Array.isArray(data.allowedBankIds) ? data.allowedBankIds : [],
     updatedBy: adminUser.email || '',
     updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
     sessionVersion: firebase.firestore.FieldValue.increment(1)
    };
    const batch = fs.batch();
    batch.set(fs.collection('tenants').doc(ownerUid).collection('staff').doc(data.firebaseUid), patch, { merge: true });
    batch.set(fs.collection('staff_directory').doc(data.firebaseUid), {
     uid: data.firebaseUid,
     ownerUid,
     displayName: patch.displayName,
     active: patch.active,
     updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
    await withTimeout(batch.commit(), 12000);
    return { ok: true };
   }catch(err){
    throw new Error(explainFirestoreRejection(err, 'تحديث الصلاحيات'));
   }
  },

  async setEmployeeStatus(targetUid, active){
   await ensureFirebaseReady();
   const adminUser = assertVerifiedOwnerForAdminOp();
   const ownerUid = adminUser.uid;
   if(!targetUid || targetUid === ownerUid) throw new Error('لا يمكن إيقاف المدير الرئيسي.');

   const serverRes = await callAdminBackend('adminSetEmployeeStatus', { firebaseUid: targetUid, active: !!active }, { allowFallback: true });
   if(serverRes) return serverRes;

   try{
    const batch = fs.batch();
    batch.set(fs.collection('tenants').doc(ownerUid).collection('staff').doc(targetUid), {
     uid: targetUid,
     ownerUid,
     role: 'employee',
     active: !!active,
     disabledAt: active ? null : firebase.firestore.FieldValue.serverTimestamp(),
     sessionVersion: firebase.firestore.FieldValue.increment(1),
     updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
    batch.set(fs.collection('staff_directory').doc(targetUid), {
     uid: targetUid,
     ownerUid,
     active: !!active,
     updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
    await withTimeout(batch.commit(), 12000);
    return { ok: true };
   }catch(err){
    throw new Error(explainFirestoreRejection(err, active ? 'تفعيل الموظف' : 'إيقاف الموظف'));
   }
  },

  async changeEmployeeEmail(targetUid, newEmail){
   await ensureFirebaseReady();
   assertVerifiedOwnerForAdminOp();
   const clean = cleanEmail(newEmail);
   const serverRes = await callAdminBackend('adminChangeEmployeeEmail', { firebaseUid: targetUid, newEmail: clean });
   if(serverRes) return serverRes;
   throw new Error('تغيير بريد موظف آخر مع الحفاظ على نفس UID يتطلب نشر Cloud Functions (functions/index.js) وإدخال رابطها من زر «ربط Cloud Functions». لم يتم تنفيذ أي تغيير محلي.');
  },

  async setEmployeePassword(targetUid, newPassword, confirmPassword){
   await ensureFirebaseReady();
   const adminUser = assertVerifiedOwnerForAdminOp();
   if(!targetUid || targetUid === adminUser.uid) throw new Error('لا يمكن تغيير كلمة مرور المدير الرئيسي من هذه النافذة.');
   const pw = String(newPassword || '');
   const cf = String(confirmPassword !== undefined ? confirmPassword : pw);
   if(pw.length < 6) throw new Error('كلمة المرور الجديدة يجب ألا تقل عن 6 أحرف.');
   if(pw !== cf) throw new Error('كلمتا المرور غير متطابقتين.');
   const serverRes = await callAdminBackend('adminSetEmployeePassword', { firebaseUid: targetUid, newPassword: pw, confirmPassword: cf });
   if(serverRes) return serverRes;
   throw new Error('تغيير كلمة مرور موظف مباشرة من داخل النظام يتطلب نشر Cloud Functions (functions/index.js) وربط رابطها من زر «ربط Cloud Functions». يمكنك بدلاً من ذلك إرسال رابط إعادة تعيين كلمة المرور عبر بريد Firebase.');
  },

  async sendPasswordReset(email){
   if(navigator.onLine === false) throw new Error('يلزم الاتصال بالإنترنت لإرسال رابط إعادة تعيين كلمة المرور.');
   await ensureFirebaseReady();
   assertVerifiedOwnerForAdminOp();
   await withTimeout(auth.sendPasswordResetEmail(cleanEmail(email)), 12000);
   return { ok: true };
  },

  async fetchEmployeeActivity(targetUid, maxLimit=80){
   await ensureFirebaseReady();
   const adminUser = assertVerifiedOwnerForAdminOp();
   const ownerUid = adminUser.uid;
   if(!fs || !targetUid) return [];
   const colRef = fs.collection('tenants').doc(ownerUid).collection('activity_logs');
   try{
    const qSnap = await withTimeout(colRef.where('actorUid', '==', targetUid).orderBy('createdAt', 'desc').limit(maxLimit).get({ source: 'server' }), 10000);
    const out = [];
    qSnap.forEach(d => {
     const data = d.data() || {};
     out.push({ id: d.id, ...data, createdAtIso: data.createdAtIso || tsToIsoSafe(data.createdAt) });
    });
    return out;
   }catch(err){
    // Fallback without composite index: fetch recent logs then filter client-side
    const msg = String(err?.message || '').toLowerCase();
    if(String(err?.code || '').includes('failed-precondition') || msg.includes('index')){
     const snap = await withTimeout(colRef.orderBy('createdAt', 'desc').limit(Math.max(maxLimit * 3, 200)).get({ source: 'server' }), 10000);
     const out = [];
     snap.forEach(d => {
      const data = d.data() || {};
      if(data.actorUid === targetUid || data.targetUid === targetUid){
       out.push({ id: d.id, ...data, createdAtIso: data.createdAtIso || tsToIsoSafe(data.createdAt) });
      }
     });
     return out.slice(0, maxLimit);
    }
    throw new Error(explainFirestoreRejection(err, 'قراءة سجل عمليات الموظف'));
   }
  },

  async writeActivityLog(entry){
   try{
    if(!fs || !auth?.currentUser || navigator.onLine === false) return false;
    const sess = typeof window.currentSession === 'function' ? window.currentSession() : null;
    const ownerUid = String(entry?.ownerUid || sess?.ownerUid || (sess?.role === 'admin' ? auth.currentUser.uid : '') || '').trim();
    if(!ownerUid) return false;
    const allowedActions = ['view', 'add', 'edit', 'delete', 'status', 'login', 'security'];
    const act = allowedActions.includes(entry?.action) ? entry.action : 'add';
    const docData = {
     ownerUid,
     actorUid: auth.currentUser.uid,
     actorEmail: cleanEmail(auth.currentUser.email || sess?.email || '').slice(0, 254),
     actorName: String(entry?.actorName || sess?.displayName || sess?.email || 'مستخدم').slice(0, 160),
     actorRole: String(entry?.actorRole || (sess?.role === 'admin' ? 'المدير' : 'موظف')).slice(0, 40),
     opType: String(entry?.opType || 'operation').slice(0, 64),
     action: act,
     summary: String(entry?.summary || entry?.opType || 'عملية').slice(0, 500),
     createdAtIso: new Date().toISOString().slice(0, 40),
     createdAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    if(entry?.refNo) docData.refNo = String(entry.refNo).slice(0, 80);
    if(entry?.module) docData.module = String(entry.module).slice(0, 40);
    if(entry?.targetUid) docData.targetUid = String(entry.targetUid).slice(0, 128);
    if(typeof entry?.amount === 'number' && Number.isFinite(entry.amount)) docData.amount = entry.amount;
    await fs.collection('tenants').doc(ownerUid).collection('activity_logs').add(docData);
    return true;
   }catch(e){
    if(!isNetworkError(e)) console.warn('Activity log write skipped:', e?.message || e);
    return false;
   }
  },

  async deleteEmployee(targetUid){
   await ensureFirebaseReady();
   const adminUser = assertVerifiedOwnerForAdminOp();
   const ownerUid = adminUser.uid;
   if(!targetUid || targetUid === ownerUid) throw new Error('لا يمكن حذف المدير الرئيسي.');

   const serverRes = await callAdminBackend('adminDeleteEmployee', { firebaseUid: targetUid }, { allowFallback: true });
   if(serverRes) return serverRes;

   try{
    const batch = fs.batch();
    batch.set(fs.collection('tenants').doc(ownerUid).collection('staff').doc(targetUid), {
     uid: targetUid,
     ownerUid,
     role: 'employee',
     active: false,
     approved: false,
     deleted: true,
     permissions: [],
     permActions: {},
     deletedAt: firebase.firestore.FieldValue.serverTimestamp(),
     updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
     sessionVersion: firebase.firestore.FieldValue.increment(1)
    }, { merge: true });
    batch.set(fs.collection('staff_directory').doc(targetUid), {
     uid: targetUid,
     ownerUid,
     active: false,
     approved: false,
     deleted: true,
     updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
    await withTimeout(batch.commit(), 12000);
    return { ok: true };
   }catch(err){
    throw new Error(explainFirestoreRejection(err, 'حذف الموظف'));
   }
  }
 };

 function isOwnerLicenseObjectActive(ownerLic, nowMs){
  if(!ownerLic || typeof ownerLic !== 'object') return false;
  if(ownerLic.status === 'suspended' || ownerLic.plan === 'trial' || ownerLic.plan === 'none') return false;
  if(ownerLic.plan === 'lifetime') return true;
  const expMs = ownerLic.expiresAt?.toMillis ? ownerLic.expiresAt.toMillis() : (typeof ownerLic.expiresMs === 'number' ? ownerLic.expiresMs : 0);
  return !!(expMs && nowMs < expMs);
 }

 // التحقق السحابي الصارم من الموظف: لا يُستخدم db.users أو LocalStorage بديلاً أبداً
 async function resolveEmployeeLoginOrNull(user){
  await ensureFirebaseReady();
  let dirSnap = null;
  try{
   dirSnap = await withTimeout(fs.collection('staff_directory').doc(user.uid).get({ source: 'server' }), 10000);
  }catch(err){
   if(String(err?.code || '').includes('permission-denied')) throw new Error('FIRESTORE_VERIFY_FAILED');
   throw err;
  }

  // إذا لم يكن في staff_directory فهذا الحساب ليس موظفاً (يتبع مسار فحص ترخيص المدير)
  if(!dirSnap || !dirSnap.exists){
   return null;
  }

  const dirData = dirSnap.data() || {};
  if(dirData.deleted === true || dirData.active === false){
   throw new Error('ACCOUNT_DISABLED');
  }
  if(dirData.approved === false){
   throw new Error('STAFF_UNAPPROVED');
  }
  const ownerUid = String(dirData.ownerUid || '').trim();
  if(!ownerUid || ownerUid === user.uid){
   throw new Error('STAFF_UNAPPROVED');
  }

  const staffRef = fs.collection('tenants').doc(ownerUid).collection('staff').doc(user.uid);
  let staffSnap = null;
  try{
   staffSnap = await withTimeout(staffRef.get({ source: 'server' }), 10000);
  }catch(err){
   if(String(err?.code || '').includes('permission-denied')) throw new Error('FIRESTORE_VERIFY_FAILED');
   throw err;
  }

  if(!staffSnap || !staffSnap.exists) throw new Error('STAFF_UNAPPROVED');
  const staffData = staffSnap.data() || {};

  // التحقق من تطابق UID وownerUid والبريد الإلكتروني والحالة والصلاحيات
  if(staffData.uid !== user.uid || staffData.ownerUid !== ownerUid || staffData.role !== 'employee'){
   throw new Error('STAFF_UNAPPROVED');
  }
  if(staffData.email && user.email && cleanEmail(staffData.email) !== cleanEmail(user.email)){
   throw new Error('STAFF_EMAIL_MISMATCH');
  }
  if(staffData.deleted === true || staffData.active === false) throw new Error('ACCOUNT_DISABLED');
  if(staffData.approved === false) throw new Error('STAFF_UNAPPROVED');
  const cleanPerms = (Array.isArray(staffData.permissions) ? staffData.permissions : []).filter(k => k !== 'users');
  if(!cleanPerms.length) throw new Error('STAFF_NO_PERMS');

  // التحقق الصارم من سريان اشتراك المدير الرئيسي من Firestore مباشرة
  const nowMs = await getServerNowMs(user.uid);
  const ownerLicRef = fs.collection('licenses').doc(ownerUid);
  let ownerLicSnap = null;
  try{
   ownerLicSnap = await withTimeout(ownerLicRef.get({ source: 'server' }), 10000);
  }catch(err){
   if(String(err?.code || '').includes('permission-denied')) throw new Error('OWNER_LICENSE_INACTIVE');
   throw err;
  }
  const ownerLic = ownerLicSnap && ownerLicSnap.exists ? ownerLicSnap.data() : null;
  if(!isOwnerLicenseObjectActive(ownerLic, nowMs)){
   throw new Error('OWNER_LICENSE_INACTIVE');
  }

  const applyCloudStaffSession = (sData) => {
   const safePerms = (Array.isArray(sData.permissions) ? sData.permissions : []).filter(k => k !== 'users');
   const verifiedObj = {
    role: 'employee',
    isPrimaryAdmin: false,
    id: user.uid,
    firebaseUid: user.uid,
    ownerUid,
    email: cleanEmail(user.email || sData.email || ''),
    displayName: String(sData.displayName || user.displayName || user.email || 'موظف'),
    jobTitle: String(sData.jobTitle || ''),
    active: true,
    approved: true,
    sessionVersion: Number(sData.sessionVersion || 1),
    permissions: safePerms,
    permActions: sData.permActions || {},
    permWarehouses: sData.permWarehouses || {},
    allowedWarehouses: Array.isArray(sData.allowedWarehouses) ? sData.allowedWarehouses : [],
    allowedCashIds: Array.isArray(sData.allowedCashIds) ? sData.allowedCashIds : [],
    allowedBankIds: Array.isArray(sData.allowedBankIds) ? sData.allowedBankIds : []
   };
   applySealedSession(verifiedObj);
  };

  applyCloudStaffSession(staffData);
  const empDisplayName = String(staffData.displayName || user.displayName || user.email || 'موظف');
  if(window.__bahaaCloudDbSync){
   window.__bahaaCloudDbSync.connect(fs, { ownerUid, isAdmin: false, actorUid: user.uid, actorEmail: user.email || '', actorName: empDisplayName, actorRole: 'موظف' }).catch(() => {});
  }
  // تسجيل آخر وقت دخول للموظف (دون منع الدخول إذا لم تُنشر القواعد المحدّثة بعد)
  try{
   const nowTsMs = Date.now();
   const loginBatch = fs.batch();
   loginBatch.set(staffRef, {
    lastLoginAt: firebase.firestore.FieldValue.serverTimestamp(),
    lastLoginAtMs: nowTsMs,
    lastLoginDeviceId: getDeviceId()
   }, { merge: true });
   loginBatch.set(fs.collection('staff_directory').doc(user.uid), {
    lastLoginAt: firebase.firestore.FieldValue.serverTimestamp(),
    lastLoginAtMs: nowTsMs,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
   }, { merge: true });
   loginBatch.commit().catch(() => {});
   if(window.bahaaFirebaseStaffAdmin?.writeActivityLog){
    window.bahaaFirebaseStaffAdmin.writeActivityLog({
     ownerUid,
     opType: 'employee_login',
     action: 'login',
     module: 'auth',
     actorName: empDisplayName,
     actorRole: 'موظف',
     targetUid: user.uid,
     summary: `تسجيل دخول الموظف "${empDisplayName}" بنجاح`
    }).catch(() => {});
   }
  }catch{}

  // مراقبة لحظية لسجل الموظف واشتراك المدير الرئيسي معاً
  stopStaffRealtimeListener();
  const forceRevokeEmployee = async (msg) => {
   stopStaffRealtimeListener();
   clearSignedStaffCache();
   applySealedSession(null);
   setAppLocked(true);
   try{ await auth.signOut(); }catch{}
   showFirebaseLoginModal(msg);
  };

  try{
   staffRealtimeUnsub = staffRef.onSnapshot(async (liveSnap) => {
    const live = liveSnap.exists ? liveSnap.data() : null;
    if(!live || live.deleted === true || live.active === false || live.approved === false || live.uid !== user.uid || live.ownerUid !== ownerUid || live.role !== 'employee'){
     await forceRevokeEmployee('⛔ تم إيقاف أو حذف حسابك من قِبل المدير.');
     return;
    }
    const livePerms = (Array.isArray(live.permissions) ? live.permissions : []).filter(k => k !== 'users');
    if(!livePerms.length){
     await forceRevokeEmployee('⛔ تم سحب جميع صلاحياتك من قِبل المدير.');
     return;
    }
    applyCloudStaffSession(live);
    refreshAppAfterSessionUnlock();
   }, (snapErr) => {
    if(isNetworkError(snapErr)) return;
    forceRevokeEmployee('⛔ تعذر استمرار التحقق من صلاحياتك في Firebase. أعد تسجيل الدخول.');
   });
  }catch{}

  try{
   employeeOwnerLicUnsub = ownerLicRef.onSnapshot(async (licSnap) => {
    const liveLic = licSnap.exists ? licSnap.data() : null;
    if(!isOwnerLicenseObjectActive(liveLic, estimatedServerNowMs())){
     await forceRevokeEmployee('⛔ انتهت صلاحية اشتراك المدير الرئيسي أو تم إيقافه.');
    }
   }, () => {});
  }catch{}

  // حفظ نسخة موثّقة محلياً في IndexedDB وlocalStorage لتمكين الموظف المعتمد من العمل دون إنترنت
  const empSaved = saveSignedLicenseCache(
   {
    ...ownerLic,
    uid: user.uid,
    email: cleanEmail(user.email || staffData.email || ''),
    deviceId: getDeviceId()
   },
   {
    role: 'employee',
    ownerUid,
    displayName: String(staffData.displayName || user.displayName || user.email || 'موظف'),
    jobTitle: String(staffData.jobTitle || ''),
    sessionVersion: Number(staffData.sessionVersion || 1),
    permissions: cleanPerms,
    permActions: staffData.permActions || {},
    permWarehouses: staffData.permWarehouses || {},
    allowedWarehouses: Array.isArray(staffData.allowedWarehouses) ? staffData.allowedWarehouses : [],
    allowedCashIds: Array.isArray(staffData.allowedCashIds) ? staffData.allowedCashIds : [],
    allowedBankIds: Array.isArray(staffData.allowedBankIds) ? staffData.allowedBankIds : [],
    expiredLocked: false
   }
  );
  currentLicense = empSaved || ownerLic;
  scheduleExpirationLock(currentLicense);
  return { ok: true, isEmployee: true, ownerLicense: currentLicense };
 }

 function isExplicitLogoutMarked(){
  try{ return localStorage.getItem(LIC_EXPLICIT_LOGOUT_KEY) === '1'; }catch{ return false; }
 }

 // التحقق المحلي الموثّق في IndexedDB + LocalStorage عند انقطاع الإنترنت
 async function evaluateOfflineFallbackForUser(showScreenIfMissing=true){
  if(isExplicitLogoutMarked()){
   applySealedSession(null);
   setAppLocked(true);
   if(showScreenIfMissing) showOfflineRequiredModal('تم تسجيل الخروج. يرجى الاتصال بالإنترنت لتسجيل الدخول.');
   return false;
  }

  const cached = await readReconciledSignedLicenseVault();
  if(cached.state === 'ok' && cached.data){
   const nowMs = estimatedServerNowMs();
   const evalRes = evaluateLicenseData(cached.data, nowMs);
   if(evalRes.ok && restoreSessionFromOfflineRecord(cached.data)){
    currentLicense = evalRes.license;
    deactivateTrialForPaidLicense();
    unlockApp();
    refreshAppAfterSessionUnlock();
    scheduleExpirationLock(currentLicense);
    if(typeof window.renderContactLicensePanel === 'function') window.renderContactLicensePanel();
    return true;
   }
   // انتهاء فعلي للاشتراك أو تلاعب بالساعة أو جهاز مختلف (وليس انقطاع إنترنت)
   applySealedSession(null);
   clearTimers();
   setAppLocked(true);
   if(showScreenIfMissing) showRenewModal(evalRes.reason, evalRes.license || cached.data, false);
   return false;
  }

  applySealedSession(null);
  setAppLocked(true);
  if(showScreenIfMissing){
   if(cached.state === 'tampered'){
    showOfflineRequiredModal('⛔ تم اكتشاف تعديل في بيانات الترخيص المحلية على هذا الجهاز. يرجى الاتصال بالإنترنت للتحقق.');
   }else if(cached.state === 'device_mismatch'){
    showOfflineRequiredModal('⛔ بيانات الترخيص المحلية لا تطابق معرّف هذا الجهاز. يُسمح بتفعيل الترخيص على جهاز واحد فقط بموافقة المدير.');
   }else{
    showOfflineRequiredModal('لا يوجد تفعيل محلي محفوظ على هذا الجهاز. يرجى الاتصال بالإنترنت لإتمام التفعيل لأول مرة.');
   }
  }
  return false;
 }

 function trySyncFastLocalUnlock(){
  if(isExplicitLogoutMarked()) return { unlocked: false, state: 'logged_out' };
  const cached = readSignedLicenseCache();
  if(cached.state === 'ok' && cached.data){
   const nowMs = estimatedServerNowMs();
   const evalRes = evaluateLicenseData(cached.data, nowMs);
   if(evalRes.ok && restoreSessionFromOfflineRecord(cached.data)){
    currentLicense = evalRes.license;
    deactivateTrialForPaidLicense();
    unlockApp();
    refreshAppAfterSessionUnlock();
    scheduleExpirationLock(currentLicense);
    if(typeof window.renderContactLicensePanel === 'function') window.renderContactLicensePanel();
    return { unlocked: true, state: 'ok', license: currentLicense };
   }
   return { unlocked: false, state: 'invalid', evalRes };
  }
  return { unlocked: false, state: cached.state };
 }

 function attachAuthStateListener(){
  if(authListenerAttached || !auth) return;
  authListenerAttached = true;

  auth.onAuthStateChanged(async (user) => {
   currentAuthUser = user || null;
   authInitialResolved = true;
   while(authWaitResolvers.length){
    const fn = authWaitResolvers.shift();
    try{ fn(currentAuthUser); }catch{}
   }

   injectLicenseMenuButton();
   if(navigator.onLine !== false) fetchSiteSettings();
   if(typeof window.renderContactLicensePanel === 'function') window.renderContactLicensePanel();

   if(!user){
    if(window.__bahaaCloudDbSync) window.__bahaaCloudDbSync.disconnect();
    stopStaffRealtimeListener();
    stopFallbackUpdateListener();

    // عند عدم وجود خروج صريح من المستخدم: حافظ على الترخيص المحلي الصالح (عند انقطاع الإنترنت أو بعد إعادة التشغيل)
    if(!isExplicitLogoutMarked()){
     const offlineOk = await evaluateOfflineFallbackForUser(false);
     if(offlineOk) return;
    }

    clearSignedStaffCache();
    applySealedSession(null);
    currentLicense = null;
    if(isTrialSessionActive && checkTrialStatusNow()) return;
    if(document.getElementById('trialExpActivateBtn')) return;
    setAppLocked(true);
    showFirebaseLoginModal();
    return;
   }
   try{ localStorage.removeItem(LIC_EXPLICIT_LOGOUT_KEY); }catch{}
   if(navigator.onLine === false){
    await evaluateOfflineFallbackForUser(true);
    return;
   }
   fetchFallbackSystemUpdate(user);

   try{
    // أولاً: التحقق السحابي هل المستخدم موظف معتمد بـ UID في staff_directory وtenants/{ownerUid}/staff
    if(!pendingOwnerRegistration){
     const staffRes = await resolveEmployeeLoginOrNull(user);
     if(staffRes && staffRes.ok){
      currentLicense = staffRes.ownerLicense || currentLicense;
      deactivateTrialForPaidLicense();
      unlockApp();
      refreshAppAfterSessionUnlock();
      return;
     }
    }
    pendingOwnerRegistration = false;

    // ثانياً: مسار مالك النظام / المدير الرئيسي مع التحقق المباشر من Firestore (متوافق مع خطة Firebase المجانية Spark)
    const res = await verifyUserLicense(user, true);
    if(!res) return;
    if(res.ok){
     clearSignedStaffCache();
     restoreSessionFromOfflineRecord(res.license);
     deactivateTrialForPaidLicense();
     unlockApp();
     refreshAppAfterSessionUnlock();
     if(window.__bahaaCloudDbSync) window.__bahaaCloudDbSync.connect(fs, { ownerUid: user.uid, isAdmin: true, actorUid: user.uid, actorEmail: user.email || '', actorName: user.displayName || user.email || 'المدير', actorRole: 'المدير' }).catch(() => {});
     syncAdminStaffFromFirestore(user.uid).catch(() => {});
     startAdminStaffRealtimeWatch(user.uid);
    }else if(!isTrialSessionActive){
     applySealedSession(null);
     setAppLocked(true);
     showRenewModal(res.reason, res.license, false);
    }
   }catch(err){
    pendingOwnerRegistration = false;

    // ⛔ عند أي خطأ اتصال/شبكة: لا نمسح التفعيل المحلي ولا نقفل النظام إذا كان التفعيل المحلي صالحاً
    if(isNetworkError(err)){
     await evaluateOfflineFallbackForUser(true);
     return;
    }

    stopStaffRealtimeListener();
    clearSignedStaffCache();

    const codeMsgMap = {
     ACCOUNT_DISABLED: '⛔ هذا الحساب موقوف حالياً من قِبل المدير ولا يُسمح له بالدخول. يرجى مراجعة المدير لتفعيل الحساب.',
     STAFF_UNAPPROVED: '⛔ هذا الحساب غير معتمد في قاعدة بيانات الموظفين لدى المدير أو غير مكتمل الربط.',
     STAFF_NO_PERMS: '⛔ لم يتم تحديد أي صلاحيات نشطة لهذا الحساب لدى المدير.',
     STAFF_EMAIL_MISMATCH: '⛔ تعارض في البريد الإلكتروني المرتبط بحساب الموظف. يرجى مراجعة المدير.',
     OWNER_LICENSE_INACTIVE: '⛔ اشتراك المدير الرئيسي (مالك المنشأة) غير نشط أو منتهي الصلاحية.',
     FIRESTORE_VERIFY_FAILED: '⛔ تعذر التحقق من سجل الصلاحيات في Firestore (رفض صلاحيات القراءة). تم منع الدخول للوظائف المحمية.'
    };
    if(codeMsgMap[err?.message]){
     clearSignedLicenseCache();
     applySealedSession(null);
     setAppLocked(true);
     try{ await auth.signOut(); }catch{}
     showFirebaseLoginModal(codeMsgMap[err.message]);
     return;
    }

    const fallbackOk = await evaluateOfflineFallbackForUser(false);
    if(!fallbackOk){
     applySealedSession(null);
     setAppLocked(true);
     showFirebaseLoginModal('⛔ تعذر التحقق السحابي من الحساب: ' + translateAuthError(err));
    }
   }
  });
 }

 let syncOnlineInFlight = false;
 async function syncWhenOnline(){
  if(navigator.onLine === false || syncOnlineInFlight) return;
  syncOnlineInFlight = true;
  try{
   await ensureFirebaseReady();
   const user = await waitForAuthUser(6000);
   if(!user){
    if(isTrialSessionActive && checkTrialStatusNow()) return;
    if(!isLicenseLocked && currentLicense) return;
    if(isLicenseLocked && !document.getElementById('licAuthForm') && !document.getElementById('trialExpActivateBtn')){
     const offlineOk = await evaluateOfflineFallbackForUser(false);
     if(!offlineOk) showFirebaseLoginModal();
    }
    return;
   }
   fetchSiteSettings();
   fetchFallbackSystemUpdate(user);
   try{
    const staffRes = await resolveEmployeeLoginOrNull(user);
    if(staffRes && staffRes.ok){
     deactivateTrialForPaidLicense();
     unlockApp();
     refreshAppAfterSessionUnlock();
     return;
    }
   }catch(err){
    if(isNetworkError(err)) return;
    stopStaffRealtimeListener();
    clearSignedLicenseCache();
    clearSignedStaffCache();
    applySealedSession(null);
    setAppLocked(true);
    try{ await auth.signOut(); }catch{}
    showFirebaseLoginModal(err?.message === 'ACCOUNT_DISABLED'
     ? '⛔ هذا الحساب موقوف حالياً من قِبل المدير ولا يُسمح له بالدخول. يرجى مراجعة المدير لتفعيل الحساب.'
     : '⛔ تعذر التحقق من صلاحية الحساب أو اشتراك المنشأة في Firebase.');
    return;
   }
   const res = await verifyUserLicense(user, true);
   if(!res) return;
   if(res.ok){
    restoreSessionFromOfflineRecord(res.license);
    deactivateTrialForPaidLicense();
    unlockApp();
    refreshAppAfterSessionUnlock();
    if(window.__bahaaCloudDbSync) window.__bahaaCloudDbSync.connect(fs, { ownerUid: user.uid, isAdmin: true, actorUid: user.uid, actorEmail: user.email || '', actorName: user.displayName || user.email || 'المدير', actorRole: 'المدير' }).catch(() => {});
    syncAdminStaffFromFirestore(user.uid).catch(() => {});
    startAdminStaffRealtimeWatch(user.uid);
   }else if(!isTrialSessionActive){
    applySealedSession(null);
    setAppLocked(true);
    showRenewModal(res.reason, res.license, false);
   }
  }catch(e){
   if(!isNetworkError(e)) console.warn('Online license sync warning:', e);
  }finally{
   syncOnlineInFlight = false;
  }
 }

 function checkLocalLicenseNow(){
  if(isTrialSessionActive) return checkTrialStatusNow();
  if(currentLicense && currentLicense.plan !== 'lifetime'){
   if(currentLicense.expiresMs && estimatedServerNowMs() >= currentLicense.expiresMs){
    applySealedSession(null);
    lockOnExpiry();
    return false;
   }
  }
  return true;
 }

 document.addEventListener('visibilitychange', () => {
  if(document.visibilityState === 'visible'){
   if(checkLocalLicenseNow() && navigator.onLine !== false) syncWhenOnline();
  }
 });

 window.addEventListener('focus', () => { checkLocalLicenseNow(); });
 window.addEventListener('pageshow', () => { checkLocalLicenseNow(); });
 window.addEventListener('online', () => { if(window.__bahaaCloudDbSync) window.__bahaaCloudDbSync.flushNow(); syncWhenOnline(); });

 // ============ التشغيل الآمن V124: العمل الكامل دون إنترنت + المزامنة المباشرة مع Firestore (خطة Firebase المجانية) ============
 function bootstrapLicenseGate(){
  loadTimeGuard();
  injectLicenseMenuButton();
  startDomGuard();
  startWatermarkTicker();
  clearSignedStaffCache();
  applySealedSession(null);

  // 1) فتح فوري من النسخة المحلية المحفوظة (دون أي تأخير أو شاشة قفل عند انقطاع الإنترنت)
  const fastLocal = trySyncFastLocalUnlock();

  if(!fastLocal.unlocked){
   const lsTrial = readTrialFromLocalStorage();
   if(lsTrial.state === 'ok' && lsTrial.data && lsTrial.data.active && isTrialValidRecord(lsTrial.data)){
    currentTrialRecord = lsTrial.data;
    enterTrialMode(lsTrial.data);
    refreshAppAfterSessionUnlock();
    loadReconciledTrial().then((recRes) => {
     if(recRes.state === 'tampered' || (recRes.data && (recRes.data.expired || getEffectiveTrialNowMs(recRes.data) >= recRes.data.trialExpiresAt))){
      showTrialExpiredModal();
     }
    });
   }else{
    setAppLocked(true);
    if(fastLocal.state === 'invalid' && fastLocal.evalRes){
     showRenewModal(fastLocal.evalRes.reason, fastLocal.evalRes.license, false);
    }else{
     showVerifyingModal();
    }
   }
  }

  // 2) التحقق الكامل من IndexedDB (يستعيد التفعيل بعد إغلاق التطبيق أو إعادة تشغيل الجهاز دون إنترنت)
  (async () => {
   const idbOk = await evaluateOfflineFallbackForUser(false);
   if(!idbOk && !isTrialSessionActive){
    if(navigator.onLine === false){
     await evaluateOfflineFallbackForUser(true);
    }
   }

   // 3) عند توفر الإنترنت: مزامنة تلقائية صامتة مع Firestore دون المساس بالتفعيل المحلي عند فشل الاتصال
   if(navigator.onLine !== false){
    ensureFirebaseReady().then(() => {
     fetchSiteSettings();
     syncWhenOnline();
    }).catch(async () => {
     if(isTrialSessionActive) return;
     if(!isLicenseLocked && currentLicense) return;
     if(!document.getElementById('licRedeemForm') && !document.getElementById('licAuthForm') && !document.getElementById('trialExpActivateBtn')){
      await evaluateOfflineFallbackForUser(true);
     }
    });
   }
  })();
 }

 bootstrapLicenseGate();

}
