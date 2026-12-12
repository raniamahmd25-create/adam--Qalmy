import {
  auth,
  saveQuizToFirestore,
  saveQuizToPublicServer,
  deleteQuizFromFirestore,
  deleteQuizBatchFromPublicServer,
  quietDeleteFirestoreDoc,
  recordQuizAttemptInFirestore,
  isFirestoreWritePaused,
  broadcastTabSync,
} from './firebase.js';

const syncedQuizSessionKeys = new Set();
const syncedPublicQuizSessionKeys = new Set();
const STORAGE_KEYS = {
  QUIZZES: 'qalami_quizzes_store_v1',
  DELETED_QUIZZES: 'qalami_deleted_quizzes_v1',
};

function getDeletedQuizIdSet() {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.DELETED_QUIZZES);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string' && id) : []);
  } catch {
    return new Set();
  }
}

function addDeletedQuizIds(ids) {
  const set = getDeletedQuizIdSet();
  let added = false;
  for (const id of ids) {
    if (typeof id === 'string' && id && !set.has(id)) {
      set.add(id);
      added = true;
    }
  }
  if (added && typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEYS.DELETED_QUIZZES, JSON.stringify(Array.from(set).slice(-5000)));
    } catch {}
  }
  return set;
}

function normalizeQuizData(q) {
  if (!q || typeof q !== 'object') return q;
  const rawQuestions = Array.isArray(q.questions) ? q.questions : [];
  const questions = rawQuestions.map((item) => {
    const opts = Array.isArray(item?.options)
      ? item.options
      : Array.isArray(item?.choices)
        ? item.choices
        : [];
    return {
      ...item,
      options: opts,
      choices: opts,
    };
  });
  const mode = (q.durationMode || q.availabilityType) === 'temporary' || (q.durationMode || q.availabilityType) === 'timed'
    ? 'temporary'
    : 'always';
  const exp = q.expireDate || q.expiresAt || undefined;
  return {
    ...q,
    durationMode: mode,
    availabilityType: mode,
    expireDate: exp,
    expiresAt: exp,
    totalQuestions: Math.max(0, Math.round(Number(q.totalQuestions ?? questions.length ?? 0))),
    questions,
  };
}

let inMemoryQuizzes = [];

if (typeof window !== 'undefined') {
  const deletedSet = getDeletedQuizIdSet();
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.QUIZZES);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        inMemoryQuizzes = parsed.filter((q) => q?.id && !deletedSet.has(q.id)).map(normalizeQuizData);
      }
    }
  } catch {}
}

const listeners = [];
function notifyListeners() {
  const current = [...inMemoryQuizzes];
  listeners.forEach((fn) => {
    try { fn(current); } catch {}
  });
}

export const QuizService = {
  subscribe(listener) {
    listeners.push(listener);
    listener([...inMemoryQuizzes]);
    return () => {
      const idx = listeners.indexOf(listener);
      if (idx >= 0) listeners.splice(idx, 1);
    };
  },

  getAllQuizzes() {
    return [...inMemoryQuizzes];
  },

  getQuizzesByAuthor(authorOrUserId) {
    const term = String(authorOrUserId || '').trim().toLowerCase();
    return inMemoryQuizzes.filter((q) => q.userId === authorOrUserId || (q.author || '').trim().toLowerCase() === term);
  },

  saveQuiz(quizData) {
    const normalizedQuiz = normalizeQuizData({ ...quizData, updatedAt: new Date().toISOString() });
    const existingIndex = inMemoryQuizzes.findIndex((q) => q.id === normalizedQuiz.id);
    if (existingIndex >= 0) inMemoryQuizzes[existingIndex] = normalizedQuiz;
    else inMemoryQuizzes.unshift(normalizedQuiz);
    try { localStorage.setItem(STORAGE_KEYS.QUIZZES, JSON.stringify(inMemoryQuizzes)); } catch {}
    notifyListeners();
    broadcastTabSync('quizzes', { id: normalizedQuiz.id });
    saveQuizToFirestore(normalizedQuiz).catch(() => {});

    if (auth.currentUser) {
      auth.currentUser.getIdToken().then((token) => {
        fetch('/api/quizzes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            id: normalizedQuiz.id,
            userId: normalizedQuiz.userId,
            author: normalizedQuiz.author,
            authorPhoto: normalizedQuiz.authorPhoto || '',
            title: normalizedQuiz.title,
            description: normalizedQuiz.description || '',
            grade: normalizedQuiz.grade,
            durationMode: normalizedQuiz.durationMode,
            expireDate: normalizedQuiz.expireDate,
            totalQuestions: normalizedQuiz.totalQuestions,
            questionsJson: JSON.stringify(normalizedQuiz.questions),
            subject: normalizedQuiz.subject,
            attemptsCount: normalizedQuiz.attemptsCount || 0,
          }),
        }).catch(() => {});
      }).catch(() => {});
    }
    return normalizedQuiz;
  },

  deleteQuiz(quizId) {
    addDeletedQuizIds([quizId]);
    inMemoryQuizzes = inMemoryQuizzes.filter((q) => q.id !== quizId);
    try { localStorage.setItem(STORAGE_KEYS.QUIZZES, JSON.stringify(inMemoryQuizzes)); } catch {}
    notifyListeners();
    broadcastTabSync('quizzes', { id: quizId });
    deleteQuizFromFirestore(quizId).catch(() => {});
    if (auth.currentUser) {
      auth.currentUser.getIdToken().then((token) => {
        fetch(`/api/quizzes/${quizId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => {});
      }).catch(() => {});
    }
  },

  reconcileDeletedQuizzes(deletedIds) {
    if (!Array.isArray(deletedIds) || deletedIds.length === 0) return;
    const deletedSet = addDeletedQuizIds(deletedIds);
    const next = inMemoryQuizzes.filter((q) => !deletedSet.has(q.id));
    if (next.length !== inMemoryQuizzes.length) {
      inMemoryQuizzes = next;
      try { localStorage.setItem(STORAGE_KEYS.QUIZZES, JSON.stringify(inMemoryQuizzes)); } catch {}
      notifyListeners();
    }
  },

  clearAllQuizzes() {
    const ids = inMemoryQuizzes.map((q) => q.id).filter(Boolean);
    addDeletedQuizIds(ids);
    inMemoryQuizzes = [];
    try { localStorage.removeItem(STORAGE_KEYS.QUIZZES); } catch {}
    notifyListeners();
    broadcastTabSync('quizzes', {});
    if (ids.length > 0) {
      deleteQuizBatchFromPublicServer(ids).catch(() => {});
      for (const id of ids) quietDeleteFirestoreDoc('quizzes', id).catch(() => {});
    }
  },

  recordAttempt(quizId) {
    const q = inMemoryQuizzes.find((item) => item.id === quizId);
    if (q) {
      q.attemptsCount = (q.attemptsCount || 0) + 1;
      q.updatedAt = new Date().toISOString();
      try { localStorage.setItem(STORAGE_KEYS.QUIZZES, JSON.stringify(inMemoryQuizzes)); } catch {}
      notifyListeners();
      broadcastTabSync('quizzes', { id: quizId });
      saveQuizToPublicServer(q).catch(() => {});
      recordQuizAttemptInFirestore(quizId, q.attemptsCount, 1).catch(() => {});
    }
  },

  mergeCloudQuizzes(cloudQuizzes) {
    if (!Array.isArray(cloudQuizzes) || cloudQuizzes.length === 0) return;
    const deletedSet = getDeletedQuizIdSet();
    let changed = false;
    for (const rawRemote of cloudQuizzes) {
      if (!rawRemote?.id || deletedSet.has(rawRemote.id)) continue;
      const remote = normalizeQuizData(rawRemote);
      const idx = inMemoryQuizzes.findIndex((q) => q.id === remote.id);
      if (idx >= 0) {
        const local = inMemoryQuizzes[idx];
        const remoteUpdated = new Date(remote.updatedAt || remote.createdAt || 0).getTime();
        const localUpdated = new Date(local.updatedAt || local.createdAt || 0).getTime();
        const remoteAttempts = remote.attemptsCount || 0;
        const localAttempts = local.attemptsCount || 0;
        const remoteQuestionsLen = remote.questions?.length || 0;
        const localQuestionsLen = local.questions?.length || 0;
        const hasStructuralDiff =
          remoteUpdated > localUpdated ||
          remoteAttempts > localAttempts ||
          remoteQuestionsLen !== localQuestionsLen ||
          (remote.totalQuestions || 0) !== (local.totalQuestions || 0) ||
          (remote.title || '') !== (local.title || '') ||
          (remote.description || '') !== (local.description || '') ||
          (remote.grade || '') !== (local.grade || '') ||
          (remote.durationMode || '') !== (local.durationMode || '') ||
          (remote.expireDate || '') !== (local.expireDate || '') ||
          JSON.stringify(remote.questions || []) !== JSON.stringify(local.questions || []);
        if (hasStructuralDiff) {
          const preferRemoteContent = remoteUpdated >= localUpdated || remoteQuestionsLen > localQuestionsLen;
          inMemoryQuizzes[idx] = normalizeQuizData({
            ...(preferRemoteContent ? { ...local, ...remote } : { ...remote, ...local }),
            attemptsCount: Math.max(remoteAttempts, localAttempts),
            updatedAt:
              remoteUpdated >= localUpdated ? remote.updatedAt || remote.createdAt : local.updatedAt || local.createdAt,
          });
          changed = true;
        }
      } else {
        inMemoryQuizzes.push(remote);
        changed = true;
      }
    }
    if (changed) {
      inMemoryQuizzes.sort(
        (a, b) => new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime()
      );
      try { localStorage.setItem(STORAGE_KEYS.QUIZZES, JSON.stringify(inMemoryQuizzes)); } catch {}
      notifyListeners();
    }
  },

  reloadFromLocalStorage() {
    if (typeof window === 'undefined') return;
    try {
      const deletedSet = getDeletedQuizIdSet();
      const raw = localStorage.getItem(STORAGE_KEYS.QUIZZES);
      const parsed = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed)) {
        inMemoryQuizzes = parsed.filter((q) => q?.id && !deletedSet.has(q.id)).map(normalizeQuizData);
        notifyListeners();
      }
    } catch {}
  },

  async syncLocalQuizzesToPublicServer() {
    const deletedSet = getDeletedQuizIdSet();
    for (const q of inMemoryQuizzes) {
      if (!q?.id || deletedSet.has(q.id)) continue;
      const pubKey = `${q.id}:${q.updatedAt || ''}:${q.attemptsCount || 0}:${q.questions?.length || 0}`;
      if (syncedPublicQuizSessionKeys.has(pubKey)) continue;
      const ok = await saveQuizToPublicServer(q).catch(() => false);
      if (ok) syncedPublicQuizSessionKeys.add(pubKey);
    }
  },

  async syncLocalQuizzesToFirestore(options) {
    const uid = auth.currentUser?.uid;
    if (!uid || isFirestoreWritePaused()) return;
    const deletedSet = getDeletedQuizIdSet();
    let updatedLocal = false;
    for (const q of inMemoryQuizzes) {
      if (isFirestoreWritePaused()) break;
      if (!q?.id || deletedSet.has(q.id)) continue;
      const isGuestOwned = !q.userId || q.userId === 'guest_user';
      if (options?.guestOnly ? isGuestOwned : isGuestOwned || q.userId === uid) {
        const syncKey = `${uid}:${q.id}:${q.attemptsCount || 0}:${q.questions?.length || 0}:${q.updatedAt || ''}`;
        if (!isGuestOwned && syncedQuizSessionKeys.has(syncKey)) continue;
        if (isGuestOwned) {
          q.userId = uid;
          updatedLocal = true;
        }
        const ok = await saveQuizToFirestore(q, { skipIfUnchanged: true }).catch(() => false);
        if (ok) syncedQuizSessionKeys.add(syncKey);
      }
    }
    if (updatedLocal) {
      try { localStorage.setItem(STORAGE_KEYS.QUIZZES, JSON.stringify(inMemoryQuizzes)); } catch {}
      notifyListeners();
    }
  },
};
