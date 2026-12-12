import { el, t } from './dom.js';
import { icon } from './icons.js';

let deferredPrompt = null;
let isInstalled =
  typeof window !== 'undefined' &&
  (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true);
const isIOS =
  typeof window !== 'undefined' && /iphone|ipad|ipod/i.test(window.navigator.userAgent || '');

const listeners = new Set();

function notify() {
  listeners.forEach((fn) => {
    try { fn(); } catch {}
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    isInstalled = true;
    deferredPrompt = null;
    notify();
  });
}

export const PWAInstallState = {
  getState() {
    return { isInstallable: !!deferredPrompt, isInstalled, isIOS };
  },
  subscribe(cb) {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
  async install() {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      isInstalled = true;
      deferredPrompt = null;
      notify();
      return true;
    }
    return false;
  },
};

export function createPWAInstallButton() {
  if (isInstalled) return null;

  const container = el('div', { className: 'w-full' });

  const render = () => {
    container.replaceChildren();
    if (isInstalled) return;

    if (deferredPrompt) {
      const btn = el('button', {
        type: 'button',
        className: 'btn btn-indigo w-full justify-between',
        style: { padding: '0.75rem 1rem', borderRadius: '1rem' },
        onClick: () => PWAInstallState.install(),
      }, [
        el('div', { className: 'flex items-center gap-2' }, [
          icon('Download', 18),
          el('div', { style: { textAlign: 'start' } }, [
            el('div', { className: 'text-xs font-black' }, t('تثبيت التطبيق على جهازك (PWA)', 'Install App on Your Device')),
            el('div', { style: { fontSize: '10px', opacity: '0.85' } }, t('لاستقبال إشعارات المذاكرة وتنبيهات المنصة حتى والموقع مقفول', 'Receive study & platform alerts even when closed')),
          ]),
        ]),
        el('span', { className: 'q-badge badge-amber' }, t('تثبيت', 'Install')),
      ]);
      container.appendChild(btn);
      return;
    }

    let guideVisible = false;
    const guideBox = el('div', {
      className: 'hidden p-3 mt-2 rounded-2xl border text-xs font-bold',
      style: { background: 'rgba(14, 165, 233, 0.08)', borderColor: 'rgba(14, 165, 233, 0.3)', lineHeight: '1.7' },
    }, isIOS
      ? t(
          '1) افتح الموقع في Safari، 2) اضغط «مشاركة» (Share)، 3) اختر «إضافة إلى الشاشة الرئيسية».',
          '1) Open in Safari, 2) Tap Share, 3) Choose Add to Home Screen.'
        )
      : t(
          'افتح الموقع في Chrome أو Edge ثم اضغط على أيقونة «تثبيت التطبيق» في شريط العنوان لتصلك التنبيهات حتى عند إغلاق المتصفح.',
          'Open in Chrome/Edge and click "Install app" in the address bar to get background alerts.'
        ));

    const toggleBtn = el('button', {
      type: 'button',
      className: 'btn btn-outline w-full justify-between',
      style: { padding: '0.75rem 1rem', borderRadius: '1rem' },
      onClick: () => {
        guideVisible = !guideVisible;
        guideBox.classList.toggle('hidden', !guideVisible);
      },
    }, [
      el('div', { className: 'flex items-center gap-2' }, [
        icon(isIOS ? 'Smartphone' : 'Download', 18),
        el('div', { style: { textAlign: 'start' } }, [
          el('div', { className: 'text-xs font-black' },
            isIOS ? t('تثبيت التطبيق على آيفون / آيباد', 'Install on iPhone / iPad') : t('تثبيت التطبيق على المتصفح / الهاتف', 'Install App on Browser / Device')
          ),
          el('div', { className: 'text-muted', style: { fontSize: '10px' } },
            t('اضغط لعرض خطوات الإضافة السريعة', 'Tap for quick install steps')
          ),
        ]),
      ]),
      el('span', { className: 'q-badge badge-blue' }, t('الخطوات', 'Guide')),
    ]);

    container.appendChild(toggleBtn);
    container.appendChild(guideBox);
  };

  render();
  let wasConnected = false;
  let unsub = null;
  unsub = PWAInstallState.subscribe(() => {
    if (container.isConnected) {
      wasConnected = true;
      render();
    } else if (wasConnected) {
      unsub?.();
      unsub = null;
    }
  });
  return container;
}
