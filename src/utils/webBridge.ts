export function openExternalSafeUrl(url: string): boolean {
  const safeUrl = String(url || '').trim();
  if (!safeUrl) return false;
  try {
    const a = document.createElement('a');
    a.href = safeUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try {
        a.remove();
      } catch {
        // ignore cleanup error
      }
    }, 200);
    return true;
  } catch {
    try {
      window.location.href = safeUrl;
      return true;
    } catch {
      return false;
    }
  }
}

export function printHtmlInFrame(htmlDoc: string, onFallbackNotice?: (msg: string) => void): void {
  try {
    const existing = document.getElementById('bahaaHiddenPrintFrame');
    if (existing) existing.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'bahaaHiddenPrintFrame';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    document.body.appendChild(iframe);

    const frameDoc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!frameDoc) {
      iframe.remove();
      onFallbackNotice?.('تعذر تجهيز إطار الطباعة في هذا المتصفح');
      return;
    }

    frameDoc.open();
    frameDoc.write(htmlDoc);
    frameDoc.close();

    const triggerPrint = () => {
      try {
        frameDoc.querySelectorAll('.actor-tag').forEach((el) => {
          const td = el.closest('td');
          if (td) td.remove();
          else el.remove();
        });
        frameDoc.querySelectorAll('table').forEach((t) => {
          const rows = [...t.rows];
          if (!rows.length) return;
          const heads = [...rows[0].cells];
          const idx = heads.findIndex((c) =>
            /المستخدم|الموظف المسؤول|أُنشئت بواسطة|انشئت بواسطة/.test(c.textContent || ''),
          );
          if (idx >= 0) {
            rows.forEach((r) => {
              if (r.cells[idx]) r.deleteCell(idx);
            });
          }
        });
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        onFallbackNotice?.('تعذر تشغيل نافذة الطباعة التلقائية');
      } finally {
        setTimeout(() => {
          try {
            iframe.remove();
          } catch {
            // ignore
          }
        }, 60000);
      }
    };

    if (frameDoc.readyState === 'complete') {
      setTimeout(triggerPrint, 120);
    } else {
      iframe.onload = () => setTimeout(triggerPrint, 120);
    }
  } catch {
    onFallbackNotice?.('تعذر طباعة المستند');
  }
}
