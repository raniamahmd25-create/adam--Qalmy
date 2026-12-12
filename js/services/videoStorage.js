const DB_NAME = 'qalami_media_db';
const DB_VERSION = 1;
const STORE_NAME = 'videos_blob_store';

let dbPromise = null;

function getDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB is not supported'));
      return;
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

const activeBlobUrlCache = new Map();

export async function storeVideoBlob(videoId, blob) {
  try {
    const db = await getDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(blob, videoId);
      req.onsuccess = () => {
        try {
          const liveUrl = URL.createObjectURL(blob);
          activeBlobUrlCache.set(videoId, liveUrl);
        } catch {}
        resolve();
      };
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.debug('Failed to store video in IndexedDB:', err);
  }
}

export async function getVideoBlob(videoId) {
  try {
    const db = await getDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(videoId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.debug('Failed to get video from IndexedDB:', err);
    return null;
  }
}

export async function deleteVideoBlob(videoId) {
  try {
    const cached = activeBlobUrlCache.get(videoId);
    if (cached) {
      URL.revokeObjectURL(cached);
      activeBlobUrlCache.delete(videoId);
    }
    const db = await getDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(videoId);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.debug('Failed to delete video from IndexedDB:', err);
  }
}

export function getOfflineVideoStorageKey(videoId) {
  return `offline_video_${videoId}`;
}

export function getImmediateVideoUrl(video) {
  if (!video) return '';
  const offlineKey = getOfflineVideoStorageKey(video.id);

  if (activeBlobUrlCache.has(offlineKey)) return activeBlobUrlCache.get(offlineKey);
  if (activeBlobUrlCache.has(video.id)) return activeBlobUrlCache.get(video.id);

  const raw = String(video.videoUrl || '').trim();
  if (
    raw &&
    !raw.startsWith('idb:') &&
    (raw.startsWith('http://') ||
      raw.startsWith('https://') ||
      raw.startsWith('/') ||
      raw.startsWith('data:') ||
      raw.startsWith('blob:'))
  ) {
    return raw;
  }

  return `/api/public-videos/${encodeURIComponent(video.id)}/media`;
}

export function prewarmVideoUrls(videos) {
  if (typeof window === 'undefined' || !Array.isArray(videos)) return;
  for (const video of videos.slice(0, 24)) {
    if (!video?.id) continue;
    const offlineKey = getOfflineVideoStorageKey(video.id);
    if (!activeBlobUrlCache.has(offlineKey)) {
      getVideoBlob(offlineKey)
        .then((blob) => {
          if (blob && !activeBlobUrlCache.has(offlineKey)) {
            activeBlobUrlCache.set(offlineKey, URL.createObjectURL(blob));
          }
        })
        .catch(() => {});
    }
    const raw = String(video.videoUrl || '').trim();
    if ((!raw || raw.startsWith('idb:') || raw.startsWith('blob:')) && !activeBlobUrlCache.has(video.id)) {
      getVideoBlob(video.id)
        .then((blob) => {
          if (blob && !activeBlobUrlCache.has(video.id)) {
            activeBlobUrlCache.set(video.id, URL.createObjectURL(blob));
          }
        })
        .catch(() => {});
    }
  }
}

export async function resolveVideoUrl(video) {
  if (!video) return '';
  const offlineKey = getOfflineVideoStorageKey(video.id);

  if (activeBlobUrlCache.has(offlineKey)) return activeBlobUrlCache.get(offlineKey);

  const isPublicRelayMediaUrl = Boolean(video.videoUrl && video.videoUrl.startsWith('/api/public-videos/'));

  if (
    video.videoUrl &&
    !isPublicRelayMediaUrl &&
    (video.videoUrl.startsWith('http://') ||
      video.videoUrl.startsWith('https://') ||
      video.videoUrl.startsWith('/') ||
      video.videoUrl.startsWith('data:'))
  ) {
    getVideoBlob(offlineKey)
      .then((offlineBlob) => {
        if (offlineBlob && !activeBlobUrlCache.has(offlineKey)) {
          activeBlobUrlCache.set(offlineKey, URL.createObjectURL(offlineBlob));
        }
      })
      .catch(() => {});
    return video.videoUrl;
  }

  if (activeBlobUrlCache.has(video.id)) return activeBlobUrlCache.get(video.id);

  const [offlineBlob, blob] = await Promise.all([
    getVideoBlob(offlineKey).catch(() => null),
    getVideoBlob(video.id).catch(() => null),
  ]);

  if (offlineBlob) {
    try {
      const liveUrl = URL.createObjectURL(offlineBlob);
      activeBlobUrlCache.set(offlineKey, liveUrl);
      return liveUrl;
    } catch {}
  }

  if (blob) {
    try {
      const liveUrl = URL.createObjectURL(blob);
      activeBlobUrlCache.set(video.id, liveUrl);
      return liveUrl;
    } catch {}
  }

  if (video.videoUrl && !video.videoUrl.startsWith('idb:') && !video.videoUrl.startsWith('blob:')) {
    return video.videoUrl;
  }
  return `/api/public-videos/${encodeURIComponent(video.id)}/media`;
}

export function generateBrandedPoster(title, subject) {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 640, 360);
    grad.addColorStop(0, '#1e1b4b');
    grad.addColorStop(0.5, '#312e81');
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 640, 360);

    ctx.fillStyle = 'rgba(244, 63, 94, 0.15)';
    ctx.beginPath();
    ctx.arc(560, 60, 140, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(245, 158, 11, 0.15)';
    ctx.beginPath();
    ctx.arc(80, 300, 120, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.beginPath();
    ctx.arc(320, 150, 48, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.moveTo(310, 130);
    ctx.lineTo(340, 150);
    ctx.lineTo(310, 170);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#f43f5e';
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(240, 40, 160, 30, 15);
    } else {
      ctx.rect(240, 40, 160, 30);
    }
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px Cairo, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(subject || 'درس تعليمي', 320, 60);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 22px Cairo, sans-serif';
    ctx.textAlign = 'center';
    const displayTitle = title && title.length > 38 ? title.slice(0, 38) + '...' : title || 'فيديو تعليمي';
    ctx.fillText(displayTitle, 320, 240);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px Cairo, sans-serif';
    ctx.fillText('منصة قلمي التعليمية • الصف الخامس الابتدائي', 320, 280);
  }

  const result = canvas.toDataURL('image/jpeg', 0.85);
  canvas.width = 0;
  canvas.height = 0;
  return result;
}

export async function captureVideoThumbnail(videoSource, fallbackTitle = 'درس تعليمي', fallbackSubject = 'شرح مميز') {
  return new Promise((resolve) => {
    let objectUrl = '';
    let isCreated = false;

    if (typeof videoSource === 'string') {
      objectUrl = videoSource;
    } else if (videoSource instanceof Blob) {
      objectUrl = URL.createObjectURL(videoSource);
      isCreated = true;
    }

    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';

    let hasResolved = false;

    const cleanup = () => {
      if (isCreated && objectUrl) URL.revokeObjectURL(objectUrl);
      video.src = '';
    };

    const finish = (result) => {
      if (!hasResolved) {
        hasResolved = true;
        cleanup();
        resolve(result);
      }
    };

    const drawFrame = () => {
      try {
        const w = video.videoWidth || 640;
        const h = video.videoHeight || 360;
        if (w > 0 && h > 0) {
          const canvas = document.createElement('canvas');
          canvas.width = Math.min(w, 1280);
          canvas.height = Math.min(h, 720);
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(
              Math.floor(canvas.width / 4),
              Math.floor(canvas.height / 4),
              Math.floor(canvas.width / 2),
              Math.floor(canvas.height / 2)
            );
            const data = imgData.data;
            let totalBrightness = 0;
            let sampleCount = 0;
            for (let i = 0; i < data.length; i += 4 * 16) {
              totalBrightness += data[i] + data[i + 1] + data[i + 2];
              sampleCount++;
            }
            const avgBrightness = sampleCount > 0 ? totalBrightness / (sampleCount * 3) : 0;
            if (avgBrightness < 12) {
              finish(generateBrandedPoster(fallbackTitle, fallbackSubject));
              return;
            }
            finish(canvas.toDataURL('image/jpeg', 0.85));
            return;
          }
        }
      } catch {}
      finish(generateBrandedPoster(fallbackTitle, fallbackSubject));
    };

    video.onloadeddata = () => {
      try {
        if (video.duration && video.duration > 0.3) {
          video.currentTime = Math.min(0.4, video.duration / 4);
        } else {
          drawFrame();
        }
      } catch {
        drawFrame();
      }
    };
    video.onseeked = drawFrame;
    video.onerror = () => finish(generateBrandedPoster(fallbackTitle, fallbackSubject));

    setTimeout(() => {
      if (!hasResolved) finish(generateBrandedPoster(fallbackTitle, fallbackSubject));
    }, 2000);

    video.src = objectUrl;
    video.load();
  });
}

const DOWNLOAD_STORAGE_KEYS = {
  DOWNLOADED_VIDEOS: 'qalami_downloaded_videos_v1',
  DOWNLOAD_MODE: 'qalami_video_download_mode_v1',
};

let downloadedRecords = [];
let activeProgressMap = {};
let downloadModeEnabled = false;
const downloadStateListeners = [];

if (typeof window !== 'undefined') {
  try {
    const raw = localStorage.getItem(DOWNLOAD_STORAGE_KEYS.DOWNLOADED_VIDEOS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) downloadedRecords = parsed.filter((item) => item?.id && item?.video);
    }
  } catch {
    downloadedRecords = [];
  }
  try {
    downloadModeEnabled = localStorage.getItem(DOWNLOAD_STORAGE_KEYS.DOWNLOAD_MODE) === 'true';
  } catch {
    downloadModeEnabled = false;
  }
}

function persistDownloadRecords() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(DOWNLOAD_STORAGE_KEYS.DOWNLOADED_VIDEOS, JSON.stringify(downloadedRecords));
  } catch {}
}

function notifyDownloadListeners() {
  const snapshot = {
    downloads: [...downloadedRecords].sort(
      (a, b) => new Date(b.downloadedAt).getTime() - new Date(a.downloadedAt).getTime()
    ),
    activeProgress: { ...activeProgressMap },
    isDownloadMode: downloadModeEnabled,
  };
  downloadStateListeners.forEach((fn) => {
    try { fn(snapshot); } catch {}
  });
}

function inferVideoExtension(mimeType, url) {
  const lowerMime = (mimeType || '').toLowerCase();
  if (lowerMime.includes('webm')) return 'webm';
  if (lowerMime.includes('quicktime') || lowerMime.includes('mov')) return 'mov';
  if (lowerMime.includes('ogg')) return 'ogv';
  if (lowerMime.includes('mp4')) return 'mp4';
  const cleanUrl = (url || '').split('?')[0].toLowerCase();
  if (cleanUrl.endsWith('.webm')) return 'webm';
  if (cleanUrl.endsWith('.mov')) return 'mov';
  return 'mp4';
}

function sanitizeVideoFileName(title) {
  const cleaned = (title || 'qalami-video').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, '_').trim();
  return (cleaned || 'qalami-video').slice(0, 80);
}

async function fetchVideoBlobWithProgress(url, videoId) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const contentType = response.headers.get('Content-Type') || 'video/mp4';
  const totalBytes = Number(response.headers.get('Content-Length') || 0);
  if (!response.body || typeof response.body.getReader !== 'function') return response.blob();

  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      const pct =
        totalBytes > 0
          ? Math.min(99, Math.max(5, Math.round((received / totalBytes) * 100)))
          : Math.min(92, Math.max(12, Math.round(Math.log10(received + 1024) * 14)));
      activeProgressMap[videoId] = { videoId, progress: pct, status: 'downloading' };
      notifyDownloadListeners();
    }
  }
  const parts = chunks.map((chunk) => chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength));
  return new Blob(parts, { type: contentType.split(';')[0] || 'video/mp4' });
}

function triggerAnchorDownload(href, filename) {
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export const VideoDownloadService = {
  subscribe(listener) {
    downloadStateListeners.push(listener);
    listener({
      downloads: this.getDownloadedVideos(),
      activeProgress: { ...activeProgressMap },
      isDownloadMode: downloadModeEnabled,
    });
    return () => {
      const idx = downloadStateListeners.indexOf(listener);
      if (idx >= 0) downloadStateListeners.splice(idx, 1);
    };
  },
  getDownloadMode() { return downloadModeEnabled; },
  setDownloadMode(enabled) {
    downloadModeEnabled = Boolean(enabled);
    try { localStorage.setItem(DOWNLOAD_STORAGE_KEYS.DOWNLOAD_MODE, downloadModeEnabled ? 'true' : 'false'); } catch {}
    notifyDownloadListeners();
    return downloadModeEnabled;
  },
  toggleDownloadMode() { return this.setDownloadMode(!downloadModeEnabled); },
  getDownloadedVideos() {
    return [...downloadedRecords].sort((a, b) => new Date(b.downloadedAt).getTime() - new Date(a.downloadedAt).getTime());
  },
  isDownloaded(videoId) { return downloadedRecords.some((r) => r.id === videoId); },
  getRecord(videoId) { return downloadedRecords.find((r) => r.id === videoId); },
  getActiveProgress(videoId) { return activeProgressMap[videoId]; },
  getTotalBytes() { return downloadedRecords.reduce((sum, item) => sum + (item.sizeBytes || 0), 0); },
  formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  },

  async downloadVideoOffline(video, options) {
    if (!video?.id) throw new Error('Invalid video');
    if (activeProgressMap[video.id]?.status === 'downloading') {
      const existing = this.getRecord(video.id);
      if (existing) return existing;
    }
    const offlineKey = getOfflineVideoStorageKey(video.id);
    activeProgressMap[video.id] = { videoId: video.id, progress: 8, status: 'downloading' };
    notifyDownloadListeners();

    try {
      let blob = (await getVideoBlob(offlineKey)) || (await getVideoBlob(video.id));
      if (!blob) {
        const resolvedUrl = await resolveVideoUrl(video);
        const targetUrl = resolvedUrl || video.videoUrl;
        if (!targetUrl || targetUrl.startsWith('idb:')) {
          throw new Error('ملف الفيديو غير متوفر للتنزيل حالياً.');
        }
        blob = await fetchVideoBlobWithProgress(targetUrl, video.id);
      }
      await storeVideoBlob(offlineKey, blob);
      const record = {
        id: video.id,
        video: { ...video },
        downloadedAt: new Date().toISOString(),
        sizeBytes: blob.size || 0,
        mimeType: blob.type || 'video/mp4',
      };
      const existingIdx = downloadedRecords.findIndex((r) => r.id === video.id);
      if (existingIdx >= 0) downloadedRecords[existingIdx] = record;
      else downloadedRecords.unshift(record);
      persistDownloadRecords();
      delete activeProgressMap[video.id];
      notifyDownloadListeners();

      if (options?.alsoSaveToDevice) await this.saveVideoToDevice(video, blob);
      return record;
    } catch (err) {
      activeProgressMap[video.id] = {
        videoId: video.id,
        progress: 0,
        status: 'error',
        error: err?.message || 'تعذر تنزيل الفيديو حالياً',
      };
      notifyDownloadListeners();
      setTimeout(() => {
        if (activeProgressMap[video.id]?.status === 'error') {
          delete activeProgressMap[video.id];
          notifyDownloadListeners();
        }
      }, 3500);
      throw err;
    }
  },

  async saveVideoToDevice(video, existingBlob = null) {
    const offlineKey = getOfflineVideoStorageKey(video.id);
    let blob = existingBlob || (await getVideoBlob(offlineKey)) || (await getVideoBlob(video.id));
    const resolvedUrl = await resolveVideoUrl(video);
    const targetUrl = resolvedUrl || video.videoUrl;
    if (!blob && targetUrl && !targetUrl.startsWith('idb:')) {
      try {
        const res = await fetch(targetUrl);
        if (res.ok) blob = await res.blob();
      } catch {}
    }
    if (blob) {
      const ext = inferVideoExtension(blob.type, targetUrl);
      const filename = `${sanitizeVideoFileName(video.title)}.${ext}`;
      const objectUrl = URL.createObjectURL(blob);
      triggerAnchorDownload(objectUrl, filename);
      setTimeout(() => { try { URL.revokeObjectURL(objectUrl); } catch {} }, 4000);
      return true;
    }
    if (targetUrl && !targetUrl.startsWith('idb:')) {
      const ext = inferVideoExtension('', targetUrl);
      triggerAnchorDownload(targetUrl, `${sanitizeVideoFileName(video.title)}.${ext}`);
      return true;
    }
    return false;
  },

  async removeDownloadedVideo(videoId) {
    downloadedRecords = downloadedRecords.filter((r) => r.id !== videoId);
    delete activeProgressMap[videoId];
    persistDownloadRecords();
    notifyDownloadListeners();
    await deleteVideoBlob(getOfflineVideoStorageKey(videoId));
  },

  async clearAllDownloads() {
    const ids = downloadedRecords.map((r) => r.id);
    downloadedRecords = [];
    activeProgressMap = {};
    persistDownloadRecords();
    notifyDownloadListeners();
    await Promise.all(ids.map((id) => deleteVideoBlob(getOfflineVideoStorageKey(id))));
  },
};
