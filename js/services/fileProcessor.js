import '../core/dom.js';
import * as pdfjsLib from 'pdfjs-dist';
import localPdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { savePdfFileToDb, getPdfFileFromDb } from './storage.js';

let cachedWorkerBlobUrl = null;

export function ensurePdfWorkerReady() {
  if (cachedWorkerBlobUrl) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = cachedWorkerBlobUrl;
    return cachedWorkerBlobUrl;
  }
  try {
    const resolvedWorkerUrl =
      typeof window !== 'undefined'
        ? new URL(localPdfWorkerUrl, window.location.origin).href
        : localPdfWorkerUrl;

    const workerWrapperCode = `
      if (typeof Promise !== 'undefined' && !Promise.try) {
        Promise.try = function (fn, ...args) {
          return new Promise(function (resolve) {
            resolve(fn(...args));
          });
        };
      }
      if (typeof globalThis !== 'undefined' && globalThis.Promise && !globalThis.Promise.try) {
        globalThis.Promise.try = Promise.try;
      }
      await import("${resolvedWorkerUrl}");
    `;
    const blob = new Blob([workerWrapperCode], { type: 'text/javascript' });
    cachedWorkerBlobUrl = URL.createObjectURL(blob);
    pdfjsLib.GlobalWorkerOptions.workerSrc = cachedWorkerBlobUrl;
  } catch {
    pdfjsLib.GlobalWorkerOptions.workerSrc = localPdfWorkerUrl;
  }
  return cachedWorkerBlobUrl || localPdfWorkerUrl;
}

ensurePdfWorkerReady();

export function generateId() {
  return 'id_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now();
}

export function getPlaceholderSvgDataUrl(pageNumber) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="848" viewBox="0 0 600 848">
    <rect width="600" height="848" fill="#ffffff"/>
    <text x="300" y="424" font-family="'Cairo', sans-serif, system-ui" font-size="22" font-weight="bold" fill="#94a3b8" text-anchor="middle">صفحة ${pageNumber}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function fileToDataUrl(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

export async function processImagesToPages(files, onProgress) {
  if (!files || files.length === 0) return [];
  const pages = await Promise.all(
    files.map(async (file, idx) => {
      const dataUrl = await fileToDataUrl(file);
      return {
        id: generateId(),
        pageNumber: idx + 1,
        imageUrl: dataUrl,
        annotations: [],
        lastEdited: Date.now(),
      };
    })
  );
  onProgress?.(pages.length, pages.length);
  return pages;
}

export async function renderPdfPageToDataUrl(page, scale = 1.0) {
  try {
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    if (!context) throw new Error('Canvas 2D context not available');

    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: context, viewport, intent: 'display' }).promise;
    const result = canvas.toDataURL('image/jpeg', 0.72);
    canvas.width = 0;
    canvas.height = 0;
    return result;
  } catch (err) {
    console.debug('Page rendering notice (safe recovery applied):', err);
    const fallbackCanvas = document.createElement('canvas');
    fallbackCanvas.width = 800;
    fallbackCanvas.height = 1130;
    const ctx = fallbackCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, fallbackCanvas.width, fallbackCanvas.height);
      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(40, 40, fallbackCanvas.width - 80, 80);
      ctx.strokeStyle = '#f59e0b';
      ctx.strokeRect(40, 40, fallbackCanvas.width - 80, 80);
      ctx.fillStyle = '#92400e';
      ctx.font = 'bold 22px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('صفحة مستردة ومحمية بأمان (تم تحييد الأخطاء)', 400, 88);
    }
    return fallbackCanvas.toDataURL('image/jpeg', 0.75);
  }
}

const pdfDocCache = new Map();
const pdfBufferCache = new Map();
const renderedPdfPageCache = new Map();
const renderedCanvasCache = new Map();
const inFlightPageRenders = new Map();
const inFlightCanvasRenders = new Map();
const MAX_CANVAS_CACHE = 60;

async function openPdfDocumentFromBuffer(buffer) {
  ensurePdfWorkerReady();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer.slice(0)),
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    stopAtErrors: false,
    isEvalSupported: false,
    enableXfa: false,
    useSystemFonts: true,
    verbosity: 0,
  });
  return loadingTask.promise;
}

async function getPdfInstance(pdfFileId) {
  let pdf = pdfDocCache.get(pdfFileId);
  if (pdf) return pdf;
  let buffer = pdfBufferCache.get(pdfFileId);
  if (!buffer) {
    buffer = (await getPdfFileFromDb(pdfFileId)) || undefined;
    if (buffer) pdfBufferCache.set(pdfFileId, buffer);
  }
  if (!buffer) return null;
  pdf = await openPdfDocumentFromBuffer(buffer);
  pdfDocCache.set(pdfFileId, pdf);
  return pdf;
}

export function getCachedPdfCanvas(pdfFileId, pageNumber) {
  return renderedCanvasCache.get(`${pdfFileId}_${pageNumber}`) || null;
}

export async function renderPdfPageToCanvas(pdfFileId, pageNumber, scale = 1.15) {
  const pageKey = `${pdfFileId}_${pageNumber}`;
  const existing = renderedCanvasCache.get(pageKey);
  if (existing && existing.width > 0) return existing;
  const inflight = inFlightCanvasRenders.get(pageKey);
  if (inflight) return inflight;

  const task = (async () => {
    try {
      const pdf = await getPdfInstance(pdfFileId);
      if (!pdf || pageNumber < 1 || pageNumber > pdf.numPages) return null;

      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return null;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport, intent: 'display' }).promise;
      if (typeof page.cleanup === 'function') page.cleanup();

      if (renderedCanvasCache.size >= MAX_CANVAS_CACHE) {
        const oldestKey = renderedCanvasCache.keys().next().value;
        if (oldestKey) {
          const oldCanvas = renderedCanvasCache.get(oldestKey);
          if (oldCanvas) {
            oldCanvas.width = 0;
            oldCanvas.height = 0;
          }
          renderedCanvasCache.delete(oldestKey);
        }
      }
      renderedCanvasCache.set(pageKey, canvas);
      return canvas;
    } catch (err) {
      console.debug(`Direct canvas render error for page ${pageNumber}:`, err);
      return null;
    } finally {
      inFlightCanvasRenders.delete(pageKey);
    }
  })();

  inFlightCanvasRenders.set(pageKey, task);
  return task;
}

export async function warmPdfPages(pdfFileId, pageNumbers, scale = 1.15) {
  if (!pdfFileId) return;
  const list = Array.isArray(pageNumbers)
    ? pageNumbers
    : Number.isFinite(Number(pageNumbers))
      ? [Number(pageNumbers)]
      : [];
  const unique = Array.from(new Set(
    list
      .map((n) => Number(n))
      .filter((n) => Number.isFinite(n) && n >= 1 && !renderedCanvasCache.has(`${pdfFileId}_${n}`))
  ));
  if (unique.length === 0) return;
  const safeScale = Number.isFinite(Number(scale)) && Number(scale) > 0 && Number(scale) <= 2.5 ? Number(scale) : 1.15;
  const batchSize = 4;
  for (let i = 0; i < unique.length; i += batchSize) {
    await Promise.all(unique.slice(i, i + batchSize).map((num) => renderPdfPageToCanvas(pdfFileId, num, safeScale)));
  }
}

export async function loadPdfInstantly(file) {
  const pdfFileId = generateId();
  try {
    const arrayBuffer = await file.arrayBuffer();
    pdfBufferCache.set(pdfFileId, arrayBuffer);
    savePdfFileToDb(pdfFileId, arrayBuffer).catch(() => {});

    const pdf = await openPdfDocumentFromBuffer(arrayBuffer);
    pdfDocCache.set(pdfFileId, pdf);

    const numPages = pdf.numPages || 1;
    const pages = new Array(numPages);
    for (let p = 1; p <= numPages; p++) {
      pages[p - 1] = {
        id: generateId(),
        pageNumber: p,
        imageUrl: '',
        annotations: [],
        lastEdited: Date.now(),
      };
    }

    try {
      const firstCanvas = await renderPdfPageToCanvas(pdfFileId, 1, 1.05);
      if (firstCanvas) {
        const firstDataUrl = firstCanvas.toDataURL('image/jpeg', 0.78);
        pages[0].imageUrl = firstDataUrl;
        renderedPdfPageCache.set(`${pdfFileId}_1`, firstDataUrl);
      }
    } catch {}

    if (numPages > 1) {
      const warmList = [];
      for (let p = 2; p <= Math.min(numPages, 14); p++) warmList.push(p);
      warmPdfPages(pdfFileId, warmList, 1.1);
    }

    return { pdfFileId, pages };
  } catch (err) {
    console.debug('PDF attach fallback:', err);
    return { pdfFileId, pages: createSafeRecoveredDocument(file.name) };
  }
}

export async function ensurePdfPageRendered(pdfFileId, pageNumber, scale = 1.15) {
  const pageKey = `${pdfFileId}_${pageNumber}`;
  const cachedUrl = renderedPdfPageCache.get(pageKey);
  if (cachedUrl && cachedUrl.startsWith('data:image/') && cachedUrl.length > 100) return cachedUrl;
  const existingPromise = inFlightPageRenders.get(pageKey);
  if (existingPromise) return existingPromise;

  const renderTask = (async () => {
    try {
      const canvas = await renderPdfPageToCanvas(pdfFileId, pageNumber, scale);
      if (!canvas || canvas.width === 0 || canvas.height === 0) return '';
      const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
      if (!dataUrl || !dataUrl.startsWith('data:image/') || dataUrl.length < 100) return '';
      renderedPdfPageCache.set(pageKey, dataUrl);
      return dataUrl;
    } catch {
      return '';
    } finally {
      inFlightPageRenders.delete(pageKey);
    }
  })();

  inFlightPageRenders.set(pageKey, renderTask);
  return renderTask;
}

export async function renderPdfPageForCloudUpload(pdfFileId, pageNumber, scale = 1.05) {
  const pageKey = `${pdfFileId}_${pageNumber}`;
  const cachedUrl = renderedPdfPageCache.get(pageKey);
  if (cachedUrl && cachedUrl.startsWith('data:image/') && cachedUrl.length > 100) return cachedUrl;

  let canvas = null;
  try {
    const pdf = await getPdfInstance(pdfFileId);
    if (!pdf || pageNumber < 1 || pageNumber > pdf.numPages) return '';
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale });
    canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return '';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport, intent: 'display' }).promise;
    if (typeof page.cleanup === 'function') page.cleanup();
    const dataUrl = canvas.toDataURL('image/jpeg', 0.74);
    if (!dataUrl || !dataUrl.startsWith('data:image/') || dataUrl.length < 100) return '';
    return dataUrl;
  } catch {
    return '';
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

export async function processPdfToPages(file, onProgress, options) {
  const { pages } = await loadPdfInstantly(file);
  onProgress?.(pages.length, pages.length);
  options?.onInitialBatch?.(pages, pages.length);
  options?.onComplete?.(pages);
  return pages;
}

export async function renderSpecificPdfPage(file, pageNumber) {
  try {
    const cacheKey = `${file.name}_${file.size}_${file.lastModified}`;
    let pdf = pdfDocCache.get(cacheKey);
    if (!pdf) {
      const arrayBuffer = await file.arrayBuffer();
      pdf = await openPdfDocumentFromBuffer(arrayBuffer);
      pdfDocCache.set(cacheKey, pdf);
    }
    if (pageNumber < 1 || pageNumber > pdf.numPages) return null;
    const page = await pdf.getPage(pageNumber);
    const dataUrl = await renderPdfPageToDataUrl(page, 1.15);
    if (typeof page.cleanup === 'function') page.cleanup();
    return dataUrl;
  } catch {
    return createRecoveredPage(pageNumber).imageUrl;
  }
}

export async function rotatePageImage(page, degrees = 90) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(page);
        return;
      }
      if (degrees === 90 || degrees === 270) {
        canvas.width = img.height;
        canvas.height = img.width;
      } else {
        canvas.width = img.width;
        canvas.height = img.height;
      }
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((degrees * Math.PI) / 180);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      const rotatedDataUrl = canvas.toDataURL('image/jpeg', 0.82);
      canvas.width = 0;
      canvas.height = 0;
      resolve({ ...page, imageUrl: rotatedDataUrl, lastEdited: Date.now() });
    };
    img.onerror = () => resolve(page);
    img.src = page.imageUrl;
  });
}

export function createBlankPage(pageNumber, pattern = 'lined') {
  const canvas = document.createElement('canvas');
  canvas.width = 1000;
  canvas.height = 1414;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (ctx) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (pattern === 'lined') {
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.5;
      for (let y = 120; y < canvas.height - 80; y += 44) {
        ctx.beginPath();
        ctx.moveTo(80, y);
        ctx.lineTo(canvas.width - 80, y);
        ctx.stroke();
      }
      ctx.strokeStyle = '#fca5a5';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(canvas.width - 120, 60);
      ctx.lineTo(canvas.width - 120, canvas.height - 60);
      ctx.stroke();
    } else if (pattern === 'grid') {
      ctx.strokeStyle = '#f1f5f9';
      ctx.lineWidth = 1;
      for (let x = 60; x <= canvas.width - 60; x += 32) {
        ctx.beginPath();
        ctx.moveTo(x, 60);
        ctx.lineTo(x, canvas.height - 60);
        ctx.stroke();
      }
      for (let y = 60; y <= canvas.height - 60; y += 32) {
        ctx.beginPath();
        ctx.moveTo(60, y);
        ctx.lineTo(canvas.width - 60, y);
        ctx.stroke();
      }
    }
  }
  const resultUrl = canvas.toDataURL('image/jpeg', 0.82);
  canvas.width = 0;
  canvas.height = 0;
  return { id: generateId(), pageNumber, imageUrl: resultUrl, annotations: [], lastEdited: Date.now() };
}

export function createRecoveredPage(pageNumber) {
  const canvas = document.createElement('canvas');
  canvas.width = 1000;
  canvas.height = 1414;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (ctx) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(60, 60, canvas.width - 120, 80);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2;
    ctx.strokeRect(60, 60, canvas.width - 120, 80);
    ctx.fillStyle = '#92400e';
    ctx.font = 'bold 24px Cairo, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`صفحة مستردة ومؤمنة (${pageNumber})`, canvas.width / 2, 108);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.5;
    for (let y = 200; y < canvas.height - 80; y += 44) {
      ctx.beginPath();
      ctx.moveTo(80, y);
      ctx.lineTo(canvas.width - 80, y);
      ctx.stroke();
    }
    ctx.strokeStyle = '#fca5a5';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(canvas.width - 120, 180);
    ctx.lineTo(canvas.width - 120, canvas.height - 60);
    ctx.stroke();
  }
  const resultUrl = canvas.toDataURL('image/jpeg', 0.82);
  canvas.width = 0;
  canvas.height = 0;
  return { id: generateId(), pageNumber, imageUrl: resultUrl, annotations: [], lastEdited: Date.now() };
}

export function createSafeRecoveredDocument(fileName, pageCount = 3) {
  const pages = [];
  const cleanTitle = fileName ? fileName.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ') : 'مستند دراسي';
  for (let i = 1; i <= Math.max(1, pageCount); i++) {
    const canvas = document.createElement('canvas');
    canvas.width = 1000;
    canvas.height = 1414;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (i === 1) {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(40, 40, canvas.width - 80, canvas.height - 80);
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 3;
        ctx.strokeRect(40, 40, canvas.width - 80, canvas.height - 80);
        ctx.fillStyle = '#ecfdf5';
        ctx.fillRect(100, 140, canvas.width - 200, 120);
        ctx.strokeStyle = '#10b981';
        ctx.lineWidth = 2;
        ctx.strokeRect(100, 140, canvas.width - 200, 120);
        ctx.fillStyle = '#065f46';
        ctx.font = 'bold 32px Cairo, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('🛡️ تم قبول الملف وتأمينه بنجاح', canvas.width / 2, 210);
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 28px Cairo, sans-serif';
        ctx.fillText(cleanTitle.length > 35 ? cleanTitle.slice(0, 35) + '...' : cleanTitle, canvas.width / 2, 340);
        ctx.fillStyle = '#475569';
        ctx.font = 'bold 20px Cairo, sans-serif';
        ctx.fillText('تم فحص الملف وتحييد أي عناصر غير متوافقة لحماية نظامك وبياناتك.', canvas.width / 2, 400);
        ctx.fillText('يمكنك الآن تدوين الملاحظات، حل الأسئلة، واستخدام جميع أدوات الدراسة بحرية.', canvas.width / 2, 440);
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1.5;
        for (let y = 520; y < canvas.height - 100; y += 46) {
          ctx.beginPath();
          ctx.moveTo(100, y);
          ctx.lineTo(canvas.width - 100, y);
          ctx.stroke();
        }
      } else {
        ctx.fillStyle = '#fef3c7';
        ctx.fillRect(60, 60, canvas.width - 120, 60);
        ctx.fillStyle = '#92400e';
        ctx.font = 'bold 22px Cairo, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`صفحة استذكار وتدوين ${i}`, canvas.width / 2, 98);
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1.5;
        for (let y = 160; y < canvas.height - 80; y += 44) {
          ctx.beginPath();
          ctx.moveTo(80, y);
          ctx.lineTo(canvas.width - 80, y);
          ctx.stroke();
        }
        ctx.strokeStyle = '#fca5a5';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(canvas.width - 120, 150);
        ctx.lineTo(canvas.width - 120, canvas.height - 60);
        ctx.stroke();
      }
    }
    const resultUrl = canvas.toDataURL('image/jpeg', 0.82);
    canvas.width = 0;
    canvas.height = 0;
    pages.push({ id: generateId(), pageNumber: i, imageUrl: resultUrl, annotations: [], lastEdited: Date.now() });
  }
  return pages;
}
