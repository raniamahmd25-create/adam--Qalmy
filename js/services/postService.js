import {
  auth,
  compressDataUrlForCloud,
  savePostToFirestore,
  savePostToPublicServer,
  uploadPostAudioToPublicServer,
  updatePostEngagementInFirestore,
  deletePostFromFirestore,
  toggleLikeOnServer,
  saveUserPreferencesToFirestore,
  isFirestoreWritePaused,
  broadcastTabSync,
} from './firebase.js';
import { storeVideoBlob, getVideoBlob, deleteVideoBlob } from './videoStorage.js';

const syncedPostSessionKeys = new Set();
const syncedPublicPostSessionKeys = new Set();
const STORAGE_KEYS = {
  POSTS: 'qalami_posts_store_v1',
  LIKED_POSTS: 'qalami_liked_posts_v1',
  DELETED_POSTS: 'qalami_deleted_posts_v1',
};

export const BUILTIN_MUSIC_TRACKS = [
  {
    id: 'builtin_lofi_calm',
    titleAr: 'موسيقى هادئة للمذاكرة',
    titleEn: 'Calm Study Lo-Fi',
    artistAr: 'ألحان قلمي',
    artistEn: 'Qalami Sounds',
    notesHz: [261.63, 329.63, 392.0, 493.88, 392.0, 329.63, 293.66, 349.23],
    tempoMs: 420,
    waveform: 'sine',
  },
  {
    id: 'builtin_soft_piano',
    titleAr: 'عزف بيانو دافئ',
    titleEn: 'Warm Soft Piano',
    artistAr: 'استوديو الهدوء',
    artistEn: 'Quiet Studio',
    notesHz: [220.0, 261.63, 329.63, 440.0, 392.0, 329.63, 293.66, 261.63],
    tempoMs: 380,
    waveform: 'triangle',
  },
  {
    id: 'builtin_acoustic_oud',
    titleAr: 'تقاسيم شرقية هادئة',
    titleEn: 'Eastern Acoustic Melody',
    artistAr: 'أوتار الشرق',
    artistEn: 'Eastern Strings',
    notesHz: [293.66, 311.13, 392.0, 440.0, 466.16, 440.0, 392.0, 329.63],
    tempoMs: 340,
    waveform: 'triangle',
  },
  {
    id: 'builtin_focus_chill',
    titleAr: 'إيقاع تركيز وإنجاز',
    titleEn: 'Deep Focus Groove',
    artistAr: 'نغمات الإبداع',
    artistEn: 'Creative Beats',
    notesHz: [196.0, 246.94, 293.66, 392.0, 329.63, 293.66, 246.94, 196.0],
    tempoMs: 310,
    waveform: 'sine',
  },
];

const generatedTrackUrlCache = new Map();
const postAudioBlobUrlCache = new Map();

export function buildBuiltInTrackWavBlob(trackId) {
  const track = BUILTIN_MUSIC_TRACKS.find((t) => t.id === trackId);
  if (!track) return null;
  const sampleRate = 22050;
  const noteSec = track.tempoMs / 1000;
  const totalNotes = track.notesHz.length * 2;
  const totalDurationSec = noteSec * totalNotes;
  const numSamples = Math.floor(sampleRate * totalDurationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  const samplesPerNote = Math.floor(sampleRate * noteSec);
  for (let i = 0; i < numSamples; i++) {
    const noteIdx = Math.floor(i / samplesPerNote) % track.notesHz.length;
    const freq = track.notesHz[noteIdx];
    const localSample = i % samplesPerNote;
    const localT = localSample / samplesPerNote;
    const t = i / sampleRate;
    const env = Math.min(1, localT / 0.08) * Math.exp(-3.2 * localT);
    let wave = 0;
    if (track.waveform === 'triangle') {
      const phase = (t * freq) % 1;
      wave = (2 * Math.abs(2 * phase - 1) - 1) * 0.55 + Math.sin(2 * Math.PI * freq * t) * 0.45;
    } else {
      wave = Math.sin(2 * Math.PI * freq * t) * 0.75 + Math.sin(2 * Math.PI * (freq * 0.5) * t) * 0.25;
    }
    const sampleVal = Math.max(-1, Math.min(1, wave * env * 0.42));
    view.setInt16(44 + i * 2, Math.floor(sampleVal * 32767), true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export function getBuiltInTrackPlayableUrl(trackId) {
  const existing = generatedTrackUrlCache.get(trackId);
  if (existing) return existing;
  const blob = buildBuiltInTrackWavBlob(trackId);
  if (!blob) return '';
  const url = URL.createObjectURL(blob);
  generatedTrackUrlCache.set(trackId, url);
  return url;
}

export async function resolvePostAudioUrl(post) {
  if (!post?.audioUrl) return '';
  const url = post.audioUrl.trim();
  if (!url) return '';
  if (url.startsWith('builtin:')) return getBuiltInTrackPlayableUrl(url.slice('builtin:'.length));
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:')) return url;
  if (postAudioBlobUrlCache.has(post.id)) return postAudioBlobUrlCache.get(post.id);
  const localBlob = await getVideoBlob(`post_audio_${post.id}`);
  if (localBlob) {
    try {
      const liveUrl = URL.createObjectURL(localBlob);
      postAudioBlobUrlCache.set(post.id, liveUrl);
      return liveUrl;
    } catch {}
  }
  if (url.startsWith('/api/public-posts/')) return url;
  if (url.startsWith('idb:')) return `/api/public-posts/${encodeURIComponent(post.id)}/audio`;
  return url;
}

function getDeletedPostIdSet() {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.DELETED_POSTS);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string' && id) : []);
  } catch {
    return new Set();
  }
}

function addDeletedPostIds(ids) {
  const set = getDeletedPostIdSet();
  let added = false;
  for (const id of ids) {
    if (typeof id === 'string' && id && !set.has(id)) {
      set.add(id);
      added = true;
    }
  }
  if (added && typeof window !== 'undefined') {
    try { localStorage.setItem(STORAGE_KEYS.DELETED_POSTS, JSON.stringify(Array.from(set).slice(-5000))); } catch {}
  }
  return set;
}

let inMemoryPosts = [];
if (typeof window !== 'undefined') {
  const deletedSet = getDeletedPostIdSet();
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.POSTS);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) inMemoryPosts = parsed.filter((p) => p?.id && !deletedSet.has(p.id));
  } catch {}
}

const listeners = [];
function persistToLocalStorage() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEYS.POSTS, JSON.stringify(inMemoryPosts));
  } catch {
    try {
      const compact = inMemoryPosts.slice(0, 40).map((p) => ({
        ...p,
        bgImageUrl: p.bgImageUrl && p.bgImageUrl.length > 180000 ? '' : p.bgImageUrl,
        imageUrl: p.imageUrl && p.imageUrl.length > 180000 ? '' : p.imageUrl,
      }));
      localStorage.setItem(STORAGE_KEYS.POSTS, JSON.stringify(compact));
    } catch {}
  }
}

function notifyListeners() {
  const snapshot = [...inMemoryPosts];
  listeners.forEach((fn) => {
    try { fn(snapshot); } catch {}
  });
}

function getLikedPostsStorageKey() {
  return `${STORAGE_KEYS.LIKED_POSTS}_${auth.currentUser?.uid || 'guest'}`;
}
function getLikedPostIds() {
  try {
    const raw = localStorage.getItem(getLikedPostsStorageKey());
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function setLikedPostIds(ids) {
  try { localStorage.setItem(getLikedPostsStorageKey(), JSON.stringify(ids)); } catch {}
}

export const PostService = {
  subscribe(listener) {
    listeners.push(listener);
    listener([...inMemoryPosts]);
    return () => {
      const idx = listeners.indexOf(listener);
      if (idx >= 0) listeners.splice(idx, 1);
    };
  },

  getAllPosts() {
    const likedIds = getLikedPostIds();
    return [...inMemoryPosts]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((p) => ({ ...p, likedByUser: likedIds.includes(p.id) }));
  },

  notifyRefresh() { notifyListeners(); },

  reloadFromLocalStorage() {
    if (typeof window === 'undefined') return;
    try {
      const deletedSet = getDeletedPostIdSet();
      const raw = localStorage.getItem(STORAGE_KEYS.POSTS);
      const parsed = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed)) {
        inMemoryPosts = parsed.filter((p) => p?.id && !deletedSet.has(p.id));
        notifyListeners();
      }
    } catch {}
  },

  getPostsByAuthor(authorOrUserIds, strictUserIdOnly = false) {
    const keys = (Array.isArray(authorOrUserIds) ? authorOrUserIds : [authorOrUserIds])
      .map((k) => String(k || '').trim())
      .filter(Boolean);
    if (keys.length === 0) return [];
    const lowerKeys = new Set(keys.map((k) => k.toLowerCase()));
    return this.getAllPosts().filter((p) => {
      if (strictUserIdOnly) return keys.includes(p.userId);
      return (
        keys.includes(p.userId) ||
        lowerKeys.has((p.userId || '').toLowerCase()) ||
        lowerKeys.has((p.authorName || '').trim().toLowerCase())
      );
    });
  },

  async createPost(params) {
    const user = auth.currentUser;
    if (!user) throw new Error('يجب تسجيل الدخول أولاً قبل نشر بوست على صفحتك الشخصية');

    const postId = `post_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const nowIso = new Date().toISOString();

    let safeBgImageUrl = '';
    if (params.bgImageUrl && params.bgImageUrl.trim()) {
      const compressedBg = await compressDataUrlForCloud(params.bgImageUrl.trim(), 1280, 450000);
      safeBgImageUrl = compressedBg || params.bgImageUrl.slice(0, 740000);
    }

    let safeImageUrl = '';
    if (params.imageDataUrl && params.imageDataUrl.trim()) {
      const maxImageBytes = safeBgImageUrl ? 420000 : 620000;
      const compressed = await compressDataUrlForCloud(params.imageDataUrl.trim(), 1440, maxImageBytes);
      safeImageUrl = compressed || params.imageDataUrl.slice(0, 740000);
    }

    let safeAudioUrl = (params.audioUrl || '').trim();
    let audioTitle = (params.audioTitle || '').trim();
    const audioArtist = (params.audioArtist || '').trim();

    if (params.audioFile) {
      const file = params.audioFile;
      if (!audioTitle) audioTitle = file.name.replace(/\.[^/.]+$/, '');
      await storeVideoBlob(`post_audio_${postId}`, file);
      postAudioBlobUrlCache.set(postId, URL.createObjectURL(file));
      const remoteUrl = await uploadPostAudioToPublicServer(postId, file);
      safeAudioUrl = remoteUrl || `idb:post_audio_${postId}`;
    }

    const newPost = {
      id: postId,
      userId: user.uid,
      authorName: (params.authorName || user.displayName || 'مستخدم').trim().slice(0, 100),
      authorPhoto: (params.authorPhoto || user.photoURL || '').slice(0, 195000),
      authorRole: params.authorRole || 'student',
      content: (params.content || '').trim().slice(0, 5000),
      bgStyle: safeBgImageUrl ? 'custom_image' : (params.bgStyle || 'default'),
      bgImageUrl: safeBgImageUrl,
      imageUrl: safeImageUrl,
      audioUrl: safeAudioUrl,
      audioTitle: audioTitle.slice(0, 200),
      audioArtist: audioArtist.slice(0, 100),
      likesCount: 0,
      likedByUser: false,
      commentsCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (!newPost.content && !newPost.bgImageUrl && !newPost.imageUrl && !newPost.audioUrl) {
      throw new Error('يرجى كتابة كلام أو رفع صورة أو إضافة خلفية أو اختيار أغنية للنشر');
    }

    inMemoryPosts.unshift(newPost);
    persistToLocalStorage();
    notifyListeners();
    broadcastTabSync('posts', { id: newPost.id });
    await savePostToFirestore(newPost);
    return newPost;
  },

  async updatePost(postId, updates) {
    const idx = inMemoryPosts.findIndex((p) => p.id === postId);
    if (idx < 0) return;
    const current = inMemoryPosts[idx];
    const updated = {
      ...current,
      ...(updates.content !== undefined ? { content: updates.content.trim().slice(0, 5000) } : {}),
      ...(updates.bgStyle !== undefined ? { bgStyle: updates.bgStyle } : {}),
      ...(updates.bgImageUrl !== undefined ? { bgImageUrl: updates.bgImageUrl } : {}),
      ...(updates.audioTitle !== undefined ? { audioTitle: updates.audioTitle.trim().slice(0, 200) } : {}),
      ...(updates.audioArtist !== undefined ? { audioArtist: updates.audioArtist.trim().slice(0, 100) } : {}),
      updatedAt: new Date().toISOString(),
    };
    inMemoryPosts[idx] = updated;
    persistToLocalStorage();
    notifyListeners();
    broadcastTabSync('posts', { id: postId });
    await savePostToFirestore(updated);
  },

  async deletePost(postId) {
    addDeletedPostIds([postId]);
    inMemoryPosts = inMemoryPosts.filter((p) => p.id !== postId);
    persistToLocalStorage();
    const cachedUrl = postAudioBlobUrlCache.get(postId);
    if (cachedUrl) {
      try { URL.revokeObjectURL(cachedUrl); } catch {}
      postAudioBlobUrlCache.delete(postId);
    }
    deleteVideoBlob(`post_audio_${postId}`).catch(() => {});
    notifyListeners();
    broadcastTabSync('posts', { id: postId });
    await deletePostFromFirestore(postId);
  },

  getLikedPostIds() { return getLikedPostIds(); },
  setLikedPostIdsForUser(likedIds) {
    if (!Array.isArray(likedIds)) return;
    setLikedPostIds(Array.from(new Set(likedIds.filter((id) => typeof id === 'string' && id))));
    notifyListeners();
  },

  toggleLike(postId) {
    const likedIds = getLikedPostIds();
    const isAlreadyLiked = likedIds.includes(postId);
    const nextLikedIds = isAlreadyLiked ? likedIds.filter((id) => id !== postId) : [...likedIds, postId];
    setLikedPostIds(nextLikedIds);

    const idx = inMemoryPosts.findIndex((p) => p.id === postId);
    if (idx >= 0) {
      const likesDelta = isAlreadyLiked ? -1 : 1;
      const nextCount = Math.max(0, (inMemoryPosts[idx].likesCount || 0) + likesDelta);
      const nextLiked = !isAlreadyLiked;
      inMemoryPosts[idx] = {
        ...inMemoryPosts[idx],
        likesCount: nextCount,
        likedByUser: nextLiked,
        updatedAt: new Date().toISOString(),
      };
      persistToLocalStorage();
      notifyListeners();
      broadcastTabSync('posts', { id: postId });

      toggleLikeOnServer('post', postId, nextLiked, nextCount)
        .then((res) => {
          if (res.success && typeof res.likesCount === 'number' && (res.likesCount > 0 || !nextLiked)) {
            const curIdx = inMemoryPosts.findIndex((p) => p.id === postId);
            if (curIdx >= 0 && inMemoryPosts[curIdx].likesCount !== res.likesCount) {
              inMemoryPosts[curIdx] = { ...inMemoryPosts[curIdx], likesCount: res.likesCount };
              persistToLocalStorage();
              notifyListeners();
            }
          } else if (res.success && res.likesCount === 0 && nextLiked) {
            savePostToPublicServer(inMemoryPosts[idx]).catch(() => {});
          }
          if (res.success && Array.isArray(res.likedIds)) this.setLikedPostIdsForUser(res.likedIds);
        })
        .catch(() => savePostToPublicServer(inMemoryPosts[idx]).catch(() => {}));

      updatePostEngagementInFirestore(postId, { likesCount: nextCount, likesDelta }).catch(() => {});
      saveUserPreferencesToFirestore({ likedPostIds: nextLikedIds }).catch(() => {});
    }
    return !isAlreadyLiked;
  },

  syncCommentsCount(postId, count) {
    const idx = inMemoryPosts.findIndex((p) => p.id === postId);
    if (idx >= 0 && inMemoryPosts[idx].commentsCount !== count) {
      inMemoryPosts[idx] = { ...inMemoryPosts[idx], commentsCount: Math.max(0, count), updatedAt: new Date().toISOString() };
      persistToLocalStorage();
      notifyListeners();
      broadcastTabSync('posts', { id: postId });
      savePostToPublicServer(inMemoryPosts[idx]).catch(() => {});
      updatePostEngagementInFirestore(postId, { commentsCount: count }).catch(() => {});
    }
  },

  mergeCloudPosts(cloudPosts) {
    if (!Array.isArray(cloudPosts) || cloudPosts.length === 0) return;
    const deletedSet = getDeletedPostIdSet();
    let changed = false;
    for (const cp of cloudPosts) {
      if (!cp?.id || deletedSet.has(cp.id)) continue;
      const existingIdx = inMemoryPosts.findIndex((lp) => lp.id === cp.id);
      if (existingIdx >= 0) {
        const lp = inMemoryPosts[existingIdx];
        const remoteNewer =
          new Date(cp.updatedAt || cp.createdAt || 0).getTime() >
          new Date(lp.updatedAt || lp.createdAt || 0).getTime();
        if (
          remoteNewer ||
          (cp.likesCount || 0) !== (lp.likesCount || 0) ||
          (cp.commentsCount || 0) !== (lp.commentsCount || 0) ||
          (!lp.audioUrl && cp.audioUrl) ||
          (!lp.bgImageUrl && cp.bgImageUrl) ||
          (!lp.imageUrl && cp.imageUrl)
        ) {
          inMemoryPosts[existingIdx] = {
            ...lp,
            ...cp,
            audioUrl: cp.audioUrl && !cp.audioUrl.startsWith('blob:') ? cp.audioUrl : lp.audioUrl,
            bgImageUrl: cp.bgImageUrl && !cp.bgImageUrl.startsWith('blob:') ? cp.bgImageUrl : lp.bgImageUrl,
            imageUrl: cp.imageUrl && !cp.imageUrl.startsWith('blob:') ? cp.imageUrl : lp.imageUrl,
            likedByUser: lp.likedByUser,
          };
          changed = true;
        }
      } else {
        inMemoryPosts.push(cp);
        changed = true;
      }
    }
    if (changed) {
      inMemoryPosts.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      persistToLocalStorage();
      notifyListeners();
    }
  },

  reconcileDeletedPosts(deletedIds) {
    if (!Array.isArray(deletedIds) || deletedIds.length === 0) return;
    const deletedSet = addDeletedPostIds(deletedIds);
    const next = inMemoryPosts.filter((p) => !deletedSet.has(p.id));
    if (next.length !== inMemoryPosts.length) {
      inMemoryPosts = next;
      persistToLocalStorage();
      notifyListeners();
    }
  },

  async syncLocalPostsToPublicServer() {
    const deletedSet = getDeletedPostIdSet();
    for (const p of inMemoryPosts) {
      if (!p?.id || deletedSet.has(p.id)) continue;
      const pubKey = `${p.id}:${p.updatedAt || ''}:${p.likesCount || 0}:${p.commentsCount || 0}:${p.audioUrl || ''}`;
      if (syncedPublicPostSessionKeys.has(pubKey)) continue;
      const ok = await savePostToPublicServer(p).catch(() => false);
      if (ok) syncedPublicPostSessionKeys.add(pubKey);
    }
  },

  async syncLocalPostsToFirestore() {
    if (!auth.currentUser || isFirestoreWritePaused()) return;
    const uid = auth.currentUser.uid;
    const deletedSet = getDeletedPostIdSet();
    for (const p of inMemoryPosts) {
      if (isFirestoreWritePaused()) break;
      if (!p?.id || deletedSet.has(p.id) || p.userId !== uid) continue;
      const syncKey = `${uid}:${p.id}:${p.updatedAt || ''}:${p.likesCount || 0}:${p.commentsCount || 0}`;
      if (syncedPostSessionKeys.has(syncKey)) continue;
      const ok = await savePostToFirestore(p, { skipIfUnchanged: true }).catch(() => false);
      if (ok) syncedPostSessionKeys.add(syncKey);
    }
  },
};
