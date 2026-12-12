export async function compressImageFileToDataUrl(file, maxDim = 1152, quality = 0.8) {
  if (!file) throw new Error('No image file provided');

  if (typeof window !== 'undefined' && typeof window.createImageBitmap === 'function') {
    try {
      const bitmap = await window.createImageBitmap(file);
      try {
        let w = bitmap.width;
        let h = bitmap.height;
        if (w > maxDim || h > maxDim) {
          const ratio = Math.min(maxDim / w, maxDim / h);
          w = Math.max(1, Math.round(w * ratio));
          h = Math.max(1, Math.round(h * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(bitmap, 0, 0, w, h);
          return canvas.toDataURL('image/jpeg', quality);
        }
      } finally {
        try { bitmap.close(); } catch {}
      }
    } catch {
      // Fallback to FileReader + Image below
    }
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > maxDim || h > maxDim) {
          const ratio = Math.min(maxDim / w, maxDim / h);
          w = Math.max(1, Math.round(w * ratio));
          h = Math.max(1, Math.round(h * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result || ''));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export async function compressImageFilesToDataUrls(fileList, { maxFiles = 6, maxDim = 1152, quality = 0.8 } = {}) {
  const files = Array.from(fileList || [])
    .filter((f) => f && (!f.type || f.type.startsWith('image/')))
    .slice(0, maxFiles);
  if (files.length === 0) return [];
  const results = await Promise.all(
    files.map((f) => compressImageFileToDataUrl(f, maxDim, quality).catch(() => null))
  );
  return results.filter((url) => typeof url === 'string' && url.startsWith('data:image/'));
}
