export function buildForeignObjectSvg(xhtmlBody, { width = 1200, height = 1600 } = {}) {
  const w = Math.max(100, Math.round(Number(width) || 1200));
  const h = Math.max(100, Math.round(Number(height) || 1600));
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
    `<foreignObject x="0" y="0" width="${w}" height="${h}">${xhtmlBody}</foreignObject>` +
    `</svg>`
  );
}

export function computeExportHeight({ bodyScrollHeight = 0, docScrollHeight = 0 } = {}) {
  const primary = Number(bodyScrollHeight) > 0 ? Number(bodyScrollHeight) : Number(docScrollHeight);
  return Math.min(2600, Math.max(520, Math.ceil(primary || 960)));
}

export function toggleMockupBanner(html, showBanner) {
  const input = String(html || '');
  return input.replace(/<div\b([^>]*\bdata-preview-banner="true"[^>]*)>/i, (_match, attrs) => {
    const cleaned = attrs.replace(/\s*style="[^"]*"/i, '');
    return showBanner
      ? `<div${cleaned}>`
      : `<div${cleaned} style="display:none;">`;
  });
}

function renderHtmlInHiddenIframe(html, width) {
  return new Promise((resolve, reject) => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.left = '-99999px';
    iframe.style.top = '0';
    iframe.style.width = `${width}px`;
    iframe.style.height = '100px';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';

    iframe.onload = () => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => resolve(iframe));
      });
    };
    iframe.onerror = () => reject(new Error('Failed to load mockup frame'));
    document.body.appendChild(iframe);
    iframe.srcdoc = html;
  });
}

function triggerDownload(href, fileName) {
  const a = document.createElement('a');
  a.href = href;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function exportPreviewToPng(html, { width = 390, scale = 2, fileName = 'preview.png' } = {}) {
  const iframe = await renderHtmlInHiddenIframe(html, width);
  try {
    const doc = iframe.contentDocument;
    if (!doc || !doc.documentElement) {
      throw new Error('Mockup document is unavailable');
    }
    const measuredHeight = computeExportHeight({
      bodyScrollHeight: Math.max(doc.body?.scrollHeight || 0, doc.body?.offsetHeight || 0),
      docScrollHeight: doc.documentElement.scrollHeight || 0,
    });
    iframe.style.height = `${measuredHeight}px`;

    const root = doc.documentElement;
    root.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    const serialized = new XMLSerializer().serializeToString(root);
    const svg = buildForeignObjectSvg(serialized, { width, height: measuredHeight });
    const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to rasterize preview SVG'));
      image.src = dataUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = measuredHeight * scale;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, measuredHeight);

    const pngDataUrl = canvas.toDataURL('image/png');
    triggerDownload(pngDataUrl, fileName);
    return { width, height: measuredHeight, fileName };
  } finally {
    iframe.remove();
  }
}

export function downloadStandaloneHtml(html, fileName = 'preview.html') {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, fileName);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function openPreviewInNewTab(html) {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
