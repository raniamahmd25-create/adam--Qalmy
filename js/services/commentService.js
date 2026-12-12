import {
  collection,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
} from 'firebase/firestore';
import {
  db,
  auth,
  saveCommentToPublicServer,
  deleteCommentFromPublicServer,
  fetchCommentsFromPublicServer,
  toggleLikeOnServer,
  saveUserPreferencesToFirestore,
  updateCommentLikeInFirestore,
  runFirestoreWrite,
  isFirestoreWritePaused,
  isQuotaExceededError,
  pauseFirestoreWritesForQuota,
  knownFirestoreCommentIds,
  broadcastTabSync,
} from './firebase.js';
import { VideoService } from './videoService.js';
import { PostService } from './postService.js';

const syncedCommentSessionIds = new Set();
const syncedPublicCommentSessionKeys = new Set();
const LIKED_COMMENTS_KEY = 'qalami_liked_comments_v1';
const DELETED_COMMENTS_KEY = 'qalami_deleted_comments_v1';
const COMMENTS_PREFIX = 'qalami_comments_';
const targetListeners = new Map();

function getDeletedCommentIdSet() {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(DELETED_COMMENTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string' && id) : []);
  } catch {
    return new Set();
  }
}

function addDeletedCommentIds(ids) {
  const set = getDeletedCommentIdSet();
  let added = false;
  for (const id of ids) {
    if (typeof id === 'string' && id && !set.has(id)) {
      set.add(id);
      added = true;
    }
  }
  if (added && typeof window !== 'undefined') {
    try { localStorage.setItem(DELETED_COMMENTS_KEY, JSON.stringify(Array.from(set).slice(-5000))); } catch {}
  }
  return set;
}

function getLikedCommentsStorageKey() {
  return `${LIKED_COMMENTS_KEY}_${auth.currentUser?.uid || 'guest'}`;
}
function getLocalLikedIds() {
  try {
    const raw = localStorage.getItem(getLikedCommentsStorageKey());
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}
function setLocalLikedIds(ids) {
  try { localStorage.setItem(getLikedCommentsStorageKey(), JSON.stringify(ids)); } catch {}
}

function getLocalCache(targetId) {
  try {
    const deletedSet = getDeletedCommentIdSet();
    const raw = localStorage.getItem(`${COMMENTS_PREFIX}${targetId}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((c) => c?.id && !deletedSet.has(c.id)) : [];
  } catch {
    return [];
  }
}

function setLocalCache(targetId, comments) {
  try {
    const deletedSet = getDeletedCommentIdSet();
    localStorage.setItem(`${COMMENTS_PREFIX}${targetId}`, JSON.stringify(comments.filter((c) => c?.id && !deletedSet.has(c.id))));
  } catch {}
}

function syncTargetCountToParent(targetId, comments) {
  if (!targetId) return;
  if (comments.some((c) => c.targetType === 'video') || VideoService.getAllVideos().some((v) => v.id === targetId)) {
    VideoService.syncCommentsCount(targetId, comments.length);
  }
  if (comments.some((c) => c.targetType === 'post') || PostService.getAllPosts().some((p) => p.id === targetId)) {
    PostService.syncCommentsCount(targetId, comments.length);
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent('qalami_comments_updated', { detail: { targetId, count: comments.length } }));
    } catch {}
  }
}

function hasCommentChanged(a, b) {
  return (
    (a.likesCount || 0) !== (b.likesCount || 0) ||
    a.content !== b.content ||
    a.userName !== b.userName ||
    (a.userPhotoURL || '') !== (b.userPhotoURL || '') ||
    (a.role || 'student') !== (b.role || 'student')
  );
}

function notifyTargetListeners(targetId) {
  const cached = getLocalCache(targetId);
  syncTargetCountToParent(targetId, cached);
  const subs = targetListeners.get(targetId);
  if (!subs || subs.size === 0) return;
  const likedIds = getLocalLikedIds();
  const payload = cached.map((c) => ({ ...c, likedByUser: likedIds.includes(c.id) }));
  subs.forEach((fn) => {
    try { fn(payload); } catch {}
  });
}

function getAllCachedTargetKeys() {
  if (typeof window === 'undefined') return [];
  const keys = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(COMMENTS_PREFIX)) keys.push(k);
    }
  } catch {}
  return keys;
}

export const CommentService = {
  getCommentsCount(targetId) {
    return targetId ? getLocalCache(targetId).length : 0;
  },

  subscribeToComments(targetId, onData) {
    const likedIds = getLocalLikedIds();
    let isDisposed = false;
    let subs = targetListeners.get(targetId);
    if (!subs) {
      subs = new Set();
      targetListeners.set(targetId, subs);
    }
    subs.add(onData);

    onData(getLocalCache(targetId).map((c) => ({ ...c, likedByUser: likedIds.includes(c.id) })));

    Promise.all([
      fetchCommentsFromPublicServer(targetId),
      fetch(`/api/comments?targetId=${encodeURIComponent(targetId)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ])
      .then(([pubRes, sqlRes]) => {
        if (isDisposed) return;
        if (pubRes.deletedCommentIds.length > 0) this.reconcileDeletedComments(pubRes.deletedCommentIds, targetId);
        const sqlComments = Array.isArray(sqlRes?.comments) ? sqlRes.comments : [];
        const combined = [...sqlComments, ...pubRes.comments];
        if (combined.length > 0) this.mergePublicComments(combined);
      })
      .catch(() => {});

    const q = query(collection(db, 'comments'), where('targetId', '==', targetId));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const deletedIdsFromFirestore = snapshot
          .docChanges()
          .filter((change) => change.type === 'removed')
          .map((change) => change.doc.id);
        if (deletedIdsFromFirestore.length > 0) addDeletedCommentIds(deletedIdsFromFirestore);

        const deletedSet = getDeletedCommentIdSet();
        const latestLiked = getLocalLikedIds();
        const firestoreMap = new Map();
        snapshot.forEach((snap) => {
          const data = snap.data();
          if (data?.id && !deletedSet.has(data.id)) {
            firestoreMap.set(data.id, { ...data, likedByUser: latestLiked.includes(data.id) });
          }
        });

        for (const lc of getLocalCache(targetId)) {
          if (lc?.id && !deletedSet.has(lc.id) && !firestoreMap.has(lc.id)) {
            firestoreMap.set(lc.id, { ...lc, likedByUser: latestLiked.includes(lc.id) });
          }
        }

        const merged = Array.from(firestoreMap.values()).sort(
          (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
        );
        setLocalCache(targetId, merged);
        syncTargetCountToParent(targetId, merged);
        onData(merged);
      },
      (error) => {
        if (isQuotaExceededError(error)) pauseFirestoreWritesForQuota(error);
        const local = getLocalCache(targetId).map((c) => ({ ...c, likedByUser: getLocalLikedIds().includes(c.id) }));
        onData(local);
      }
    );

    return () => {
      isDisposed = true;
      unsubscribe();
      const currentSubs = targetListeners.get(targetId);
      if (currentSubs) {
        currentSubs.delete(onData);
        if (currentSubs.size === 0) targetListeners.delete(targetId);
      }
    };
  },

  async addComment(params) {
    const user = auth.currentUser;
    const commentId = `cm_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const createdAt = new Date().toISOString();
    const newComment = {
      id: commentId,
      targetId: params.targetId,
      targetType: params.targetType,
      userId: user?.uid || 'guest_student',
      userName: params.userName || user?.displayName || 'طالب مجتهد',
      userPhotoURL: params.userPhotoURL || user?.photoURL || undefined,
      role: params.role || 'student',
      content: params.content.trim(),
      likesCount: 0,
      likedByUser: false,
      createdAt,
    };

    const currentLocal = getLocalCache(params.targetId);
    setLocalCache(params.targetId, [newComment, ...currentLocal]);
    notifyTargetListeners(params.targetId);
    broadcastTabSync('comments', { targetId: params.targetId });
    saveCommentToPublicServer(newComment).catch(() => {});

    if (user && !isFirestoreWritePaused()) {
      try {
        const commentRef = doc(db, 'comments', commentId);
        const validTargetType = ['video', 'document', 'post'].includes(params.targetType) ? params.targetType : 'post';
        const validRole = ['student', 'teacher', 'parent'].includes(newComment.role) ? newComment.role : 'student';
        const rawPhoto = typeof newComment.userPhotoURL === 'string' ? newComment.userPhotoURL.trim() : '';
        const safePhoto = rawPhoto.length <= 990000 ? rawPhoto : '';
        const safeContent = String(newComment.content || '').trim().slice(0, 2000);
        if (safeContent) {
          await runFirestoreWrite(() =>
            setDoc(commentRef, {
              id: commentId,
              targetId: String(params.targetId).slice(0, 128),
              targetType: validTargetType,
              userId: user.uid,
              userName: String(newComment.userName || 'طالب').trim().slice(0, 100) || 'طالب',
              userPhotoURL: safePhoto,
              role: validRole,
              content: safeContent,
              likesCount: 0,
              createdAt,
            })
          );
          knownFirestoreCommentIds.add(commentId);
        }
      } catch (err) {
        if (isQuotaExceededError(err)) pauseFirestoreWritesForQuota(err);
      }
    }

    fetch('/api/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: newComment.id,
        targetId: newComment.targetId,
        targetType: newComment.targetType,
        userId: newComment.userId,
        authorName: newComment.userName,
        authorPhoto: newComment.userPhotoURL,
        authorRole: newComment.role,
        content: newComment.content,
        reaction: null,
        likesCount: 0,
      }),
    }).catch(() => {});

    return newComment;
  },

  async deleteComment(commentId, targetId) {
    addDeletedCommentIds([commentId]);
    setLocalCache(targetId, getLocalCache(targetId).filter((c) => c.id !== commentId));
    notifyTargetListeners(targetId);
    broadcastTabSync('comments', { targetId });
    deleteCommentFromPublicServer(commentId, targetId).catch(() => {});
    knownFirestoreCommentIds.delete(commentId);

    if (auth.currentUser && !isFirestoreWritePaused() && /^[a-zA-Z0-9_-]{1,128}$/.test(commentId)) {
      try {
        const commentRef = doc(db, 'comments', commentId);
        const snap = await getDoc(commentRef);
        if (snap.exists() && snap.data()?.userId === auth.currentUser.uid) {
          await runFirestoreWrite(() => deleteDoc(commentRef));
        }
      } catch (err) {
        if (isQuotaExceededError(err)) pauseFirestoreWritesForQuota(err);
      }
    }
    fetch(`/api/comments/${commentId}`, { method: 'DELETE' }).catch(() => {});
  },

  mergePublicComments(comments) {
    if (!Array.isArray(comments) || comments.length === 0) return;
    const deletedSet = getDeletedCommentIdSet();
    const byTarget = new Map();
    for (const c of comments) {
      if (!c?.id || !c.targetId || deletedSet.has(c.id)) continue;
      const arr = byTarget.get(c.targetId) || [];
      arr.push(c);
      byTarget.set(c.targetId, arr);
    }
    for (const [targetId, incoming] of byTarget.entries()) {
      const local = getLocalCache(targetId);
      let changed = false;
      const next = [...local];
      for (const rc of incoming) {
        const existingIdx = next.findIndex((lc) => lc.id === rc.id);
        if (existingIdx >= 0) {
          const existing = next[existingIdx];
          if (hasCommentChanged(existing, rc)) {
            next[existingIdx] = { ...existing, ...rc, likedByUser: existing.likedByUser };
            changed = true;
          }
        } else {
          next.push(rc);
          changed = true;
        }
      }
      if (changed) {
        next.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        setLocalCache(targetId, next);
        notifyTargetListeners(targetId);
      } else {
        syncTargetCountToParent(targetId, next);
      }
    }
  },

  reconcileDeletedComments(deletedIds, targetIdHint) {
    if (!Array.isArray(deletedIds) || deletedIds.length === 0) return;
    const deletedSet = addDeletedCommentIds(deletedIds);
    if (typeof window === 'undefined') return;
    const touchedTargets = new Set();
    if (targetIdHint) touchedTargets.add(targetIdHint);
    try {
      for (const key of getAllCachedTargetKeys()) {
        const targetId = key.slice(COMMENTS_PREFIX.length);
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) continue;
        const filtered = parsed.filter((c) => c?.id && !deletedSet.has(c.id));
        if (filtered.length !== parsed.length) {
          localStorage.setItem(key, JSON.stringify(filtered));
          touchedTargets.add(targetId);
        }
      }
    } catch {}
    for (const targetId of touchedTargets) notifyTargetListeners(targetId);
  },

  getLikedCommentIds() { return getLocalLikedIds(); },
  setLikedCommentIdsForUser(likedIds) {
    if (!Array.isArray(likedIds)) return;
    setLocalLikedIds(Array.from(new Set(likedIds.filter((id) => typeof id === 'string' && id))));
    for (const targetId of targetListeners.keys()) notifyTargetListeners(targetId);
  },

  async toggleLikeComment(commentId, targetId) {
    const liked = getLocalLikedIds();
    const isNowLiked = !liked.includes(commentId);
    const delta = isNowLiked ? 1 : -1;
    const nextLiked = isNowLiked ? [...liked, commentId] : liked.filter((id) => id !== commentId);
    setLocalLikedIds(nextLiked);

    const currentLocal = getLocalCache(targetId);
    const comment = currentLocal.find((c) => c.id === commentId);
    let nextLikesCount = 0;
    if (comment) {
      nextLikesCount = Math.max(0, (comment.likesCount || 0) + delta);
      comment.likesCount = nextLikesCount;
      comment.likedByUser = isNowLiked;
      setLocalCache(targetId, currentLocal);
      notifyTargetListeners(targetId);
      broadcastTabSync('comments', { targetId });

      toggleLikeOnServer('comment', commentId, isNowLiked, nextLikesCount)
        .then((res) => {
          if (res.success && typeof res.likesCount === 'number' && (res.likesCount > 0 || !isNowLiked)) {
            const list = getLocalCache(targetId);
            const target = list.find((c) => c.id === commentId);
            if (target && target.likesCount !== res.likesCount) {
              target.likesCount = res.likesCount;
              setLocalCache(targetId, list);
              notifyTargetListeners(targetId);
            }
          } else if (res.success && res.likesCount === 0 && isNowLiked) {
            saveCommentToPublicServer(comment).catch(() => {});
          }
          if (res.success && Array.isArray(res.likedIds)) this.setLikedCommentIdsForUser(res.likedIds);
        })
        .catch(() => saveCommentToPublicServer(comment).catch(() => {}));
    } else {
      broadcastTabSync('comments', { targetId });
    }

    saveUserPreferencesToFirestore({ likedCommentIds: nextLiked }).catch(() => {});
    updateCommentLikeInFirestore(commentId, nextLikesCount, delta).catch(() => {});
    return isNowLiked;
  },

  reloadTargetFromCache(targetId) {
    if (!targetId) return;
    notifyTargetListeners(targetId);
  },

  async syncLocalCommentsToPublicServer() {
    const deletedSet = getDeletedCommentIdSet();
    for (const key of getAllCachedTargetKeys()) {
      const targetId = key.slice(COMMENTS_PREFIX.length);
      for (const c of getLocalCache(targetId)) {
        if (!c?.id || deletedSet.has(c.id)) continue;
        const pubKey = `${c.id}:${c.likesCount || 0}:${c.content || ''}`;
        if (syncedPublicCommentSessionKeys.has(pubKey)) continue;
        const ok = await saveCommentToPublicServer(c).catch(() => false);
        if (ok) syncedPublicCommentSessionKeys.add(pubKey);
      }
    }
  },

  async syncLocalCommentsToFirestore(options) {
    const uid = auth.currentUser?.uid;
    if (!uid || isFirestoreWritePaused()) return;
    const deletedSet = getDeletedCommentIdSet();
    for (const key of getAllCachedTargetKeys()) {
      if (isFirestoreWritePaused()) break;
      const targetId = key.slice(COMMENTS_PREFIX.length);
      const list = getLocalCache(targetId);
      let updatedCache = false;
      for (const c of list) {
        if (isFirestoreWritePaused()) break;
        if (!c?.id || deletedSet.has(c.id) || !c.content?.trim()) continue;
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(c.id) || !/^[a-zA-Z0-9_-]{1,128}$/.test(String(c.targetId || ''))) continue;
        const isGuestOwned = !c.userId || c.userId === 'guest_student' || c.userId === 'guest_user' || c.userId === 'public_publisher';
        if (options?.guestOnly ? !isGuestOwned : !isGuestOwned && c.userId !== uid) continue;
        if (knownFirestoreCommentIds.has(c.id) || syncedCommentSessionIds.has(`${uid}:${c.id}`)) continue;
        try {
          const commentRef = doc(db, 'comments', c.id);
          const snap = await getDoc(commentRef);
          if (snap.exists()) {
            const remoteLikes = Math.max(0, Math.round(Number(snap.data()?.likesCount) || 0));
            const localLikes = Math.max(0, Math.round(Number(c.likesCount) || 0));
            if (localLikes > remoteLikes) {
              updateCommentLikeInFirestore(c.id, localLikes).catch(() => {});
            }
            knownFirestoreCommentIds.add(c.id);
            syncedCommentSessionIds.add(`${uid}:${c.id}`);
            continue;
          }
          if (isGuestOwned) {
            c.userId = uid;
            updatedCache = true;
          }
          await runFirestoreWrite(() =>
            setDoc(commentRef, {
              id: c.id,
              targetId: String(c.targetId).slice(0, 128),
              targetType: c.targetType === 'document' ? 'document' : c.targetType === 'post' ? 'post' : 'video',
              userId: uid,
              userName: String(c.userName || 'طالب').trim().slice(0, 100) || 'طالب',
              userPhotoURL: String(c.userPhotoURL || '').slice(0, 990000),
              role: ['student', 'teacher', 'parent'].includes(c.role || '') ? c.role : 'student',
              content: String(c.content || '').trim().slice(0, 2000),
              likesCount: Math.max(0, Math.round(Number(c.likesCount) || 0)),
              createdAt: c.createdAt || new Date().toISOString(),
            })
          );
          knownFirestoreCommentIds.add(c.id);
          syncedCommentSessionIds.add(`${uid}:${c.id}`);
        } catch (err) {
          if (isQuotaExceededError(err)) {
            pauseFirestoreWritesForQuota(err);
            break;
          }
        }
      }
      if (updatedCache) {
        setLocalCache(targetId, list);
        notifyTargetListeners(targetId);
      }
    }
  },
};
