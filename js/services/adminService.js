import { auth } from './firebase.js';
import { StorageService } from './storage.js';
import { VideoService } from './videoService.js';
import { QuizService } from './quizService.js';
import { PostService } from './postService.js';
import { CommentService } from './commentService.js';

let adminSessionToken = null;
const BAN_CACHE_KEY = 'qalami_banned_identity_v1';

function requireTokenHeader() {
  if (!adminSessionToken) throw new Error('يرجى إدخال كلمة سر لوحة الأدمن أولاً');
  return { Authorization: `Bearer ${adminSessionToken}` };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 4000) {
  if (typeof AbortController === 'undefined') {
    return fetch(url, options);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function readBanCache() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(BAN_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return {
        uid: typeof parsed.uid === 'string' ? parsed.uid : undefined,
        email: typeof parsed.email === 'string' ? parsed.email : undefined,
        banned: Boolean(parsed.banned),
        bannedAt: parsed.bannedAt || null,
      };
    }
  } catch {}
  return null;
}

export function saveBanCache(record) {
  if (typeof window === 'undefined') return;
  try { localStorage.setItem(BAN_CACHE_KEY, JSON.stringify(record)); } catch {}
}

export function clearBanCache() {
  if (typeof window === 'undefined') return;
  try { localStorage.removeItem(BAN_CACHE_KEY); } catch {}
}

export const AdminService = {
  readBanCache,
  saveBanCache,
  clearBanCache,
  isUnlocked() { return Boolean(adminSessionToken); },
  lock() {
    const token = adminSessionToken;
    adminSessionToken = null;
    if (token && typeof fetch !== 'undefined') {
      fetch('/api/admin/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
    }
  },

  async login(password) {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.token) throw new Error(data?.error || 'كلمة السر غير صحيحة');
    adminSessionToken = String(data.token);
  },

  async fetchUsers() {
    const res = await fetch('/api/admin/users', { headers: { ...requireTokenHeader() } });
    if (res.status === 401) {
      adminSessionToken = null;
      throw new Error('انتهت جلسة الأدمن، يرجى إدخال كلمة السر مجدداً');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) throw new Error(data?.error || 'تعذر تحميل قائمة المستخدمين');
    const rawList = Array.isArray(data.users) ? data.users : [];
    return rawList.map((u) => {
      const isB = Boolean(u?.banned ?? u?.isBanned);
      return { ...u, banned: isB, isBanned: isB };
    });
  },

  async banUser(target) {
    const uid = target?.userId || target?.uid || '';
    const payload = {
      userId: uid || undefined,
      uid: uid || undefined,
      email: target?.email || undefined,
      name: target?.name || undefined,
    };
    const res = await fetch('/api/admin/users/ban', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...requireTokenHeader() },
      body: JSON.stringify(payload),
    });
    if (res.status === 401) {
      adminSessionToken = null;
      throw new Error('انتهت جلسة الأدمن، يرجى إدخال كلمة السر مجدداً');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) throw new Error(data?.error || 'تعذر حظر المستخدم');
  },

  async unbanUser(target) {
    const uid = target?.userId || target?.uid || '';
    const payload = {
      userId: uid || undefined,
      uid: uid || undefined,
      email: target?.email || undefined,
    };
    const res = await fetch('/api/admin/users/unban', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...requireTokenHeader() },
      body: JSON.stringify(payload),
    });
    if (res.status === 401) {
      adminSessionToken = null;
      throw new Error('انتهت جلسة الأدمن، يرجى إدخال كلمة السر مجدداً');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) throw new Error(data?.error || 'تعذر فك حظر المستخدم');
  },

  async fetchAllContent() {
    const res = await fetch('/api/admin/content', { headers: { ...requireTokenHeader() } });
    if (res.status === 401) {
      adminSessionToken = null;
      throw new Error('انتهت جلسة الأدمن، يرجى إدخال كلمة السر مجدداً');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) throw new Error(data?.error || 'تعذر تحميل محتويات الموقع');

    const docMap = new Map();
    for (const d of Array.isArray(data.documents) ? data.documents : []) if (d?.id) docMap.set(d.id, d);
    for (const d of StorageService.getDocuments()) if (d?.id && !docMap.has(d.id)) docMap.set(d.id, d);

    const videoMap = new Map();
    for (const v of Array.isArray(data.videos) ? data.videos : []) if (v?.id) videoMap.set(v.id, v);
    for (const v of VideoService.getAllVideos()) if (v?.id && !videoMap.has(v.id)) videoMap.set(v.id, v);

    const quizMap = new Map();
    for (const q of Array.isArray(data.quizzes) ? data.quizzes : []) if (q?.id) quizMap.set(q.id, q);
    for (const q of QuizService.getAllQuizzes()) if (q?.id && !quizMap.has(q.id)) quizMap.set(q.id, q);

    const postMap = new Map();
    for (const p of Array.isArray(data.posts) ? data.posts : []) if (p?.id) postMap.set(p.id, p);
    for (const p of PostService.getAllPosts()) if (p?.id && !postMap.has(p.id)) postMap.set(p.id, p);

    const commentMap = new Map();
    for (const c of Array.isArray(data.comments) ? data.comments : []) if (c?.id) commentMap.set(c.id, c);

    const items = [];
    for (const d of docMap.values()) {
      items.push({
        kind: 'document',
        id: d.id,
        title: d.title || 'مذكرة دراسية',
        author: d.author || 'ناشر',
        userId: d.userId,
        subject: d.customSubjectName || d.subject,
        subLabel: `مذكرة • ${d.pages?.length || 1} صفحة`,
        createdAt: d.updatedAt || d.createdAt,
      });
    }
    for (const v of videoMap.values()) {
      items.push({
        kind: 'video',
        id: v.id,
        title: v.title || 'فيديو تعليمي',
        author: v.author || 'ناشر',
        userId: v.userId,
        subject: v.subject,
        subLabel: v.type === 'lesson' ? 'درس تعليمي' : 'فيديو Shorts',
        createdAt: v.updatedAt || v.createdAt,
      });
    }
    for (const q of quizMap.values()) {
      items.push({
        kind: 'quiz',
        id: q.id,
        title: q.title || 'أسئلة تفاعلية',
        author: q.author || 'معلم',
        userId: q.userId,
        subject: q.subject,
        subLabel: `أسئلة تفاعلية • ${q.totalQuestions || q.questions?.length || 0} سؤال`,
        createdAt: q.createdAt,
      });
    }
    for (const p of postMap.values()) {
      const preview = (p.content || '').trim().slice(0, 70) || (p.audioTitle ? `🎵 ${p.audioTitle}` : 'منشور بصورة');
      items.push({
        kind: 'post',
        id: p.id,
        title: preview,
        author: p.authorName || 'عضو',
        userId: p.userId,
        subLabel: 'بوست / منشور',
        createdAt: p.updatedAt || p.createdAt,
      });
    }
    for (const c of commentMap.values()) {
      items.push({
        kind: 'comment',
        id: c.id,
        title: (c.content || '').trim().slice(0, 80) || 'تعليق',
        author: c.userName || 'طالب',
        userId: c.userId,
        subLabel: c.targetType === 'document' ? 'تعليق مذكرة' : c.targetType === 'post' ? 'تعليق بوست' : 'تعليق فيديو',
        createdAt: c.createdAt,
      });
    }
    items.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    return items;
  },

  async deleteContentItem(kind, id) {
    const res = await fetch(`/api/admin/content/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { ...requireTokenHeader() },
    });
    if (res.status === 401) {
      adminSessionToken = null;
      throw new Error('انتهت جلسة الأدمن، يرجى إدخال كلمة السر مجدداً');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) throw new Error(data?.error || 'تعذر حذف المحتوى');
    if (kind === 'document') StorageService.reconcileDeletedDocuments([id]);
    else if (kind === 'video') VideoService.reconcileDeletedVideos([id]);
    else if (kind === 'quiz') QuizService.reconcileDeletedQuizzes([id]);
    else if (kind === 'post') PostService.reconcileDeletedPosts([id]);
    else if (kind === 'comment') CommentService.reconcileDeletedComments([id]);
  },

  async registerPresence(user, profile) {
    if (typeof fetch === 'undefined' || !user) return { banned: false };
    try {
      const token = await user.getIdToken();
      const res = await fetchWithTimeout('/api/presence/register', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          name: profile?.name || user.displayName || '',
          photoURL: profile?.photoURL || user.photoURL || '',
          role: profile?.role,
          grade: profile?.grade,
        }),
      }, 4000);
      if (!res.ok) return { banned: false };
      const data = await res.json();
      const banned = Boolean(data?.banned);
      const bannedAt = data?.bannedAt || null;
      if (banned) saveBanCache({ uid: user.uid, email: user.email || undefined, banned: true, bannedAt });
      else clearBanCache();
      return { banned, bannedAt };
    } catch {
      const cached = readBanCache();
      if (cached?.banned && (cached.uid === user.uid || (user.email && cached.email === user.email.toLowerCase()))) {
        return { banned: true, bannedAt: cached.bannedAt || null };
      }
      return { banned: false };
    }
  },

  async checkBanStatus(user) {
    if (typeof fetch === 'undefined') return { banned: false };
    const targetUser = user ?? auth.currentUser;
    if (!targetUser) {
      const cached = readBanCache();
      try {
        const params = new URLSearchParams();
        if (cached?.uid) params.set('uid', cached.uid);
        if (cached?.email) params.set('email', cached.email);
        const res = await fetchWithTimeout(`/api/ban-status?${params.toString()}`, { credentials: 'include' }, 4000);
        if (!res.ok) {
          return cached?.banned ? { banned: true, bannedAt: cached.bannedAt || null } : { banned: false };
        }
        const data = await res.json();
        const banned = Boolean(data?.banned);
        if (!banned) clearBanCache();
        return { banned, bannedAt: data?.bannedAt || null };
      } catch {
        return cached?.banned ? { banned: true, bannedAt: cached.bannedAt || null } : { banned: false };
      }
    }
    try {
      const headers = {};
      try {
        const token = await targetUser.getIdToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      } catch {}
      const params = new URLSearchParams();
      if (targetUser.uid) params.set('uid', targetUser.uid);
      if (targetUser.email) params.set('email', targetUser.email);
      const res = await fetchWithTimeout(`/api/ban-status?${params.toString()}`, { headers, credentials: 'include' }, 4000);
      if (!res.ok) return { banned: false };
      const data = await res.json();
      const banned = Boolean(data?.banned);
      const bannedAt = data?.bannedAt || null;
      if (banned) saveBanCache({ uid: targetUser.uid, email: targetUser.email?.toLowerCase() || undefined, banned: true, bannedAt });
      else clearBanCache();
      return { banned, bannedAt };
    } catch {
      const cached = readBanCache();
      if (cached?.banned && (cached.uid === targetUser.uid || (targetUser.email && cached.email === targetUser.email.toLowerCase()))) {
        return { banned: true, bannedAt: cached.bannedAt || null };
      }
      return { banned: false };
    }
  },
};
