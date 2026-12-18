# دليل ربط نظام BAHAA SOFT V128 مع GitHub مع بقاء قاعدة بيانات Firebase (`bahaasoftpro`)

تبقى **قاعدة بيانات المستخدمين والصلاحيات والتراخيص والبيانات المحاسبية** على **Firebase (`bahaasoftpro`)** بشكل آمن وموحّد، بينما يتولّى **GitHub** حفظ الكود ونشر الواجهة على **GitHub Pages** ونشر قواعد Firestore والدوال السحابية تلقائياً عبر **GitHub Actions**.

## الخطوة 1: رفع المشروع إلى GitHub
اضغط زر **GitHub** في نافذة AI Studio لربط المشروع بمستودعك على GitHub (فرع `main`).

## الخطوة 2: تفعيل النشر التلقائي لقواعد ودوال Firebase (`bahaasoftpro`)
1. افتح **Firebase Console** → مشروع **`bahaasoftpro`** → **Project settings** → **Service accounts**.
2. اضغط **Generate new private key** لتحميل ملف JSON الخاص بحساب الخدمة *(لا ترفعه داخل الكود أبداً)*.
3. في مستودع GitHub افتح: **Settings → Secrets and variables → Actions → New repository secret**.
4. أضف متغيراً سرياً بالاسم:
   - الاسم: `FIREBASE_SERVICE_ACCOUNT_BAHAASOFTPRO`
   - القيمة: الصق محتوى ملف JSON بالكامل.
5. افتح تبويب **Actions** في GitHub وشغّل سير العمل **Deploy Firebase (bahaasoftpro)**.

بعد نجاحه، ستكون قواعد `firestore.rules` والفهارس والدوال السحابية منشورة على الرابط:
```text
https://us-central1-bahaasoftpro.cloudfunctions.net
```
أدخل هذا الرابط داخل النظام من شاشة **المستخدمين والصلاحيات ← ⚙ ربط Cloud Functions**.

## الخطوة 3: تفعيل استضافة الواجهة على GitHub Pages
1. في مستودع GitHub افتح: **Settings → Pages**.
2. من **Source** اختر **GitHub Actions**.
3. عند أي تحديث على فرع `main` (أو تشغيل **Deploy Web App to GitHub Pages** يدوياً من تبويب **Actions**)، سيتم نشر التطبيق تلقائياً.
4. أضف نطاق GitHub Pages (`<username>.github.io`) داخل **Firebase Console → Authentication → Settings → Authorized domains** ليعمل تسجيل الدخول بشكل كامل.
