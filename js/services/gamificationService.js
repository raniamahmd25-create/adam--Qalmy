import { SUBJECTS } from '../core/dom.js';
import {
  auth,
  getUserProfile,
  pushUserSyncStateToServer,
  saveStudyProgressToFirestore,
  fetchStudyProgressFromFirestore,
  isFirestoreWritePaused,
} from './firebase.js';

const BASE_KEY = 'qalami_gamification_v1';

export const BADGE_DEFINITIONS = [
  { id: 'first_quiz', nameAr: 'أول خطوة', nameEn: 'First Step', descAr: 'أكمل أول اختبار تفاعلي', descEn: 'Complete your first quiz', emoji: '🌟' },
  { id: 'perfect_score', nameAr: 'العلامة الكاملة', nameEn: 'Perfectionist', descAr: 'احصل على 100% في اختبار', descEn: 'Score 100% on a quiz', emoji: '💯' },
  { id: 'streak_3', nameAr: 'شعلة 3 أيام', nameEn: '3-Day Streak', descAr: 'ذاكر 3 أيام متتالية', descEn: 'Study 3 days in a row', emoji: '🔥' },
  { id: 'streak_7', nameAr: 'بطل الأسبوع', nameEn: '7-Day Champion', descAr: 'حافظ على السلسلة 7 أيام', descEn: 'Keep a 7-day study streak', emoji: '👑' },
  { id: 'focus_master', nameAr: 'سيد التركيز', nameEn: 'Focus Master', descAr: 'أكمل جلسة تركيز بومودورو', descEn: 'Complete a Pomodoro focus session', emoji: '⏱️' },
  { id: 'homework_star', nameAr: 'طالب مجتهد', nameEn: 'Homework Star', descAr: 'صحح واجبك بالذكاء الاصطناعي', descEn: 'Grade homework with AI', emoji: '📸' },
  { id: 'xp_500', nameAr: 'نجم متفوق', nameEn: 'Rising Scholar', descAr: 'اجمع 500 نقطة خبرة XP', descEn: 'Reach 500 XP', emoji: '🏆' },
];

const listeners = new Set();

function getStorageKey(explicitUid) {
  const uid = explicitUid || auth.currentUser?.uid || 'guest';
  return `${BASE_KEY}_${uid}`;
}

function getTodayDateKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getYesterdayDateKey() {
  const d = new Date(Date.now() - 86400000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function computeLevel(xp) {
  return Math.max(1, Math.floor(Math.max(0, Number(xp) || 0) / 100) + 1);
}

function getDefaultData() {
  return {
    xp: 0,
    level: 1,
    streak: 0,
    lastStudyDay: '',
    badges: [],
    quizzesCompleted: 0,
    perfectScores: 0,
    duelsWon: 0,
    studyMinutes: 0,
    certificates: [],
    updatedAt: new Date().toISOString(),
  };
}

function normalizeData(raw) {
  const def = getDefaultData();
  if (!raw || typeof raw !== 'object') return def;
  const xp = Math.max(0, Math.round(Number(raw.xp) || 0));
  return {
    xp,
    level: computeLevel(xp),
    streak: Math.max(0, Math.round(Number(raw.streak) || 0)),
    lastStudyDay: typeof raw.lastStudyDay === 'string' ? raw.lastStudyDay : '',
    badges: Array.isArray(raw.badges) ? Array.from(new Set(raw.badges.filter((b) => typeof b === 'string'))) : [],
    quizzesCompleted: Math.max(0, Math.round(Number(raw.quizzesCompleted) || 0)),
    perfectScores: Math.max(0, Math.round(Number(raw.perfectScores) || 0)),
    duelsWon: Math.max(0, Math.round(Number(raw.duelsWon) || 0)),
    studyMinutes: Math.max(0, Math.round(Number(raw.studyMinutes) || 0)),
    certificates: Array.isArray(raw.certificates) ? raw.certificates.slice(0, 50) : [],
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
  };
}

function emit(data) {
  listeners.forEach((fn) => {
    try { fn(data); } catch {}
  });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('qalami_gamification_updated', { detail: data }));
  }
}

async function syncToServer(data) {
  if (!auth.currentUser) return;
  try {
    const profile = (await getUserProfile(auth.currentUser.uid).catch(() => null)) || {};
    const token = await auth.currentUser.getIdToken();
    const res = await fetch('/api/gamification/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        ...data,
        displayName: profile.name || profile.displayName || auth.currentUser.displayName || 'طالب متميز',
        photoURL: profile.photoURL || auth.currentUser.photoURL || '',
      }),
    });
    if (res.ok) {
      const json = await res.json().catch(() => null);
      if (json?.gamification) {
        const merged = normalizeData(json.gamification);
        localStorage.setItem(getStorageKey(auth.currentUser.uid), JSON.stringify(merged));
        emit(merged);
      }
    }
  } catch {
    // Also backup in user-state if needed
    pushUserSyncStateToServer({ gamification: data }).catch(() => {});
  }
}

function checkAutoBadges(data) {
  const badges = new Set(data.badges || []);
  if (data.quizzesCompleted >= 1) badges.add('first_quiz');
  if (data.perfectScores >= 1) badges.add('perfect_score');
  if (data.streak >= 3) badges.add('streak_3');
  if (data.streak >= 7) badges.add('streak_7');
  if (data.xp >= 500) badges.add('xp_500');
  data.badges = Array.from(badges);
}

function touchDailyStreak(data) {
  const today = getTodayDateKey();
  const yesterday = getYesterdayDateKey();
  if (data.lastStudyDay === today) return;
  if (data.lastStudyDay === yesterday) {
    data.streak = (data.streak || 0) + 1;
  } else {
    data.streak = Math.max(1, data.streak === 0 ? 1 : 1);
  }
  data.lastStudyDay = today;
}

export const GamificationService = {
  getData(explicitUid) {
    try {
      const raw = localStorage.getItem(getStorageKey(explicitUid));
      if (raw) return normalizeData(JSON.parse(raw));
    } catch {}
    return getDefaultData();
  },

  saveData(data, { skipSync = false } = {}) {
    const normalized = normalizeData(data);
    checkAutoBadges(normalized);
    normalized.level = computeLevel(normalized.xp);
    normalized.updatedAt = new Date().toISOString();
    try {
      localStorage.setItem(getStorageKey(), JSON.stringify(normalized));
    } catch {}
    emit(normalized);
    if (!skipSync && auth.currentUser) {
      void syncToServer(normalized);
    }
    return normalized;
  },

  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  applyServerState(uid, serverData) {
    if (!uid || !serverData || typeof serverData !== 'object') return false;
    try {
      const local = this.getData(uid);
      const mergedBadges = Array.from(new Set([...(local.badges || []), ...(Array.isArray(serverData.badges) ? serverData.badges : [])]));
      const mergedXp = Math.max(local.xp || 0, Number(serverData.xp) || 0);
      const merged = normalizeData({
        ...serverData,
        xp: mergedXp,
        streak: Math.max(local.streak || 0, Number(serverData.streak) || 0),
        lastStudyDay: (serverData.lastStudyDay || '') > (local.lastStudyDay || '') ? serverData.lastStudyDay : local.lastStudyDay,
        badges: mergedBadges,
        quizzesCompleted: Math.max(local.quizzesCompleted || 0, Number(serverData.quizzesCompleted) || 0),
        perfectScores: Math.max(local.perfectScores || 0, Number(serverData.perfectScores) || 0),
        duelsWon: Math.max(local.duelsWon || 0, Number(serverData.duelsWon) || 0),
        studyMinutes: Math.max(local.studyMinutes || 0, Number(serverData.studyMinutes) || 0),
        certificates: (serverData.certificates?.length || 0) >= (local.certificates?.length || 0) ? serverData.certificates : local.certificates,
      });
      localStorage.setItem(getStorageKey(uid), JSON.stringify(merged));
      emit(merged);
      return true;
    } catch {
      return false;
    }
  },

  awardXp(amount, badgeId = '') {
    const gain = Math.max(0, Math.round(Number(amount) || 0));
    const data = this.getData();
    touchDailyStreak(data);
    data.xp += gain;
    if (badgeId) {
      data.badges = Array.from(new Set([...(data.badges || []), badgeId]));
    }
    return this.saveData(data);
  },

  recordQuizResult({ title = '', subject = '', score = 0, total = 0 } = {}) {
    const data = this.getData();
    touchDailyStreak(data);
    data.quizzesCompleted += 1;
    const isPerfect = total > 0 && score === total;
    if (isPerfect) data.perfectScores += 1;
    const xpGain = 20 + Math.max(0, score) * 5 + (isPerfect ? 30 : 0);
    data.xp += xpGain;

    if (total > 0 && score / total >= 0.7) {
      const cert = {
        id: `cert_${Date.now()}`,
        title: title || 'اختبار منصة قلمي',
        subject: subject || 'عام',
        scoreText: `${score}/${total}`,
        dateStr: new Date().toISOString().slice(0, 10),
      };
      data.certificates = [cert, ...(data.certificates || [])].slice(0, 30);
    }

    const updated = this.saveData(data);
    return { updated, xpGain, isPerfect };
  },

  recordPomodoroCompletion(minutes = 25) {
    const data = this.getData();
    touchDailyStreak(data);
    data.studyMinutes += Math.max(1, Math.round(minutes));
    data.xp += 35;
    data.badges = Array.from(new Set([...(data.badges || []), 'focus_master']));
    return this.saveData(data);
  },

  recordHomeworkGraded() {
    const data = this.getData();
    touchDailyStreak(data);
    data.xp += 25;
    data.badges = Array.from(new Set([...(data.badges || []), 'homework_star']));
    return this.saveData(data);
  },

  async fetchLeaderboard() {
    try {
      const res = await fetch('/api/leaderboard');
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success && Array.isArray(json.leaderboard)) {
        return json.leaderboard;
      }
    } catch {}
    return [];
  },

  downloadCertificatePng({ studentName = 'طالب متميز', title = 'شهادة تفوق دراسي', scoreText = '100%', dateStr = '', lang = 'ar' } = {}) {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 850;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;

    const isEn = lang === 'en';
    const grad = ctx.createLinearGradient(0, 0, 1200, 850);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.5, '#1e293b');
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1200, 850);

    // Decorative gold borders
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 10;
    ctx.strokeRect(28, 28, 1144, 794);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
    ctx.lineWidth = 3;
    ctx.strokeRect(46, 46, 1108, 758);

    // Corner accents
    ctx.fillStyle = '#f59e0b';
    [[28, 28], [1152, 28], [28, 802], [1152, 802]].forEach(([x, y]) => {
      ctx.fillRect(x, y, 20, 20);
    });

    ctx.textAlign = 'center';
    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 34px Cairo, Tajawal, sans-serif';
    ctx.fillText(isEn ? 'QALAMI EDUCATIONAL PLATFORM' : 'منصة قلمي التعليمية', 600, 125);

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 58px Cairo, Tajawal, sans-serif';
    ctx.fillText(isEn ? 'CERTIFICATE OF ACHIEVEMENT' : 'شـهـادة تـفـوق وتـقـديـر', 600, 210);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '26px Cairo, Tajawal, sans-serif';
    ctx.fillText(isEn ? 'Proudly presented to the outstanding student' : 'تُمنح بكل فخر واعتزاز إلى الطالب المتفوق', 600, 295);

    ctx.fillStyle = '#34d399';
    ctx.font = 'bold 54px Cairo, Tajawal, sans-serif';
    ctx.fillText(String(studentName || (isEn ? 'Outstanding Student' : 'طالب متميز')).slice(0, 42), 600, 385);

    ctx.strokeStyle = 'rgba(52, 211, 153, 0.4)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(280, 412);
    ctx.lineTo(920, 412);
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '30px Cairo, Tajawal, sans-serif';
    ctx.fillText(isEn ? 'For excellence and mastery in:' : 'وذلك لتفوقه وإنجازه المتميز في:', 600, 480);

    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 34px Cairo, Tajawal, sans-serif';
    ctx.fillText(String(title || '').slice(0, 60), 600, 540);

    // Score pill
    ctx.fillStyle = 'rgba(16, 185, 129, 0.18)';
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(430, 585, 340, 74, 37);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#6ee7b7';
    ctx.font = 'bold 32px Cairo, Tajawal, sans-serif';
    ctx.fillText(`${isEn ? 'Score' : 'النتيجة'}: ${scoreText}`, 600, 634);

    // Footer
    ctx.fillStyle = '#94a3b8';
    ctx.font = '22px Cairo, Tajawal, sans-serif';
    const cleanDate = dateStr || new Date().toISOString().slice(0, 10);
    ctx.fillText(`${isEn ? 'Issued on' : 'تاريخ الإصدار'}: ${cleanDate}  •  Qalami`, 600, 750);

    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `qalami-certificate-${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  },
};

// ── MistakesService ──────────────────────────────────────────────────────────
const MISTAKES_BASE_KEY = 'qalami_mistakes_bank_v1';
const mistakesListeners = new Set();

function getMistakesStorageKey(explicitUid) {
  const uid = explicitUid || auth.currentUser?.uid || 'guest';
  return `${MISTAKES_BASE_KEY}_${uid}`;
}

function emitMistakes(items) {
  mistakesListeners.forEach((fn) => {
    try { fn(items); } catch {}
  });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('qalami_mistakes_updated', { detail: items }));
  }
}

function normalizeQuestionId(questionText) {
  return String(questionText || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 120);
}

function saveMistakes(items, { skipSync = false } = {}) {
  const clean = (Array.isArray(items) ? items : []).slice(0, 150);
  try {
    localStorage.setItem(getMistakesStorageKey(), JSON.stringify(clean));
  } catch {}
  emitMistakes(clean);
  if (!skipSync && auth.currentUser) {
    pushUserSyncStateToServer({ mistakesBank: clean }).catch(() => {});
  }
  return clean;
}

export const MistakesService = {
  getMistakes(explicitUid) {
    try {
      const raw = localStorage.getItem(getMistakesStorageKey(explicitUid));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  },

  getCount() {
    return this.getMistakes().length;
  },

  subscribe(fn) {
    mistakesListeners.add(fn);
    return () => mistakesListeners.delete(fn);
  },

  applyServerMistakes(uid, serverList) {
    if (!uid || !Array.isArray(serverList)) return false;
    try {
      const local = this.getMistakes(uid);
      const map = new Map();
      for (const item of [...local, ...serverList]) {
        if (!item?.questionText) continue;
        const key = normalizeQuestionId(item.questionText);
        if (!map.has(key)) map.set(key, item);
      }
      const merged = Array.from(map.values()).slice(0, 150);
      localStorage.setItem(getMistakesStorageKey(uid), JSON.stringify(merged));
      emitMistakes(merged);
      return true;
    } catch {
      return false;
    }
  },

  addMistakes(entries) {
    if (!Array.isArray(entries) || entries.length === 0) return this.getMistakes();
    const current = this.getMistakes();
    const map = new Map();
    for (const item of current) {
      if (item?.questionText) map.set(normalizeQuestionId(item.questionText), item);
    }

    for (const entry of entries) {
      const qText = String(entry?.questionText || '').trim();
      const opts = Array.isArray(entry?.options) ? entry.options.filter(Boolean).slice(0, 4) : [];
      if (!qText || opts.length < 2) continue;
      const key = normalizeQuestionId(qText);
      const existing = map.get(key);
      map.set(key, {
        id: existing?.id || `mistake_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        questionText: qText,
        options: opts,
        correctIndex: Math.max(0, Math.min(opts.length - 1, Number(entry.correctIndex) || 0)),
        explanation: String(entry.explanation || '').trim(),
        subject: String(entry.subject || 'custom'),
        quizTitle: String(entry.quizTitle || '').trim(),
        wrongCount: (existing?.wrongCount || 0) + 1,
        addedAt: existing?.addedAt || new Date().toISOString(),
      });
    }

    const updated = Array.from(map.values()).sort((a, b) => new Date(b.addedAt).getTime() - new Date(a.addedAt).getTime());
    return saveMistakes(updated);
  },

  markMastered(id) {
    if (!id) return this.getMistakes();
    const next = this.getMistakes().filter((m) => m.id !== id);
    return saveMistakes(next);
  },

  clearAll() {
    return saveMistakes([]);
  },
};

// ── StudyProgressService ─────────────────────────────────────────────────────
const STUDY_BASE_STORAGE_KEY = 'qalami_weekly_study_progress_v1';

function getProgressStorageKey(explicitUid) {
  const uid = explicitUid || auth.currentUser?.uid || 'guest';
  return `${STUDY_BASE_STORAGE_KEY}_${uid}`;
}

const SUBJECT_COLORS = {
  arabic: '#10b981',
  math: '#f43f5e',
  science: '#a855f7',
  social_studies: '#f59e0b',
  connect: '#06b6d4',
  connect_plus: '#3b82f6',
  islamic_studies: '#14b8a6',
  ict: '#6366f1',
  french: '#ec4899',
  custom: '#64748b',
};

const DEFAULT_SUBJECT_HOURS = {
  arabic: 4.5,
  math: 5.0,
  science: 3.5,
  social_studies: 3.0,
  connect: 2.5,
  connect_plus: 2.0,
  islamic_studies: 2.0,
  ict: 1.5,
  french: 0,
  custom: 0.5,
};

const DEFAULT_DAYS = [
  { dayName: 'السبت', dayShort: 'سبت', dateStr: 'sat', actualHours: 3.5, targetHours: 3.0 },
  { dayName: 'الأحد', dayShort: 'أحد', dateStr: 'sun', actualHours: 4.0, targetHours: 3.0 },
  { dayName: 'الإثنين', dayShort: 'إثنين', dateStr: 'mon', actualHours: 2.5, targetHours: 3.0 },
  { dayName: 'الثلاثاء', dayShort: 'ثلاثاء', dateStr: 'tue', actualHours: 3.5, targetHours: 3.0 },
  { dayName: 'الأربعاء', dayShort: 'أربعاء', dateStr: 'wed', actualHours: 4.5, targetHours: 3.0 },
  { dayName: 'الخميس', dayShort: 'خميس', dateStr: 'thu', actualHours: 3.0, targetHours: 3.0 },
  { dayName: 'الجمعة', dayShort: 'جمعة', dateStr: 'fri', actualHours: 3.5, targetHours: 3.0 },
];

function getDefaultWeeklyData() {
  return {
    weeklyGoalHours: 21,
    dailyProgress: DEFAULT_DAYS.map((d) => ({ ...d })),
    subjectProgress: { ...DEFAULT_SUBJECT_HOURS },
    subjectSessions: {
      arabic: 6, math: 7, science: 5, social_studies: 4,
      connect: 3, connect_plus: 2, islamic_studies: 3, ict: 2, french: 0, custom: 1,
    },
    lastUpdated: new Date().toISOString(),
  };
}

export const StudyProgressService = {
  getData() {
    try {
      const raw = localStorage.getItem(getProgressStorageKey());
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.dailyProgress)) return parsed;
      }
    } catch {}
    const def = getDefaultWeeklyData();
    this.saveData(def, { skipCloudSync: true });
    return def;
  },

  saveData(data, options) {
    try {
      data.lastUpdated = new Date().toISOString();
      if (!options?.skipCloudSync) data.isUserModified = true;
      localStorage.setItem(getProgressStorageKey(), JSON.stringify(data));
      window.dispatchEvent(new CustomEvent('qalami_study_progress_updated', { detail: data }));
      if (!options?.skipCloudSync && auth.currentUser) {
        pushUserSyncStateToServer({ studyProgress: data }).catch(() => {});
        if (!isFirestoreWritePaused()) saveStudyProgressToFirestore(data).catch(() => {});
      }
    } catch {}
  },

  notifyRefresh() {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('qalami_study_progress_updated', { detail: this.getData() }));
  },

  applyServerStudyProgress(userId, cloud) {
    if (!userId || !cloud || !Array.isArray(cloud.dailyProgress) || cloud.dailyProgress.length === 0) return false;
    try {
      const storageKey = getProgressStorageKey(userId);
      const localRaw = localStorage.getItem(storageKey);
      const local = localRaw ? JSON.parse(localRaw) : null;
      const cloudTime = new Date(cloud.lastUpdated || 0).getTime();
      const localTime = local ? new Date(local.lastUpdated || 0).getTime() : 0;
      if (!local || !local.isUserModified || cloudTime >= localTime) {
        const normalized = {
          weeklyGoalHours: cloud.weeklyGoalHours || 21,
          dailyProgress: cloud.dailyProgress,
          subjectProgress: { ...DEFAULT_SUBJECT_HOURS, ...(cloud.subjectProgress || {}) },
          subjectSessions: { ...getDefaultWeeklyData().subjectSessions, ...(cloud.subjectSessions || {}) },
          lastUpdated: cloud.lastUpdated || new Date().toISOString(),
          isUserModified: false,
        };
        localStorage.setItem(storageKey, JSON.stringify(normalized));
        window.dispatchEvent(new CustomEvent('qalami_study_progress_updated', { detail: normalized }));
        return true;
      }
    } catch {}
    return false;
  },

  async loadFromCloud(userId) {
    if (!userId) return;
    try {
      const storageKey = getProgressStorageKey(userId);
      const cloud = await fetchStudyProgressFromFirestore(userId);
      const localRaw = localStorage.getItem(storageKey);
      const local = localRaw ? JSON.parse(localRaw) : null;
      if (this.applyServerStudyProgress(userId, cloud)) return;
      if (local?.isUserModified && auth.currentUser?.uid === userId) {
        pushUserSyncStateToServer({ studyProgress: local }).catch(() => {});
        if (!isFirestoreWritePaused()) saveStudyProgressToFirestore(local).catch(() => {});
      }
    } catch {}
  },

  getSubjectStats() {
    const data = this.getData();
    return SUBJECTS.filter((s) => s.id !== 'french' && s.id !== 'custom')
      .map((s) => ({
        subjectId: s.id,
        subjectName: s.nameAr,
        subjectNameEn: s.nameEn,
        hours: Number((data.subjectProgress[s.id] || 0).toFixed(1)),
        color: SUBJECT_COLORS[s.id] || '#f59e0b',
        targetHours: 4.0,
        sessionsCount: data.subjectSessions[s.id] || 0,
      }))
      .sort((a, b) => b.hours - a.hours);
  },

  getTotalWeeklyHours() {
    const data = this.getData();
    return Object.values(data.subjectProgress).reduce((acc, h) => acc + (h || 0), 0);
  },

  logStudyTime(subjectId, minutes) {
    if (minutes <= 0 || !subjectId) return;
    const data = this.getData();
    if (!data.subjectProgress) data.subjectProgress = {};
    if (!data.subjectSessions) data.subjectSessions = {};
    const additionalHours = minutes / 60;
    data.subjectProgress[subjectId] = (data.subjectProgress[subjectId] || 0) + additionalHours;
    data.subjectSessions[subjectId] = (data.subjectSessions[subjectId] || 0) + 1;
    const todayIndex = (new Date().getDay() + 1) % 7;
    if (data.dailyProgress[todayIndex]) {
      data.dailyProgress[todayIndex].actualHours = Number(
        (data.dailyProgress[todayIndex].actualHours + additionalHours).toFixed(1)
      );
    }
    this.saveData(data);
  },

  addStudySession(subjectId, minutes = 1) {
    this.logStudyTime(subjectId, minutes);
  },

  setWeeklyGoal(goalHours) {
    const data = this.getData();
    data.weeklyGoalHours = Math.max(1, goalHours);
    const dailyTarget = Number((goalHours / 7).toFixed(1));
    data.dailyProgress.forEach((d) => { d.targetHours = dailyTarget; });
    this.saveData(data);
  },

  resetToDefaults() {
    this.saveData(getDefaultWeeklyData());
  },
};
