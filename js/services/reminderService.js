import { SUBJECTS } from '../core/dom.js';
import { getSharedAudioContext, hasUserGestureActivated } from './audioUnlock.js';
import { generateId } from './fileProcessor.js';
import { NotificationService } from './notificationService.js';
import {
  auth,
  saveReminderToFirestore,
  deleteReminderFromFirestore,
  pushUserSyncStateToServer,
  isFirestoreWritePaused,
} from './firebase.js';

const syncedReminderSessionKeys = new Set();
const BASE_STORAGE_KEY = 'qalami_study_reminders_v1';
const BASE_DELETED_REMINDERS_KEY = 'qalami_deleted_reminders_v1';
const NOTIFICATION_PERMISSION_KEY = 'qalami_notification_asked_v1';

function getReminderStorageKey() {
  return `${BASE_STORAGE_KEY}_${auth.currentUser?.uid || 'guest'}`;
}

function getDeletedReminderStorageKey() {
  return `${BASE_DELETED_REMINDERS_KEY}_${auth.currentUser?.uid || 'guest'}`;
}

function getDeletedReminderIdSet() {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(getDeletedReminderStorageKey());
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string' && id) : []);
  } catch {
    return new Set();
  }
}

function addDeletedReminderIds(ids) {
  const set = getDeletedReminderIdSet();
  let added = false;
  for (const id of ids) {
    if (typeof id === 'string' && id && !set.has(id)) {
      set.add(id);
      added = true;
    }
  }
  if (added && typeof window !== 'undefined') {
    try {
      localStorage.setItem(getDeletedReminderStorageKey(), JSON.stringify(Array.from(set).slice(-5000)));
    } catch {}
  }
  return set;
}

const STARTER_REMINDER_TRANSLATIONS = {
  init_rem_arabic: {
    titleEn: 'Review Reading Lesson & Arabic Grammar Rules',
    notesEn: 'Review grammar cases and solve practice exercises',
  },
  init_rem_math: {
    titleEn: 'Solve Multiplying & Dividing Decimals Problems (Math)',
    notesEn: 'Solve 5 varied practice problems from the workbook',
  },
  init_rem_science: {
    titleEn: 'Review Unit 1 Concept: Adaptation & Survival (Science)',
    notesEn: 'Study key scientific terms on living organisms',
  },
};

export function getLocalizedReminderText(rem, language) {
  if (language === 'en' && STARTER_REMINDER_TRANSLATIONS[rem.id]) {
    const tr = STARTER_REMINDER_TRANSLATIONS[rem.id];
    return { title: tr.titleEn, notes: tr.notesEn };
  }
  return { title: rem.title, notes: rem.notes };
}

export const ReminderService = {
  getReminders() {
    try {
      const deletedSet = getDeletedReminderIdSet();
      const data = localStorage.getItem(getReminderStorageKey());
      if (!data) {
        const initialReminders = this.getInitialReminders().filter((r) => !deletedSet.has(r.id));
        this.saveReminders(initialReminders);
        return initialReminders;
      }
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? parsed.filter((r) => r?.id && !deletedSet.has(r.id)) : [];
    } catch {
      return [];
    }
  },

  saveReminders(reminders) {
    try {
      localStorage.setItem(getReminderStorageKey(), JSON.stringify(reminders));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('qalami_reminders_updated'));
      }
    } catch {}
  },

  syncStateToServer(remindersSnapshot) {
    if (!auth.currentUser) return;
    const reminders = remindersSnapshot || this.getReminders();
    const deletedIds = Array.from(getDeletedReminderIdSet());
    pushUserSyncStateToServer({ reminders, deletedReminderIds: deletedIds, replaceReminders: true }).catch(() => {});
  },

  addReminder(params) {
    const reminders = this.getReminders();
    const newReminder = {
      id: `rem_${generateId()}`,
      subjectId: params.subjectId,
      customSubjectName: params.customSubjectName,
      title:
        params.title.trim() ||
        (typeof window !== 'undefined' && localStorage.getItem('qalami_language_v1') === 'en'
          ? 'Subject Study Session'
          : 'موعد مراجعة المادة'),
      targetDate: params.targetDate,
      targetTime: params.targetTime,
      repeatType: params.repeatType || 'once',
      repeatDays: params.repeatDays || [],
      notes: params.notes,
      linkedDocId: params.linkedDocId,
      linkedDocTitle: params.linkedDocTitle,
      priority: params.priority || 'medium',
      isActive: true,
      isCompleted: false,
      createdAt: new Date().toISOString(),
    };
    reminders.unshift(newReminder);
    this.saveReminders(reminders);
    this.syncStateToServer(reminders);
    saveReminderToFirestore(newReminder).catch(() => {});
    return newReminder;
  },

  updateReminder(id, updates) {
    const reminders = this.getReminders();
    const idx = reminders.findIndex((r) => r.id === id);
    if (idx === -1) return null;
    reminders[idx] = { ...reminders[idx], ...updates };
    this.saveReminders(reminders);
    this.syncStateToServer(reminders);
    saveReminderToFirestore(reminders[idx]).catch(() => {});
    return reminders[idx];
  },

  deleteReminder(id) {
    addDeletedReminderIds([id]);
    const reminders = this.getReminders().filter((r) => r.id !== id);
    this.saveReminders(reminders);
    this.syncStateToServer(reminders);
    deleteReminderFromFirestore(id).catch(() => {});
  },

  reconcileDeletedReminders(deletedIds) {
    if (!Array.isArray(deletedIds) || deletedIds.length === 0) return;
    const deletedSet = addDeletedReminderIds(deletedIds);
    const current = this.getReminders();
    const filtered = current.filter((r) => !deletedSet.has(r.id));
    if (filtered.length !== current.length) this.saveReminders(filtered);
  },

  toggleActive(id) {
    const reminders = this.getReminders();
    const rem = reminders.find((r) => r.id === id);
    if (!rem) return false;
    rem.isActive = !rem.isActive;
    this.saveReminders(reminders);
    this.syncStateToServer(reminders);
    saveReminderToFirestore(rem).catch(() => {});
    return rem.isActive;
  },

  toggleCompleted(id) {
    const reminders = this.getReminders();
    const rem = reminders.find((r) => r.id === id);
    if (!rem) return false;
    rem.isCompleted = !rem.isCompleted;
    if (rem.isCompleted) ReminderSound.playSuccessChime();
    this.saveReminders(reminders);
    this.syncStateToServer(reminders);
    saveReminderToFirestore(rem).catch(() => {});
    return rem.isCompleted;
  },

  snoozeReminder(id, minutes = 5) {
    const reminders = this.getReminders();
    const rem = reminders.find((r) => r.id === id);
    if (!rem) return null;
    const now = new Date();
    now.setMinutes(now.getMinutes() + minutes);
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hours = String(now.getHours()).padStart(2, '0');
    const mins = String(now.getMinutes()).padStart(2, '0');
    rem.targetDate = `${year}-${month}-${day}`;
    rem.targetTime = `${hours}:${mins}`;
    rem.isCompleted = false;
    rem.isActive = true;
    rem.lastTriggered = undefined;
    this.saveReminders(reminders);
    this.syncStateToServer(reminders);
    saveReminderToFirestore(rem).catch(() => {});
    return rem;
  },

  mergeCloudReminders(cloudReminders, removedIds) {
    if (removedIds && removedIds.length > 0) addDeletedReminderIds(removedIds);
    const deletedSet = getDeletedReminderIdSet();
    let local = this.getReminders();
    const filteredLocal = local.filter((r) => !deletedSet.has(r.id));
    let changed = filteredLocal.length !== local.length;
    local = filteredLocal;
    if (Array.isArray(cloudReminders) && cloudReminders.length > 0) {
      for (const remote of cloudReminders) {
        if (!remote?.id || deletedSet.has(remote.id)) continue;
        const idx = local.findIndex((r) => r.id === remote.id);
        if (idx >= 0) {
          const cur = local[idx];
          if (
            cur.isCompleted !== remote.isCompleted ||
            cur.isActive !== remote.isActive ||
            cur.targetDate !== remote.targetDate ||
            cur.targetTime !== remote.targetTime ||
            cur.title !== remote.title ||
            cur.createdAt !== remote.createdAt
          ) {
            local[idx] = { ...cur, ...remote };
            changed = true;
          }
        } else {
          local.unshift(remote);
          changed = true;
        }
      }
    }
    if (changed) this.saveReminders(local);
  },

  applyServerRemindersState(serverReminders, serverDeletedIds) {
    this.mergeCloudReminders(serverReminders || [], serverDeletedIds || []);
  },

  async syncLocalRemindersToFirestore(existingCloudIds) {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    this.syncStateToServer();
    if (isFirestoreWritePaused()) return;
    const deletedSet = getDeletedReminderIdSet();
    for (const r of this.getReminders()) {
      if (isFirestoreWritePaused()) break;
      if (!r?.id || deletedSet.has(r.id) || r.id.startsWith('init_rem_')) continue;
      if (existingCloudIds?.has(r.id)) {
        syncedReminderSessionKeys.add(`${uid}:${r.id}`);
        continue;
      }
      const syncKey = `${uid}:${r.id}`;
      if (syncedReminderSessionKeys.has(syncKey)) continue;
      syncedReminderSessionKeys.add(syncKey);
      await saveReminderToFirestore(r).catch(() => {});
    }
  },

  checkDueReminders() {
    const reminders = this.getReminders();
    const now = new Date();
    const currentDateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const currentTimeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const currentDayOfWeek = now.getDay();
    const dueList = [];
    for (const rem of reminders) {
      if (!rem.isActive || rem.isCompleted) continue;
      let isDueTime = false;
      if (rem.repeatType === 'once') {
        isDueTime = rem.targetDate === currentDateStr && rem.targetTime === currentTimeStr;
      } else if (rem.repeatType === 'daily') {
        isDueTime = rem.targetTime === currentTimeStr;
      } else if (rem.repeatType === 'weekdays') {
        isDueTime = currentDayOfWeek >= 0 && currentDayOfWeek <= 4 && rem.targetTime === currentTimeStr;
      } else if (rem.repeatType === 'custom' && rem.repeatDays) {
        isDueTime = rem.repeatDays.includes(currentDayOfWeek) && rem.targetTime === currentTimeStr;
      }
      if (isDueTime) {
        const triggerKey = `${currentDateStr}_${currentTimeStr}`;
        if (rem.lastTriggered !== triggerKey) {
          rem.lastTriggered = triggerKey;
          dueList.push(rem);
        }
      }
    }
    if (dueList.length > 0) this.saveReminders(reminders);
    return dueList;
  },

  triggerNotification(reminder) {
    if (reminder.priority === 'high') ReminderSound.playUrgentAlert();
    else ReminderSound.playStudyChime();
    const isEn = typeof window !== 'undefined' && localStorage.getItem('qalami_language_v1') === 'en';
    const subject = SUBJECTS.find((s) => s.id === reminder.subjectId);
    const subjectName =
      reminder.customSubjectName || (subject ? (isEn ? subject.nameEn : subject.nameAr) : isEn ? 'Study Subject' : 'المادة الدراسية');
    const localized = getLocalizedReminderText(reminder, isEn ? 'en' : 'ar');
    try {
      NotificationService.addNotification({
        title: isEn ? `🔔 Time to review: ${subjectName}` : `🔔 حان موعد مراجعة: ${subjectName}`,
        body: isEn
          ? `${localized.title} - Start studying now using your smart pen & AI tutor!`
          : `${localized.title} - ابدأ المذاكرة الآن واستعن بقلمك والمعلم الذكي!`,
        type: 'reminder',
        subjectName,
      });
    } catch {}
  },

  async requestNotificationPermission() {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'denied';
    try {
      const perm = await Notification.requestPermission();
      localStorage.setItem(NOTIFICATION_PERMISSION_KEY, perm);
      return perm;
    } catch {
      return 'denied';
    }
  },

  getNotificationPermissionStatus() {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return Notification.permission;
  },

  getInitialReminders() {
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    return [
      {
        id: 'init_rem_arabic',
        subjectId: 'arabic',
        title: 'مراجعة درس القراءة وقواعد النحو (اللغة العربية)',
        targetDate: todayStr,
        targetTime: '17:00',
        repeatType: 'daily',
        notes: 'مراجعة علامات الإعراب وحل نموذج تدريبات كتاب الامتحان',
        priority: 'high',
        isActive: true,
        isCompleted: false,
        createdAt: '2026-01-01T08:00:00.000Z',
      },
      {
        id: 'init_rem_math',
        subjectId: 'math',
        title: 'حل مسائل ضرب وقسمة الكسور العشرية (الرياضيات)',
        targetDate: todayStr,
        targetTime: '18:30',
        repeatType: 'daily',
        notes: 'حل 5 مسائل متنوعة من كتاب سلاح التلميذ',
        priority: 'medium',
        isActive: true,
        isCompleted: false,
        createdAt: '2026-01-01T08:01:00.000Z',
      },
      {
        id: 'init_rem_science',
        subjectId: 'science',
        title: 'مراجعة المفهوم الأول: التكيف والبقاء (العلوم)',
        targetDate: todayStr,
        targetTime: '20:00',
        repeatType: 'weekdays',
        notes: 'مذاكرة المصطلحات العلمية في أجهزة الكائنات الحية',
        priority: 'normal',
        isActive: true,
        isCompleted: false,
        createdAt: '2026-01-01T08:02:00.000Z',
      },
    ];
  },
};

class SoundAlertService {
  getContext() {
    if (typeof window === 'undefined' || !hasUserGestureActivated()) return null;
    try {
      const ctx = getSharedAudioContext();
      if (!ctx) return null;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return ctx.state === 'running' ? ctx : null;
    } catch {
      return null;
    }
  }

  playStudyChime() {
    try {
      const ctx = this.getContext();
      if (!ctx) return;
      const notes = [
        { freq: 523.25, time: 0.0, dur: 0.28 },
        { freq: 659.25, time: 0.22, dur: 0.28 },
        { freq: 783.99, time: 0.44, dur: 0.32 },
        { freq: 1046.5, time: 0.7, dur: 0.75 },
      ];
      const now = ctx.currentTime;
      notes.forEach(({ freq, time, dur }) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + time);
        gain.gain.setValueAtTime(0, now + time);
        gain.gain.linearRampToValueAtTime(0.3, now + time + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + time + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + time);
        osc.stop(now + time + dur);
      });
    } catch {}
  }

  playUrgentAlert() {
    try {
      const ctx = this.getContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const pattern = [880, 1174.66, 880, 1174.66];
      pattern.forEach((freq, idx) => {
        const time = idx * 0.16;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + time);
        gain.gain.setValueAtTime(0.25, now + time);
        gain.gain.exponentialRampToValueAtTime(0.001, now + time + 0.14);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + time);
        osc.stop(now + time + 0.15);
      });
    } catch {}
  }

  playSuccessChime() {
    try {
      const ctx = this.getContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const chords = [
        { f: 587.33, t: 0.0 },
        { f: 739.99, t: 0.12 },
        { f: 880.0, t: 0.24 },
        { f: 1174.66, t: 0.36 },
      ];
      chords.forEach(({ f, t }) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, now + t);
        gain.gain.setValueAtTime(0, now + t);
        gain.gain.linearRampToValueAtTime(0.25, now + t + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + t + 0.6);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + t);
        osc.stop(now + t + 0.6);
      });
    } catch {}
  }
}

export const ReminderSound = new SoundAlertService();
