import { el, clearEl, formatRelativeDate, getLanguage, t } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { createPWAInstallButton } from '../core/pwa.js';
import { NotificationService, getLocalizedNotificationText, PushService } from '../services/notificationService.js';

export function createNotificationCenter({ onClose, onOpenPermissionModal, onOpenReminders } = {}) {
  const backdrop = el('div', {
    className: 'q-modal-backdrop anim-fade-in',
    onClick: (e) => { if (e.target === backdrop) onClose?.(); },
  });

  const onUpdate = () => render();
  window.addEventListener('qalami_notifications_updated', onUpdate);

  function render() {
    clearEl(backdrop);
    const lang = getLanguage();
    const list = NotificationService.getNotifications();
    const perm = NotificationService.getPermissionStatus();
    const settings = NotificationService.getSettings();

    backdrop.appendChild(
      el('div', { className: 'q-modal-dialog modal-lg' }, [
        el('div', { className: 'q-modal-header' }, [
          el('div', { className: 'flex items-center gap-2' }, [
            el('div', { className: 'q-brand-logo' }, icon('Bell', 18)),
            el('h2', { className: 'text-base font-black', style: { margin: 0 } }, t(`مركز الإشعارات (${list.length}) 🔔`, `Notification Center (${list.length}) 🔔`)),
          ]),
          el('button', { type: 'button', className: 'btn btn-outline btn-icon', onClick: () => onClose?.() }, icon('X', 18)),
        ]),
        el('div', { className: 'q-modal-body flex flex-col gap-3' }, [
          el('div', { className: 'flex flex-wrap items-center justify-between gap-2' }, [
            el('div', { className: 'flex flex-wrap gap-1-5' }, [
              el('button', {
                type: 'button',
                className: 'btn btn-soft-amber btn-sm',
                onClick: () => NotificationService.sendTestNotification(),
              }, [icon('BellRing', 14), el('span', null, t('تنبيه تجريبي', 'Test Alert'))]),
              el('button', {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                onClick: () => { onClose?.(); onOpenReminders?.(); },
              }, [icon('Clock', 14), el('span', null, t('المواعيد', 'Schedule'))]),
              perm !== 'granted' ? el('button', {
                type: 'button',
                className: 'btn btn-indigo btn-sm',
                onClick: () => { onClose?.(); onOpenPermissionModal?.(); },
              }, t('إعدادات الإذن', 'Permissions')) : null,
            ]),
            el('div', { className: 'flex gap-1-5' }, [
              el('button', {
                type: 'button',
                className: 'btn btn-ghost btn-sm',
                onClick: () => {
                  NotificationService.saveSettings({ ...settings, soundEnabled: !settings.soundEnabled });
                  render();
                },
              }, icon(settings.soundEnabled ? 'Volume2' : 'VolumeX', 15)),
              list.length > 0 ? el('button', {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                onClick: () => NotificationService.markAllAsRead(),
              }, [icon('CheckCheck', 14), el('span', null, t('قراءة الكل', 'Mark Read'))]) : null,
              list.length > 0 ? el('button', {
                type: 'button',
                className: 'btn btn-soft-rose btn-sm',
                onClick: () => NotificationService.clearAll(),
              }, icon('Trash2', 14)) : null,
            ]),
          ]),

          list.length === 0
            ? el('div', { className: 'q-panel p-6 text-center text-muted text-sm font-bold' }, t('لا توجد إشعارات جديدة حالياً 🔕', 'No notifications right now 🔕'))
            : el('div', { className: 'flex flex-col gap-2' }, list.map((n) => {
                const loc = getLocalizedNotificationText(n, lang);
                return el('div', {
                  className: 'q-panel p-3 flex items-start justify-between gap-3',
                  style: {
                    cursor: 'pointer',
                    borderColor: n.isRead ? 'var(--border-color)' : '#f59e0b',
                    background: n.isRead ? 'var(--bg-card)' : 'rgba(245, 158, 11, 0.08)',
                  },
                  onClick: () => NotificationService.markAsRead(n.id),
                }, [
                  el('div', { className: 'flex-1' }, [
                    el('div', { className: 'flex items-center gap-2' }, [
                      !n.isRead ? el('span', { style: { width: '0.5rem', height: '0.5rem', borderRadius: '9999px', background: '#f59e0b' } }) : null,
                      el('span', { className: 'text-sm font-black' }, loc.title),
                    ]),
                    el('p', { className: 'text-xs text-secondary mt-1', style: { margin: '0.25rem 0 0' } }, loc.body),
                  ]),
                  el('span', { className: 'text-xs text-muted' }, formatRelativeDate(n.timestamp, lang)),
                ]);
              })),
        ]),
      ])
    );
  }

  render();

  return {
    el: backdrop,
    destroy() {
      window.removeEventListener('qalami_notifications_updated', onUpdate);
      clearEl(backdrop);
    },
  };
}

export function createNotificationPermissionModal({ onClose, onGranted } = {}) {
  let statusMsg = '';
  let soundEnabled = NotificationService.getSettings().soundEnabled;
  let perm = NotificationService.getPermissionStatus();

  const backdrop = el('div', {
    className: 'q-modal-backdrop anim-fade-in',
    onClick: (e) => { if (e.target === backdrop) onClose?.(); },
  });

  async function handleEnable() {
    const res = await NotificationService.requestPermission();
    perm = res;
    if (res === 'granted') {
      await PushService.subscribeToBackgroundPush().catch(() => {});
      NotificationService.sendTestNotification();
      statusMsg = t('تم تفعيل الإشعارات والمنبه الصوتي بنجاح ✅', 'Notifications enabled successfully ✅');
      onGranted?.();
    } else {
      statusMsg = t('المتصفح لم يمنح الإذن. تأكد من إعدادات الموقع في المتصفح.', 'Permission was not granted. Check browser site settings.');
    }
    render();
  }

  function render() {
    clearEl(backdrop);
    const installBtn = createPWAInstallButton();

    backdrop.appendChild(
      el('div', { className: 'q-modal-dialog' }, [
        el('div', { className: 'q-modal-header' }, [
          el('div', { className: 'flex items-center gap-2' }, [
            el('div', { className: 'q-brand-logo' }, icon('BellRing', 18)),
            el('h2', { className: 'text-base font-black', style: { margin: 0 } }, t('إعدادات الإشعارات والتنبيهات 🔔', 'Notifications & Alerts Setup 🔔')),
          ]),
          el('button', { type: 'button', className: 'btn btn-outline btn-icon', onClick: () => onClose?.() }, icon('X', 18)),
        ]),
        el('div', { className: 'q-modal-body flex flex-col gap-4' }, [
          el('div', { className: 'q-panel p-4 text-center flex flex-col gap-2', style: { background: 'var(--bg-surface)' } }, [
            el('div', { className: 'text-sm font-black' },
              perm === 'granted'
                ? t('الإشعارات مفعلة على هذا الجهاز ✅', 'Notifications are active on this device ✅')
                : perm === 'denied'
                ? t('الإشعارات محظورة من المتصفح 🔒', 'Notifications blocked by browser 🔒')
                : t('هل ترغب بتلقي تنبيهات المذاكرة والأخبار؟', 'Would you like to receive study alerts?')),
            el('p', { className: 'text-xs text-muted', style: { margin: 0 } }, t('تساعدك الإشعارات على الالتزام بمواعيد المراجعة والاختبارات الجديدة.', 'Helps you stay on track with study schedules and new quizzes.')),
          ]),
          statusMsg ? el('div', { className: 'btn-soft-amber p-3 rounded-xl text-xs font-black' }, statusMsg) : null,
          el('div', { className: 'flex items-center justify-between q-panel p-3' }, [
            el('span', { className: 'text-sm font-black flex items-center gap-2' }, [icon(soundEnabled ? 'Volume2' : 'VolumeX', 16), el('span', null, t('الأصوات والنغمات التعليمية', 'Study Alert Sounds'))]),
            el('button', {
              type: 'button',
              className: `btn btn-sm ${soundEnabled ? 'btn-emerald' : 'btn-outline'}`,
              onClick: () => {
                soundEnabled = !soundEnabled;
                const s = NotificationService.getSettings();
                NotificationService.saveSettings({ ...s, soundEnabled });
                render();
              },
            }, soundEnabled ? t('مفعّل', 'On') : t('صامت', 'Muted')),
          ]),
          el('div', { className: 'flex flex-col gap-2' }, [
            el('button', { type: 'button', className: 'btn btn-primary btn-lg w-full', onClick: handleEnable }, [
              icon('Bell', 18), el('span', null, t('السماح بالإشعارات وتجربتها 🔔', 'Allow & Test Notifications 🔔')),
            ]),
            installBtn,
          ]),
        ]),
      ])
    );
  }

  render();

  return {
    el: backdrop,
    destroy() { clearEl(backdrop); },
  };
}
