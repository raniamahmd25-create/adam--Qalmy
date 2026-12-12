import { ReminderSound } from './reminderService.js';
import { auth } from './firebase.js';

const BASE_STORAGE_KEY = 'qalami_notifications_v1';
const SEEN_IDS_KEY = 'qalami_seen_notif_ids_v1';
const SETTINGS_KEY = 'qalami_notification_settings_v1';

function getNotificationsStorageKey() {
  const uid = auth.currentUser?.uid || 'guest';
  return `${BASE_STORAGE_KEY}_${uid}`;
}

function getSeenIdsStorageKey() {
  const uid = auth.currentUser?.uid || 'guest';
  return `${SEEN_IDS_KEY}_${uid}`;
}

const DEFAULT_SETTINGS = {
  soundEnabled: true,
  browserNotificationsEnabled: true,
  studyRemindersEnabled: true,
};

const isEnLang = () => {
  try {
    return typeof window !== 'undefined' && localStorage.getItem('qalami_language_v1') === 'en';
  } catch {
    return false;
  }
};

export function getLocalizedNotificationText(notif, language) {
  if (language === 'en') {
    if (notif.id === 'notif_welcome') {
      return {
        title: 'Welcome to Qalami Educational Platform! 🌟',
        body: 'Notifications are ready to remind you of study schedules and lesson reviews on time.',
        subjectName: notif.subjectName,
      };
    }
    if (notif.id === 'notif_study_1') {
      return {
        title: "Today's Study Reminder 📚",
        body: 'You have a scheduled Arabic review and sample exam practice.',
        subjectName: 'Arabic',
      };
    }
  }
  return { title: notif.title, body: notif.body, subjectName: notif.subjectName };
}

export const NotificationService = {
  getSettings() {
    try {
      const data = localStorage.getItem(SETTINGS_KEY);
      return data ? { ...DEFAULT_SETTINGS, ...JSON.parse(data) } : { ...DEFAULT_SETTINGS };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  },

  saveSettings(settings) {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {}
  },

  getNotifications() {
    try {
      const data = localStorage.getItem(getNotificationsStorageKey());
      if (!data) {
        this.saveNotifications([]);
        return [];
      }
      return JSON.parse(data);
    } catch {
      return [];
    }
  },

  saveNotifications(notifs) {
    try {
      localStorage.setItem(getNotificationsStorageKey(), JSON.stringify(notifs));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('qalami_notifications_updated'));
      }
    } catch {}
  },

  getSeenIds() {
    try {
      const raw = localStorage.getItem(getSeenIdsStorageKey());
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  rememberSeenId(id) {
    if (!id) return;
    try {
      const list = this.getSeenIds();
      if (list.includes(id)) return;
      const next = [id, ...list].slice(0, 100);
      localStorage.setItem(getSeenIdsStorageKey(), JSON.stringify(next));
    } catch {}
  },

  addNotification(params) {
    const notifs = this.getNotifications();
    const explicitId = typeof params.id === 'string' && params.id.trim() ? params.id.trim() : '';
    if (explicitId) {
      const existing = notifs.find((n) => n.id === explicitId);
      if (existing) return existing;
      if (this.getSeenIds().includes(explicitId)) return null;
      this.rememberSeenId(explicitId);
    }
    const newNotif = {
      id: explicitId || `notif_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      title: params.title,
      body: params.body,
      type: params.type || 'system',
      timestamp: params.timestamp || new Date().toISOString(),
      isRead: false,
      linkUrl: params.linkUrl,
      subjectName: params.subjectName,
    };
    const updated = [newNotif, ...notifs.slice(0, 49)];
    this.saveNotifications(updated);
    if (!params.silent) {
      this.triggerBrowserNotification(newNotif.title, newNotif.body);
    }
    return newNotif;
  },

  markAsRead(id) {
    const updated = this.getNotifications().map((n) => (n.id === id ? { ...n, isRead: true } : n));
    this.saveNotifications(updated);
  },

  markAllAsRead() {
    const updated = this.getNotifications().map((n) => ({ ...n, isRead: true }));
    this.saveNotifications(updated);
  },

  clearAll() {
    for (const n of this.getNotifications()) {
      if (n?.id) this.rememberSeenId(n.id);
    }
    this.saveNotifications([]);
  },

  getUnreadCount() {
    return this.getNotifications().filter((n) => !n.isRead).length;
  },

  isBrowserSupported() {
    return typeof window !== 'undefined' && 'Notification' in window;
  },

  getPermissionStatus() {
    if (!this.isBrowserSupported()) return 'unsupported';
    return Notification.permission;
  },

  async requestPermission() {
    if (!this.isBrowserSupported()) return 'denied';
    try {
      const perm = await Notification.requestPermission();
      if (perm === 'granted') {
        const settings = this.getSettings();
        settings.browserNotificationsEnabled = true;
        this.saveSettings(settings);
        const en = isEnLang();
        this.triggerBrowserNotification(
          en ? '🔔 Qalami Notifications Enabled!' : '🔔 تم تفعيل إشعارات منصة قلمي بنجاح!',
          en
            ? 'We will remind you of your study schedules and lesson reviews.'
            : 'سنقوم بتنبيهك بمواعيد المذاكرة ومراجعات الدروس أولاً بأول.'
        );
      }
      return perm;
    } catch {
      return 'denied';
    }
  },

  triggerBrowserNotification(title, body) {
    const settings = this.getSettings();
    if (settings.soundEnabled) {
      try { ReminderSound.playStudyChime(); } catch {}
    }
    if (this.isBrowserSupported() && Notification.permission === 'granted' && settings.browserNotificationsEnabled) {
      try {
        const en = isEnLang();
        const notif = new Notification(title, {
          body,
          icon: '/favicon.ico',
          dir: en ? 'ltr' : 'rtl',
          lang: en ? 'en' : 'ar',
          badge: '/favicon.ico',
        });
        notif.onclick = () => window.focus();
      } catch {}
    }
  },

  sendTestNotification() {
    const en = isEnLang();
    this.addNotification({
      title: en ? '🔔 Test Notification from Qalami' : '🔔 إشعار تجريبي من منصة قلمي',
      body: en
        ? 'The notification system is active and working smoothly on your device! 🌟'
        : 'نظام الإشعارات يعمل الآن بكفاءة عالية على جهازك ومتصفحك! 🌟',
      type: 'system',
    });
  },
};

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function getDeviceLabel() {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'Android Browser / PWA';
  if (/iphone|ipad|ipod/i.test(ua)) return 'iOS Safari / PWA';
  if (/edg\//i.test(ua)) return 'Microsoft Edge';
  if (/chrome/i.test(ua)) return 'Google Chrome';
  if (/firefox/i.test(ua)) return 'Mozilla Firefox';
  return 'Web Browser';
}

let swRegistrationPromise = null;

export const PushService = {
  isSupported() {
    return (
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window
    );
  },

  isEmbeddedInIframe() {
    try {
      return typeof window !== 'undefined' && window.self !== window.top;
    } catch {
      return true;
    }
  },

  async registerServiceWorker() {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
    if (!swRegistrationPromise) {
      swRegistrationPromise = navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then(async (reg) => {
          try { await navigator.serviceWorker.ready; } catch {}
          return reg;
        })
        .catch(() => null);
    }
    return swRegistrationPromise;
  },

  async hasActiveSubscription() {
    if (!this.isSupported()) return false;
    try {
      const reg = await this.registerServiceWorker();
      if (!reg) return false;
      const sub = await reg.pushManager.getSubscription();
      return Boolean(sub);
    } catch {
      return false;
    }
  },

  async subscribeToBackgroundPush(explicitUser = null) {
    if (!this.isSupported()) return { ok: false, reason: 'unsupported' };
    try {
      let perm = Notification.permission;
      if (perm === 'default') perm = await Notification.requestPermission();
      if (perm !== 'granted') return { ok: false, reason: 'permission_denied' };

      const reg = await this.registerServiceWorker();
      if (!reg) return { ok: false, reason: 'sw_unavailable' };

      const keyResp = await fetch('/api/push/vapid-public-key');
      if (!keyResp.ok) return { ok: false, reason: 'vapid_unavailable' };
      const keyData = await keyResp.json();
      const publicKey = typeof keyData?.publicKey === 'string' ? keyData.publicKey.trim() : '';
      if (!publicKey) return { ok: false, reason: 'vapid_missing' };

      let subscription = await reg.pushManager.getSubscription();
      if (!subscription) {
        subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        });
      }

      const targetUser = explicitUser || auth.currentUser;
      if (!targetUser) return { ok: true, reason: 'local_only_not_signed_in' };

      const idToken = await targetUser.getIdToken();
      const subResp = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          subscription: subscription.toJSON(),
          deviceLabel: getDeviceLabel(),
        }),
      });
      if (!subResp.ok) return { ok: false, reason: 'server_rejected' };
      return { ok: true };
    } catch {
      return { ok: false, reason: 'subscribe_error' };
    }
  },

  async syncExistingPushSubscription(user) {
    if (!this.isSupported() || Notification.permission !== 'granted') return;
    await this.subscribeToBackgroundPush(user);
  },

  async unsubscribeFromBackgroundPush(explicitUser = null) {
    if (!this.isSupported()) return;
    try {
      const reg = await this.registerServiceWorker();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      const endpoint = sub?.endpoint || '';
      if (sub) await sub.unsubscribe().catch(() => {});
      const targetUser = explicitUser || auth.currentUser;
      if (targetUser) {
        const idToken = await targetUser.getIdToken();
        await fetch('/api/push/unsubscribe', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ endpoint }),
        }).catch(() => {});
      }
    } catch {}
  },

  onPushActionMessage(handler) {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return () => {};
    const listener = (event) => {
      if (event.data && event.data.type === 'qalami_push_action') {
        handler({
          action: String(event.data.action || 'open'),
          payload: event.data.payload && typeof event.data.payload === 'object' ? event.data.payload : {},
        });
      }
    };
    navigator.serviceWorker.addEventListener('message', listener);
    return () => navigator.serviceWorker.removeEventListener('message', listener);
  },
};
