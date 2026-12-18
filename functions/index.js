'use strict';

const admin = require('firebase-admin');
const { onRequest } = require('firebase-functions/v2/https');
const { FieldValue } = require('firebase-admin/firestore');

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();
const auth = admin.auth();

const ALLOWED_PERMISSIONS = new Set([
  'home', 'sales', 'quicksale', 'purchases', 'returns',
  'inventory', 'whtransfers', 'coding', 'customers', 'suppliers',
  'treasury', 'transfers', 'cash', 'statements', 'aging',
  'expenses', 'journals', 'accounts', 'reports', 'profitloss', 'settings'
]);
const ALLOWED_ACTIONS = new Set(['add', 'edit', 'delete']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function isAllowedOrigin(origin) {
  if (!origin) return false;
  const envAllowed = String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (envAllowed.includes(origin)) return true;
  try {
    const u = new URL(origin);
    const host = u.hostname.toLowerCase();
    return (
      host === 'bahaasoftpro.web.app' ||
      host === 'bahaasoftpro.firebaseapp.com' ||
      host.endsWith('.github.io') ||
      host.endsWith('.run.app') ||
      host === 'localhost' ||
      host === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

function applyCors(req, res) {
  const origin = String(req.headers.origin || '');
  if (origin && isAllowedOrigin(origin)) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Vary', 'Origin');
  }
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.set('Access-Control-Max-Age', '3600');
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return true;
  }
  return false;
}

function cleanEmail(val) {
  return String(val || '').trim().toLowerCase();
}

function sanitizePermissionsPayload(input) {
  const rawPerms = Array.isArray(input.permissions) ? input.permissions : [];
  const permissions = [...new Set(rawPerms.map((k) => String(k || '').trim()).filter((k) => ALLOWED_PERMISSIONS.has(k)))];

  const permActions = {};
  if (input.permActions && typeof input.permActions === 'object') {
    for (const k of permissions) {
      const arr = Array.isArray(input.permActions[k]) ? input.permActions[k] : [];
      permActions[k] = [...new Set(arr.filter((a) => ALLOWED_ACTIONS.has(a)))];
    }
  }

  const permWarehouses = {};
  if (input.permWarehouses && typeof input.permWarehouses === 'object') {
    for (const k of permissions) {
      const v = input.permWarehouses[k];
      if (typeof v === 'string' && v.trim() && v.length <= 100) {
        permWarehouses[k] = v.trim();
      }
    }
  }

  const cleanIds = (arr) =>
    Array.isArray(arr)
      ? [...new Set(arr.map((x) => String(x || '').trim()).filter((x) => x && x.length <= 100))].slice(0, 100)
      : [];

  return {
    permissions,
    permActions,
    permWarehouses,
    allowedWarehouses: cleanIds(input.allowedWarehouses),
    allowedCashIds: cleanIds(input.allowedCashIds),
    allowedBankIds: cleanIds(input.allowedBankIds)
  };
}

function isOwnerLicenseActiveData(data) {
  if (!data || typeof data !== 'object') return false;
  if (data.status !== 'active') return false;
  if (!['monthly', 'yearly', 'annual', 'lifetime'].includes(data.plan)) return false;
  if (data.plan === 'lifetime') return true;
  const expMs = data.expiresAt && typeof data.expiresAt.toMillis === 'function'
    ? data.expiresAt.toMillis()
    : Number(data.expiresMs || 0);
  return expMs > Date.now();
}

async function verifyAuthorizedOwner(req) {
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) {
    const err = new Error('غير مصرح: رمز المصادقة مفقود.');
    err.status = 401;
    throw err;
  }
  const idToken = authHeader.slice(7).trim();
  let decoded;
  try {
    decoded = await auth.verifyIdToken(idToken, true);
  } catch {
    const err = new Error('جلسة المدير غير صالحة أو منتهية. يرجى إعادة تسجيل الدخول.');
    err.status = 401;
    throw err;
  }

  const ownerUid = decoded.uid;

  // Reject employees strictly: employees may NEVER call administrative endpoints
  const empDirSnap = await db.collection('staff_directory').doc(ownerUid).get();
  if (empDirSnap.exists && empDirSnap.data()?.deleted !== true) {
    const err = new Error('عملية مرفوضة: حساب الموظف لا يملك صلاحية إدارة المستخدمين.');
    err.status = 403;
    throw err;
  }

  // Verify active facility license for the owner
  const licSnap = await db.collection('licenses').doc(ownerUid).get();
  if (!licSnap.exists || !isOwnerLicenseActiveData(licSnap.data())) {
    const err = new Error('اشتراك المنشأة غير نشط أو منتهي الصلاحية.');
    err.status = 403;
    throw err;
  }

  return {
    ownerUid,
    ownerEmail: cleanEmail(decoded.email || ''),
    ownerName: String(decoded.name || decoded.email || 'المدير الرئيسي').slice(0, 160)
  };
}

async function verifyStaffBelongsToOwner(ownerUid, targetUid) {
  if (!targetUid || typeof targetUid !== 'string' || targetUid === ownerUid) {
    const err = new Error('معرّف الموظف غير صالح.');
    err.status = 400;
    throw err;
  }
  const staffRef = db.collection('tenants').doc(ownerUid).collection('staff').doc(targetUid);
  const staffSnap = await staffRef.get();
  if (!staffSnap.exists || staffSnap.data()?.ownerUid !== ownerUid) {
    const err = new Error('لم يتم العثور على الموظف داخل هذه المنشأة.');
    err.status = 404;
    throw err;
  }
  return { staffRef, staffData: staffSnap.data() };
}

function addActivityLogToBatch(batch, owner, payload) {
  const logRef = db.collection('tenants').doc(owner.ownerUid).collection('activity_logs').doc();
  batch.set(logRef, {
    id: logRef.id,
    ownerUid: owner.ownerUid,
    refNo: String(payload.refNo || '').slice(0, 80),
    opType: String(payload.opType || 'staff_admin').slice(0, 64),
    module: 'users',
    action: payload.action || 'edit',
    actorUid: owner.ownerUid,
    actorName: owner.ownerName,
    actorEmail: owner.ownerEmail,
    actorRole: 'المدير',
    targetUid: String(payload.targetUid || '').slice(0, 128),
    summary: String(payload.summary || '').slice(0, 500),
    createdAtIso: new Date().toISOString(),
    createdAt: FieldValue.serverTimestamp()
  });
}

function wrapAdminEndpoint(handler) {
  return onRequest({ region: 'us-central1', cors: false }, async (req, res) => {
    if (applyCors(req, res)) return;
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method Not Allowed' });
      return;
    }
    try {
      const owner = await verifyAuthorizedOwner(req);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await handler(owner, body);
      res.status(200).json(result);
    } catch (err) {
      const status = Number(err.status || 500);
      const payload = { error: err.message || 'خطأ غير متوقع في الخادم الإداري' };
      if (err.details) payload.details = err.details;
      res.status(status).json(payload);
    }
  });
}

// 1) Create Employee (Firebase Auth + Firestore without changing manager session)
exports.adminCreateEmployee = wrapAdminEndpoint(async (owner, body) => {
  const email = cleanEmail(body.email);
  const displayName = String(body.displayName || '').trim().slice(0, 160);
  const jobTitle = String(body.jobTitle || '').trim().slice(0, 120);
  const active = body.active !== false;
  const retryLinkUid = String(body.retryLinkUid || '').trim();
  const perms = sanitizePermissionsPayload(body);

  if (!displayName) {
    const e = new Error('يرجى إدخال اسم الموظف.');
    e.status = 400;
    throw e;
  }
  if (!EMAIL_RE.test(email)) {
    const e = new Error('صيغة البريد الإلكتروني غير صحيحة.');
    e.status = 400;
    throw e;
  }
  if (email === owner.ownerEmail) {
    const e = new Error('لا يمكن استخدام بريد المدير الرئيسي لحساب موظف.');
    e.status = 400;
    throw e;
  }
  if (!perms.permissions.length) {
    const e = new Error('يجب تحديد قسم واحد على الأقل للموظف.');
    e.status = 400;
    throw e;
  }

  let uid = retryLinkUid;
  let createdNewAuth = false;

  if (!uid) {
    const password = String(body.password || '');
    const confirmPassword = body.confirmPassword !== undefined ? String(body.confirmPassword) : password;
    if (password.length < 6) {
      const e = new Error('كلمة المرور يجب ألا تقل عن 6 أحرف.');
      e.status = 400;
      throw e;
    }
    if (password !== confirmPassword) {
      const e = new Error('كلمتا المرور غير متطابقتين.');
      e.status = 400;
      throw e;
    }

    try {
      const userRec = await auth.createUser({
        email,
        password,
        displayName,
        disabled: !active,
        emailVerified: true
      });
      uid = userRec.uid;
      createdNewAuth = true;
    } catch (authErr) {
      const msg = authErr?.code === 'auth/email-already-exists'
        ? 'هذا البريد الإلكتروني مسجل مسبقاً في Firebase Authentication.'
        : (authErr?.message || 'تعذر إنشاء حساب الموظف في Firebase Authentication.');
      const e = new Error(msg);
      e.status = 409;
      throw e;
    }
  }

  if (uid === owner.ownerUid) {
    const e = new Error('معرّف الموظف لا يمكن أن يطابق معرّف المدير.');
    e.status = 400;
    throw e;
  }

  try {
    await auth.setCustomUserClaims(uid, {
      bahaaRole: 'employee',
      ownerUid: owner.ownerUid
    });

    const batch = db.batch();
    const staffRef = db.collection('tenants').doc(owner.ownerUid).collection('staff').doc(uid);
    const dirRef = db.collection('staff_directory').doc(uid);

    batch.set(staffRef, {
      uid,
      ownerUid: owner.ownerUid,
      email,
      displayName,
      jobTitle,
      role: 'employee',
      active,
      approved: true,
      deleted: false,
      ...perms,
      sessionVersion: 1,
      createdBy: owner.ownerEmail,
      createdByUid: owner.ownerUid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });

    batch.set(dirRef, {
      uid,
      ownerUid: owner.ownerUid,
      email,
      displayName,
      role: 'employee',
      active,
      approved: true,
      deleted: false,
      updatedAt: FieldValue.serverTimestamp()
    });

    addActivityLogToBatch(batch, owner, {
      opType: 'staff_create',
      action: 'add',
      targetUid: uid,
      refNo: uid.slice(0, 10),
      summary: `إنشاء حساب الموظف "${displayName}" (${email}) وربطه بالمنشأة`
    });

    await batch.commit();
    return { ok: true, uid, ownerUid: owner.ownerUid };
  } catch (fsErr) {
    if (createdNewAuth) {
      try {
        await auth.deleteUser(uid);
      } catch {
        const e = new Error('أُنشئ حساب Auth لكن تعذر حفظ الصلاحيات في Firestore. أعد إكمال الربط.');
        e.status = 500;
        e.details = { authUid: uid };
        throw e;
      }
    }
    const e = new Error('تعذر حفظ سجل الموظف في Firestore؛ تم التراجع الآمن عن الحساب.');
    e.status = 500;
    throw e;
  }
});

// 2) Update Employee Profile & Granular Permissions
exports.adminUpdateEmployee = wrapAdminEndpoint(async (owner, body) => {
  const targetUid = String(body.firebaseUid || '').trim();
  const { staffRef, staffData } = await verifyStaffBelongsToOwner(owner.ownerUid, targetUid);

  const displayName = String(body.displayName || staffData.displayName || '').trim().slice(0, 160);
  const jobTitle = String(body.jobTitle ?? staffData.jobTitle ?? '').trim().slice(0, 120);
  const active = body.active !== false;
  const perms = sanitizePermissionsPayload(body);

  if (!displayName) {
    const e = new Error('يرجى إدخال اسم الموظف.');
    e.status = 400;
    throw e;
  }
  if (!perms.permissions.length) {
    const e = new Error('يجب تحديد قسم واحد على الأقل للموظف.');
    e.status = 400;
    throw e;
  }

  await auth.updateUser(targetUid, { displayName, disabled: !active });
  if (!active) {
    await auth.revokeRefreshTokens(targetUid);
  }

  const batch = db.batch();
  batch.set(staffRef, {
    uid: targetUid,
    ownerUid: owner.ownerUid,
    role: 'employee',
    displayName,
    jobTitle,
    active,
    approved: true,
    deleted: false,
    ...perms,
    updatedBy: owner.ownerEmail,
    updatedAt: FieldValue.serverTimestamp(),
    sessionVersion: FieldValue.increment(1)
  }, { merge: true });

  batch.set(db.collection('staff_directory').doc(targetUid), {
    uid: targetUid,
    ownerUid: owner.ownerUid,
    displayName,
    active,
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });

  addActivityLogToBatch(batch, owner, {
    opType: 'staff_update',
    action: 'edit',
    targetUid,
    refNo: targetUid.slice(0, 10),
    summary: `تحديث بيانات وصلاحيات الموظف "${displayName}" (${active ? 'نشط' : 'موقوف'})`
  });

  await batch.commit();
  return { ok: true, uid: targetUid };
});

// 3) Toggle Active / Suspended Status + Instant Token Revocation
exports.adminSetEmployeeStatus = wrapAdminEndpoint(async (owner, body) => {
  const targetUid = String(body.firebaseUid || '').trim();
  const active = !!body.active;
  const { staffRef, staffData } = await verifyStaffBelongsToOwner(owner.ownerUid, targetUid);

  await auth.updateUser(targetUid, { disabled: !active });
  if (!active) {
    await auth.revokeRefreshTokens(targetUid);
  }

  const batch = db.batch();
  batch.set(staffRef, {
    uid: targetUid,
    ownerUid: owner.ownerUid,
    role: 'employee',
    active,
    disabledAt: active ? null : FieldValue.serverTimestamp(),
    sessionVersion: FieldValue.increment(1),
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });

  batch.set(db.collection('staff_directory').doc(targetUid), {
    uid: targetUid,
    ownerUid: owner.ownerUid,
    active,
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });

  addActivityLogToBatch(batch, owner, {
    opType: 'staff_status',
    action: 'status',
    targetUid,
    refNo: targetUid.slice(0, 10),
    summary: `${active ? 'إعادة تفعيل' : 'إيقاف'} حساب الموظف "${staffData.displayName || staffData.email}"`
  });

  await batch.commit();
  return { ok: true, uid: targetUid, active };
});

// 4) Securely Change Employee Password (Admin SDK only — never stored in Firestore)
exports.adminSetEmployeePassword = wrapAdminEndpoint(async (owner, body) => {
  const targetUid = String(body.firebaseUid || '').trim();
  const newPassword = String(body.newPassword || '');
  const confirmPassword = body.confirmPassword !== undefined ? String(body.confirmPassword) : newPassword;
  const { staffRef, staffData } = await verifyStaffBelongsToOwner(owner.ownerUid, targetUid);

  if (newPassword.length < 6) {
    const e = new Error('كلمة المرور الجديدة يجب ألا تقل عن 6 أحرف.');
    e.status = 400;
    throw e;
  }
  if (newPassword !== confirmPassword) {
    const e = new Error('كلمتا المرور غير متطابقتين.');
    e.status = 400;
    throw e;
  }

  await auth.updateUser(targetUid, { password: newPassword });
  await auth.revokeRefreshTokens(targetUid);

  const batch = db.batch();
  batch.set(staffRef, {
    sessionVersion: FieldValue.increment(1),
    passwordUpdatedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });

  addActivityLogToBatch(batch, owner, {
    opType: 'staff_password',
    action: 'security',
    targetUid,
    refNo: targetUid.slice(0, 10),
    summary: `تغيير كلمة مرور الموظف "${staffData.displayName || staffData.email}" عبر الخادم الإداري`
  });

  await batch.commit();
  return { ok: true, uid: targetUid };
});

// 5) Change Employee Email Preserving UID
exports.adminChangeEmployeeEmail = wrapAdminEndpoint(async (owner, body) => {
  const targetUid = String(body.firebaseUid || '').trim();
  const newEmail = cleanEmail(body.newEmail);
  const { staffRef, staffData } = await verifyStaffBelongsToOwner(owner.ownerUid, targetUid);

  if (!EMAIL_RE.test(newEmail)) {
    const e = new Error('صيغة البريد الإلكتروني غير صحيحة.');
    e.status = 400;
    throw e;
  }
  if (newEmail === owner.ownerEmail) {
    const e = new Error('لا يمكن استخدام بريد المدير الرئيسي.');
    e.status = 400;
    throw e;
  }

  try {
    await auth.updateUser(targetUid, { email: newEmail, emailVerified: true });
  } catch (authErr) {
    const msg = authErr?.code === 'auth/email-already-exists'
      ? 'هذا البريد الإلكتروني مستخدم لحساب آخر.'
      : (authErr?.message || 'تعذر تحديث البريد الإلكتروني.');
    const e = new Error(msg);
    e.status = 409;
    throw e;
  }

  await auth.revokeRefreshTokens(targetUid);

  const batch = db.batch();
  batch.set(staffRef, {
    email: newEmail,
    updatedAt: FieldValue.serverTimestamp(),
    sessionVersion: FieldValue.increment(1)
  }, { merge: true });

  batch.set(db.collection('staff_directory').doc(targetUid), {
    email: newEmail,
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });

  addActivityLogToBatch(batch, owner, {
    opType: 'staff_email',
    action: 'security',
    targetUid,
    refNo: targetUid.slice(0, 10),
    summary: `تغيير البريد الإلكتروني للموظف "${staffData.displayName || ''}" إلى ${newEmail}`
  });

  await batch.commit();
  return { ok: true, uid: targetUid, email: newEmail };
});

// 6) Soft-Delete Employee (Revokes access immediately while preserving all historical accounting records)
exports.adminDeleteEmployee = wrapAdminEndpoint(async (owner, body) => {
  const targetUid = String(body.firebaseUid || '').trim();
  const { staffRef, staffData } = await verifyStaffBelongsToOwner(owner.ownerUid, targetUid);

  try {
    await auth.updateUser(targetUid, { disabled: true });
    await auth.revokeRefreshTokens(targetUid);
  } catch {}

  const batch = db.batch();
  batch.set(staffRef, {
    uid: targetUid,
    ownerUid: owner.ownerUid,
    role: 'employee',
    active: false,
    approved: false,
    deleted: true,
    permissions: [],
    permActions: {},
    deletedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    sessionVersion: FieldValue.increment(1)
  }, { merge: true });

  batch.set(db.collection('staff_directory').doc(targetUid), {
    uid: targetUid,
    ownerUid: owner.ownerUid,
    active: false,
    approved: false,
    deleted: true,
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });

  addActivityLogToBatch(batch, owner, {
    opType: 'staff_delete',
    action: 'delete',
    targetUid,
    refNo: targetUid.slice(0, 10),
    summary: `تعطيل وحذف حساب الموظف "${staffData.displayName || staffData.email}" مع الحفاظ على سجل عملياته`
  });

  await batch.commit();
  return { ok: true, uid: targetUid };
});
