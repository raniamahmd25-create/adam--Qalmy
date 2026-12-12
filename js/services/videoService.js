import {
  auth,
  saveVideoToFirestore,
  saveVideoToPublicServer,
  uploadVideoMediaToPublicServer,
  deleteVideoFromFirestore,
  deleteVideoBatchFromPublicServer,
  quietDeleteFirestoreDoc,
  updateVideoLikeInFirestore,
  toggleLikeOnServer,
  saveUserPreferencesToFirestore,
  isFirestoreWritePaused,
  broadcastTabSync,
} from './firebase.js';
import { getVideoBlob, deleteVideoBlob } from './videoStorage.js';

const syncedVideoSessionKeys = new Set();
const syncedPublicVideoSessionKeys = new Set();
const inFlightVideoMediaUploads = new Set();
const STORAGE_KEYS = {
  VIDEOS: 'qalami_videos_store_v1',
  LIKED_VIDEOS: 'qalami_liked_videos_v1',
  DELETED_VIDEOS: 'qalami_deleted_videos_v1',
};

function getDeletedVideoIdSet() {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.DELETED_VIDEOS);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string' && id) : []);
  } catch {
    return new Set();
  }
}

function addDeletedVideoIds(ids) {
  const set = getDeletedVideoIdSet();
  let added = false;
  for (const id of ids) {
    if (typeof id === 'string' && id && !set.has(id)) {
      set.add(id);
      added = true;
    }
  }
  if (added && typeof window !== 'undefined') {
    try { localStorage.setItem(STORAGE_KEYS.DELETED_VIDEOS, JSON.stringify(Array.from(set).slice(-5000))); } catch {}
  }
  return set;
}

export const DEMO_VIDEOS = [
  {
    id: 'demo_short_01',
    title: 'مراجعة سريعة: كان وأخواتها في 45 ثانية ⚡',
    description: 'درس تجريبي سريع: تعرف على كان وأخواتها وأثرها على المبتدأ والخبر بطريقة سريعة ومبسطة.',
    videoUrl: '/videos/demo_short.mp4',
    thumbnailUrl: '/videos/demo_short_thumb.jpg',
    durationSeconds: 45,
    type: 'shorts',
    subject: 'arabic',
    grade: 'الصف الخامس الابتدائي',
    userId: 'teacher_demo_01',
    author: 'أستاذ أحمد الشناوي',
    authorPhoto: '',
    likesCount: 0,
    likedByUser: false,
    sharesCount: 0,
    commentsCount: 0,
    comments: [],
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
  },
  {
    id: 'demo_lesson_01',
    title: 'شرح كامل: القواعد النحوية ومراجعة ليلة الامتحان 📖',
    description: 'درس تجريبي كامل وشامل: شرح كافة دروس النحو المقررة وحل التدريبات والأنشطة النموذجية خطوة بخطوة.',
    videoUrl: '/videos/demo_lesson.mp4',
    thumbnailUrl: '/videos/demo_lesson_thumb.jpg',
    durationSeconds: 305,
    type: 'lesson',
    subject: 'arabic',
    grade: 'الصف الخامس الابتدائي',
    userId: 'teacher_demo_02',
    author: 'أستاذ محمد إبراهيم',
    authorPhoto: '',
    likesCount: 0,
    likedByUser: false,
    sharesCount: 0,
    commentsCount: 0,
    comments: [],
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
  },
];

let inMemoryVideos = [];
const listeners = [];
function notifyListeners() {
  const current = [...inMemoryVideos];
  listeners.forEach((fn) => {
    try { fn(current); } catch {}
  });
}

if (typeof window !== 'undefined') {
  const deletedSet = getDeletedVideoIdSet();
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.VIDEOS);
    let list = [];
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) list = parsed;
      } catch {}
    }
    list = list
      .filter((v) => v?.id && !deletedSet.has(v.id))
      .map((v) => {
        if (v.id === 'demo_short_01' || v.videoUrl?.includes('gtv-videos-bucket') || v.videoUrl?.includes('ForBiggerBlazes')) {
          return { ...DEMO_VIDEOS[0], likesCount: v.likesCount || 0, commentsCount: v.commentsCount || 0, likedByUser: v.likedByUser || false };
        }
        if (v.id === 'demo_lesson_01' || v.videoUrl?.includes('BigBuckBunny')) {
          return { ...DEMO_VIDEOS[1], likesCount: v.likesCount || 0, commentsCount: v.commentsCount || 0, likedByUser: v.likedByUser || false };
        }
        return v;
      });

    if (!list.some((v) => v.type === 'shorts') && !deletedSet.has('demo_short_01')) list.push(DEMO_VIDEOS[0]);
    if (!list.some((v) => v.type === 'lesson') && !deletedSet.has('demo_lesson_01')) list.push(DEMO_VIDEOS[1]);
    inMemoryVideos = list;
    localStorage.setItem(STORAGE_KEYS.VIDEOS, JSON.stringify(inMemoryVideos));
  } catch {
    inMemoryVideos = DEMO_VIDEOS.filter((v) => !deletedSet.has(v.id));
  }

  fetch('/api/videos')
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (!data?.success || !Array.isArray(data.videos)) return;
      const latestDeleted = getDeletedVideoIdSet();
      let changed = false;
      for (const rv of data.videos) {
        if (!rv?.id || latestDeleted.has(rv.id) || !rv.videoUrl || String(rv.videoUrl).startsWith('blob:')) continue;
        if (!inMemoryVideos.some((lv) => lv.id === rv.id)) {
          inMemoryVideos.push({
            ...rv,
            type: rv.type === 'lesson' ? 'lesson' : 'shorts',
            sharesCount: rv.sharesCount || 0,
            commentsCount: rv.commentsCount || 0,
            likesCount: rv.likesCount || 0,
          });
          changed = true;
        }
      }
      if (changed) {
        localStorage.setItem(STORAGE_KEYS.VIDEOS, JSON.stringify(inMemoryVideos));
        notifyListeners();
      }
    })
    .catch(() => {});
}

export const VideoService = {
  subscribe(listener) {
    listeners.push(listener);
    listener([...inMemoryVideos]);
    return () => {
      const idx = listeners.indexOf(listener);
      if (idx >= 0) listeners.splice(idx, 1);
    };
  },

  getAllVideos() {
    const likedIds = this.getLikedVideoIds();
    return inMemoryVideos.map((v) => ({ ...v, likedByUser: likedIds.includes(v.id) }));
  },

  getShorts() { return this.getAllVideos().filter((v) => v.type === 'shorts'); },
  getLessons() { return this.getAllVideos().filter((v) => v.type === 'lesson'); },

  getVideosByAuthor(authorOrUserId, strictUserIdOnly = false) {
    if (strictUserIdOnly) return this.getAllVideos().filter((v) => v.userId === authorOrUserId);
    const term = String(authorOrUserId || '').trim().toLowerCase();
    return this.getAllVideos().filter((v) => v.userId === authorOrUserId || (v.author || '').trim().toLowerCase() === term);
  },

  saveVideo(videoData) {
    const duration = Math.max(1, Math.round(videoData.durationSeconds || 1));
    const resolvedType = videoData.type ?? (duration <= 180 ? 'shorts' : 'lesson');
    const existingIndex = inMemoryVideos.findIndex((v) => v.id === videoData.id);
    const existing = existingIndex >= 0 ? inMemoryVideos[existingIndex] : null;
    const newVideo = {
      ...existing,
      ...videoData,
      durationSeconds: duration,
      type: resolvedType,
      likesCount: videoData.likesCount ?? existing?.likesCount ?? 0,
      sharesCount: videoData.sharesCount ?? existing?.sharesCount ?? 0,
      commentsCount: videoData.commentsCount ?? existing?.commentsCount ?? 0,
      comments: Array.isArray(videoData.comments) ? videoData.comments : (existing?.comments || []),
      createdAt: videoData.createdAt || existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    if (existingIndex >= 0) inMemoryVideos[existingIndex] = newVideo;
    else inMemoryVideos.unshift(newVideo);

    this.persistToLocalStorage();
    notifyListeners();
    broadcastTabSync('videos', { id: newVideo.id });
    saveVideoToFirestore(newVideo).catch(() => {});

    const urlStr = String(newVideo.videoUrl || '');
    if ((urlStr.startsWith('blob:') || urlStr.startsWith('idb:')) && !inFlightVideoMediaUploads.has(newVideo.id)) {
      inFlightVideoMediaUploads.add(newVideo.id);
      getVideoBlob(newVideo.id)
        .then(async (blob) => {
          if (!blob) return;
          const mediaUrl = await uploadVideoMediaToPublicServer(newVideo.id, blob);
          if (mediaUrl) {
            const target = inMemoryVideos.find((item) => item.id === newVideo.id);
            if (target) {
              target.videoUrl = mediaUrl;
              target.updatedAt = new Date().toISOString();
              this.persistToLocalStorage();
              notifyListeners();
              broadcastTabSync('videos', { id: target.id });
              saveVideoToPublicServer(target).catch(() => {});
              saveVideoToFirestore(target).catch(() => {});
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          inFlightVideoMediaUploads.delete(newVideo.id);
        });
    }

    if (auth.currentUser) {
      auth.currentUser.getIdToken().then((token) => {
        fetch('/api/videos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(newVideo),
        }).catch(() => {});
      }).catch(() => {});
    }
    return newVideo;
  },

  deleteVideo(videoId) {
    addDeletedVideoIds([videoId]);
    inMemoryVideos = inMemoryVideos.filter((v) => v.id !== videoId);
    this.persistToLocalStorage();
    notifyListeners();
    broadcastTabSync('videos', { id: videoId });
    deleteVideoBlob(videoId).catch(() => {});
    deleteVideoFromFirestore(videoId).catch(() => {});
    if (auth.currentUser) {
      auth.currentUser.getIdToken().then((token) => {
        fetch(`/api/videos/${videoId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => {});
      }).catch(() => {});
    }
  },

  reconcileDeletedVideos(deletedIds) {
    if (!Array.isArray(deletedIds) || deletedIds.length === 0) return;
    const deletedSet = addDeletedVideoIds(deletedIds);
    const removed = inMemoryVideos.filter((v) => deletedSet.has(v.id));
    for (const rv of removed) deleteVideoBlob(rv.id).catch(() => {});
    const next = inMemoryVideos.filter((v) => !deletedSet.has(v.id));
    if (next.length !== inMemoryVideos.length) {
      inMemoryVideos = next;
      this.persistToLocalStorage();
      notifyListeners();
    }
  },

  updateVideo(videoId, updates) {
    const v = inMemoryVideos.find((item) => item.id === videoId);
    if (v) {
      if (updates.title) v.title = updates.title;
      if (updates.description !== undefined) v.description = updates.description;
      v.updatedAt = new Date().toISOString();
      this.persistToLocalStorage();
      notifyListeners();
      broadcastTabSync('videos', { id: videoId });
      saveVideoToFirestore(v).catch(() => {});
    }
  },

  syncCommentsCount(videoId, count) {
    const v = inMemoryVideos.find((item) => item.id === videoId);
    if (!v) return;
    const safeCount = Math.max(0, Math.round(count));
    if ((v.commentsCount || 0) === safeCount) return;
    v.commentsCount = safeCount;
    v.updatedAt = new Date().toISOString();
    this.persistToLocalStorage();
    notifyListeners();
    broadcastTabSync('videos', { id: videoId });
    saveVideoToPublicServer(v).catch(() => {});
    saveVideoToFirestore(v, { skipIfUnchanged: true }).catch(() => {});
  },

  toggleLike(videoId) {
    const liked = this.getLikedVideoIds();
    const isNowLiked = !liked.includes(videoId);
    const nextLiked = isNowLiked ? [...liked, videoId] : liked.filter((id) => id !== videoId);
    try {
      const uid = auth.currentUser?.uid || 'guest';
      localStorage.setItem(`${STORAGE_KEYS.LIKED_VIDEOS}_${uid}`, JSON.stringify(nextLiked));
    } catch {}

    const video = inMemoryVideos.find((v) => v.id === videoId);
    if (video) {
      const delta = isNowLiked ? 1 : -1;
      const nextCount = Math.max(0, (video.likesCount || 0) + delta);
      video.likesCount = nextCount;
      video.updatedAt = new Date().toISOString();
      this.persistToLocalStorage();
      notifyListeners();
      broadcastTabSync('videos', { id: videoId });

      toggleLikeOnServer('video', videoId, isNowLiked, nextCount)
        .then((res) => {
          if (res.success && typeof res.likesCount === 'number' && (res.likesCount > 0 || !isNowLiked)) {
            const latest = inMemoryVideos.find((v) => v.id === videoId);
            if (latest && latest.likesCount !== res.likesCount) {
              latest.likesCount = res.likesCount;
              this.persistToLocalStorage();
              notifyListeners();
            }
          } else if (res.success && res.likesCount === 0 && isNowLiked && video) {
            saveVideoToPublicServer(video).catch(() => {});
          }
          if (res.success && Array.isArray(res.likedIds)) this.setLikedVideoIdsForUser(res.likedIds);
        })
        .catch(() => saveVideoToPublicServer(video).catch(() => {}));

      updateVideoLikeInFirestore(videoId, nextCount, delta).catch(() => {});
      saveUserPreferencesToFirestore({ likedVideoIds: nextLiked }).catch(() => {});
    }
    return isNowLiked;
  },

  setLikedVideoIdsForUser(likedIds) {
    if (!Array.isArray(likedIds)) return;
    const uid = auth.currentUser?.uid || 'guest';
    try {
      const clean = Array.from(new Set(likedIds.filter((id) => typeof id === 'string' && id)));
      localStorage.setItem(`${STORAGE_KEYS.LIKED_VIDEOS}_${uid}`, JSON.stringify(clean));
    } catch {}
    notifyListeners();
  },

  mergeCloudVideos(cloudVideos) {
    if (!Array.isArray(cloudVideos) || cloudVideos.length === 0) return;
    const deletedSet = getDeletedVideoIdSet();
    let changed = false;
    for (const remote of cloudVideos) {
      if (!remote?.id || deletedSet.has(remote.id)) continue;
      const idx = inMemoryVideos.findIndex((v) => v.id === remote.id);
      if (idx >= 0) {
        const local = inMemoryVideos[idx];
        const remoteTime = new Date(remote.updatedAt || remote.createdAt || 0).getTime();
        const localTime = new Date(local.updatedAt || local.createdAt || 0).getTime();
        const repairedVideoUrl =
          remote.videoUrl &&
          !remote.videoUrl.startsWith('blob:') &&
          (!local.videoUrl || local.videoUrl.startsWith('blob:')) &&
          remote.videoUrl !== local.videoUrl;
        if (
          remoteTime > localTime ||
          repairedVideoUrl ||
          (remote.likesCount || 0) !== (local.likesCount || 0) ||
          (remote.commentsCount || 0) !== (local.commentsCount || 0)
        ) {
          inMemoryVideos[idx] = {
            ...local,
            ...remote,
            videoUrl:
              (remote.videoUrl && !remote.videoUrl.startsWith('blob:') && !remote.videoUrl.startsWith('idb:')
                ? remote.videoUrl
                : local.videoUrl) || '',
            thumbnailUrl: remote.thumbnailUrl || local.thumbnailUrl || '',
            authorPhoto: remote.authorPhoto || local.authorPhoto || '',
            comments: local.comments || remote.comments || [],
          };
          changed = true;
        }
      } else {
        if (!remote.videoUrl && remote.userId !== auth.currentUser?.uid) continue;
        inMemoryVideos.push({ ...remote, comments: remote.comments || [] });
        changed = true;
      }
    }
    if (changed) {
      this.persistToLocalStorage();
      notifyListeners();
    }
  },

  async syncLocalVideosToPublicServer() {
    const deletedSet = getDeletedVideoIdSet();
    for (const v of inMemoryVideos) {
      if (!v?.id || deletedSet.has(v.id)) continue;
      const urlStr = String(v.videoUrl || '');
      if (urlStr.startsWith('blob:') || urlStr.startsWith('idb:')) {
        if (!inFlightVideoMediaUploads.has(v.id)) {
          inFlightVideoMediaUploads.add(v.id);
          getVideoBlob(v.id)
            .then(async (blob) => {
              if (!blob) return;
              const mediaUrl = await uploadVideoMediaToPublicServer(v.id, blob);
              if (mediaUrl) {
                v.videoUrl = mediaUrl;
                v.updatedAt = new Date().toISOString();
                this.persistToLocalStorage();
                notifyListeners();
                broadcastTabSync('videos', { id: v.id });
                await saveVideoToPublicServer(v).catch(() => false);
                await saveVideoToFirestore(v).catch(() => false);
              }
            })
            .catch(() => {})
            .finally(() => {
              inFlightVideoMediaUploads.delete(v.id);
            });
        }
        continue;
      }
      const pubKey = `${v.id}:${v.updatedAt || ''}:${urlStr}:${v.likesCount || 0}:${v.commentsCount || 0}`;
      if (syncedPublicVideoSessionKeys.has(pubKey)) continue;
      const ok = await saveVideoToPublicServer(v).catch(() => false);
      if (ok) syncedPublicVideoSessionKeys.add(pubKey);
    }
  },

  async syncLocalVideosToFirestore(options) {
    const uid = auth.currentUser?.uid;
    if (!uid || isFirestoreWritePaused()) return;
    const deletedSet = getDeletedVideoIdSet();
    let updatedLocal = false;
    for (const v of inMemoryVideos) {
      if (isFirestoreWritePaused()) break;
      if (!v?.id || deletedSet.has(v.id)) continue;
      if (v.id === 'demo_short_01' || v.id === 'demo_lesson_01') continue;
      const isGuestOwned = !v.userId || v.userId === 'guest_user';
      if (options?.guestOnly ? isGuestOwned : isGuestOwned || v.userId === uid) {
        const syncKey = `${uid}:${v.id}:${v.updatedAt || ''}:${v.likesCount || 0}:${v.videoUrl || ''}`;
        if (!isGuestOwned && syncedVideoSessionKeys.has(syncKey)) continue;
        if (isGuestOwned) {
          v.userId = uid;
          updatedLocal = true;
        }
        const ok = await saveVideoToFirestore(v, { skipIfUnchanged: true }).catch(() => false);
        if (ok) syncedVideoSessionKeys.add(syncKey);
      }
    }
    if (updatedLocal) {
      this.persistToLocalStorage();
      notifyListeners();
    }
  },

  getLikedVideoIds() {
    try {
      const uid = auth.currentUser?.uid || 'guest';
      const raw = localStorage.getItem(`${STORAGE_KEYS.LIKED_VIDEOS}_${uid}`);
      if (raw) return JSON.parse(raw);
    } catch {}
    return [];
  },

  persistToLocalStorage() {
    try { localStorage.setItem(STORAGE_KEYS.VIDEOS, JSON.stringify(inMemoryVideos)); } catch {}
  },

  notifyRefresh() {
    notifyListeners();
  },

  reloadFromLocalStorage() {
    if (typeof window === 'undefined') return;
    try {
      const deletedSet = getDeletedVideoIdSet();
      const raw = localStorage.getItem(STORAGE_KEYS.VIDEOS);
      const parsed = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed)) {
        inMemoryVideos = parsed.filter((v) => v?.id && !deletedSet.has(v.id));
        notifyListeners();
      }
    } catch {}
  },

  resetToDemoVideos() {
    try {
      const set = getDeletedVideoIdSet();
      set.delete('demo_short_01');
      set.delete('demo_lesson_01');
      localStorage.setItem(STORAGE_KEYS.DELETED_VIDEOS, JSON.stringify(Array.from(set)));
    } catch {}
    inMemoryVideos = [...DEMO_VIDEOS];
    this.persistToLocalStorage();
    notifyListeners();
  },

  clearAllVideos() {
    const ids = inMemoryVideos.map((v) => v.id).filter(Boolean);
    addDeletedVideoIds(ids);
    inMemoryVideos = [];
    this.persistToLocalStorage();
    notifyListeners();
    if (ids.length > 0) {
      deleteVideoBatchFromPublicServer(ids).catch(() => {});
      for (const id of ids) {
        deleteVideoBlob(id).catch(() => {});
        quietDeleteFirestoreDoc('videos', id).catch(() => {});
      }
    }
  },
};
