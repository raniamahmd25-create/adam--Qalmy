import { el, clearEl, createAvatarEl } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { AdminService } from '../services/adminService.js';

const PIN_LENGTH = 6;

export function createAdminPanelModal({ onClose, onContentDeleted } = {}) {
  AdminService.lock();
  let view = 'login'; // 'login' | 'menu' | 'users' | 'content'
  let password = '';
  let showPass = false;
  let loginError = '';
  let isLoggingIn = false;
  let shakeError = false;
  let shakeTimer = null;
  let pendingSubmitTimer = null;

  let users = [];
  let usersLoading = false;
  let userSearch = '';
  let busyUserKey = null;

  let contentItems = [];
  let contentLoading = false;
  let contentSearch = '';
  let contentFilter = 'all';
  let deletingItemKey = null;

  let errorMsg = '';

  const backdrop = el('div', {
    className: 'q-modal-backdrop anim-fade-in',
    style: { zIndex: '115' },
    onClick: (e) => { if (e.target === backdrop) onClose?.(); },
  });

  async function loadUsers() {
    usersLoading = true;
    errorMsg = '';
    render();
    try {
      users = await AdminService.fetchUsers();
    } catch (err) {
      errorMsg = err?.message || 'تعذر تحميل المستخدمين';
      if (!AdminService.isUnlocked()) view = 'login';
    } finally {
      usersLoading = false;
      render();
    }
  }

  async function loadAllContent() {
    contentLoading = true;
    errorMsg = '';
    render();
    try {
      contentItems = await AdminService.fetchAllContent();
    } catch (err) {
      errorMsg = err?.message || 'تعذر تحميل المحتويات';
      if (!AdminService.isUnlocked()) view = 'login';
    } finally {
      contentLoading = false;
      render();
    }
  }

  async function submitPin(pinValue) {
    if (isLoggingIn || pinValue.length < PIN_LENGTH) return;
    isLoggingIn = true;
    loginError = '';
    shakeError = false;
    render();
    try {
      await AdminService.login(pinValue);
      password = '';
      view = 'menu';
    } catch (err) {
      loginError = err?.message || 'كلمة السر غير صحيحة';
      password = '';
      shakeError = true;
      if (shakeTimer) clearTimeout(shakeTimer);
      shakeTimer = setTimeout(() => {
        shakeError = false;
        if (backdrop.isConnected && view === 'login') render();
      }, 450);
    } finally {
      isLoggingIn = false;
      render();
    }
  }

  function handleDigitPress(digit) {
    if (isLoggingIn || view !== 'login') return;
    if (password.length >= PIN_LENGTH) return;
    loginError = '';
    shakeError = false;
    password += String(digit);
    render();
    if (password.length === PIN_LENGTH) {
      const candidate = password;
      if (pendingSubmitTimer) clearTimeout(pendingSubmitTimer);
      pendingSubmitTimer = setTimeout(() => {
        pendingSubmitTimer = null;
        submitPin(candidate);
      }, 90);
    }
  }

  function handleBackspace() {
    if (isLoggingIn || view !== 'login' || password.length === 0) return;
    loginError = '';
    shakeError = false;
    password = password.slice(0, -1);
    render();
  }

  function handleClearPin() {
    if (isLoggingIn || view !== 'login' || password.length === 0) return;
    loginError = '';
    shakeError = false;
    password = '';
    render();
  }

  function onKeyDown(e) {
    if (view !== 'login' || !backdrop.isConnected) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^[0-9]$/.test(e.key)) {
      e.preventDefault();
      handleDigitPress(e.key);
    } else if (/^[٠-٩]$/.test(e.key)) {
      e.preventDefault();
      handleDigitPress(String(e.key.charCodeAt(0) - 0x0660));
    } else if (/^[۰-۹]$/.test(e.key)) {
      e.preventDefault();
      handleDigitPress(String(e.key.charCodeAt(0) - 0x06f0));
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      handleBackspace();
    } else if (e.key === 'Delete') {
      e.preventDefault();
      handleClearPin();
    }
  }
  window.addEventListener('keydown', onKeyDown);

  async function handleToggleBan(user) {
    const key = user.uid || user.email || '';
    if (!key) return;
    const currentlyBanned = Boolean(user.banned || user.isBanned);
    busyUserKey = key;
    errorMsg = '';
    render();
    try {
      const target = {
        userId: user.uid || undefined,
        uid: user.uid || undefined,
        email: user.email || undefined,
        name: user.name || undefined,
      };
      const matchesTarget = (u) => Boolean(
        (user.uid && u.uid === user.uid) ||
        (user.email && u.email && u.email.toLowerCase() === user.email.toLowerCase())
      );
      if (currentlyBanned) {
        await AdminService.unbanUser(target);
        users = users.map((u) => (matchesTarget(u) ? { ...u, banned: false, isBanned: false, bannedAt: null } : u));
      } else {
        await AdminService.banUser(target);
        const nowIso = new Date().toISOString();
        users = users.map((u) => (matchesTarget(u) ? { ...u, banned: true, isBanned: true, bannedAt: nowIso } : u));
      }
    } catch (err) {
      errorMsg = err?.message || 'حدث خطأ';
      if (!AdminService.isUnlocked()) view = 'login';
    } finally {
      busyUserKey = null;
      render();
    }
  }

  async function handleDeleteItem(item) {
    const key = `${item.kind}:${item.id}`;
    deletingItemKey = key;
    errorMsg = '';
    render();
    try {
      await AdminService.deleteContentItem(item.kind, item.id);
      contentItems = contentItems.filter((x) => !(x.kind === item.kind && x.id === item.id));
      onContentDeleted?.(item.kind, item.id);
    } catch (err) {
      errorMsg = err?.message || 'تعذر الحذف';
      if (!AdminService.isUnlocked()) view = 'login';
    } finally {
      deletingItemKey = null;
      render();
    }
  }

  function render() {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    const focusedKey = activeEl && backdrop.contains(activeEl) ? activeEl.dataset?.adminInput : null;
    const selStart = focusedKey && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
    const selEnd = focusedKey && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;

    clearEl(backdrop);

    const header = el('div', { className: 'q-modal-header' }, [
      el('div', { className: 'flex items-center gap-2' }, [
        view !== 'login' && view !== 'menu' ? el('button', {
          type: 'button',
          className: 'btn btn-outline btn-icon',
          title: 'رجوع',
          onClick: () => { errorMsg = ''; view = 'menu'; render(); },
        }, icon('ArrowRight', 17)) : null,
        el('div', {
          className: 'q-brand-logo',
          style: { background: 'linear-gradient(135deg, #e11d48, #9f1239)', color: '#fff' },
        }, icon('ShieldAlert', 18)),
        el('div', null, [
          el('h2', { className: 'text-base font-black', style: { margin: 0 } }, 'لوحة الأدمن'),
          el('p', { className: 'text-xs text-muted', style: { margin: 0 } },
            view === 'login' ? 'أدخل كلمة سر الإدارة للمتابعة'
              : view === 'menu' ? 'إدارة المستخدمين ومحتويات الموقع'
              : view === 'users' ? 'كل مستخدمين الموقع وحالة الحظر'
              : 'حذف أي مذكرات أو فيديوهات أو أسئلة'),
        ]),
      ]),
      el('div', { className: 'flex items-center gap-2' }, [
        view !== 'login' ? el('button', {
          type: 'button',
          className: 'btn btn-outline btn-sm',
          onClick: () => {
            AdminService.lock();
            password = '';
            loginError = '';
            shakeError = false;
            view = 'login';
            render();
          },
        }, [icon('Lock', 14), el('span', null, 'قفل')]) : null,
        el('button', { type: 'button', className: 'btn btn-outline btn-icon', onClick: () => onClose?.() }, icon('X', 18)),
      ]),
    ]);

    let body;
    if (view === 'login') {
      const dots = Array.from({ length: PIN_LENGTH }, (_, idx) => {
        const ch = password[idx] || '';
        const isFilled = idx < password.length;
        const cls = [
          'pin-dot',
          isFilled ? 'is-filled' : '',
          showPass ? 'is-revealed' : '',
          loginError && !isFilled ? 'is-error' : '',
        ].filter(Boolean).join(' ');
        return el('div', { className: cls }, showPass && isFilled ? ch : '');
      });

      const keypadButtons = [
        '1', '2', '3',
        '4', '5', '6',
        '7', '8', '9',
      ].map((num) =>
        el('button', {
          type: 'button',
          className: 'pin-key-btn',
          disabled: isLoggingIn,
          'aria-label': `رقم ${num}`,
          onClick: () => handleDigitPress(num),
        }, num)
      );

      keypadButtons.push(
        el('button', {
          type: 'button',
          className: 'pin-key-btn pin-key-util',
          disabled: isLoggingIn || password.length === 0,
          'aria-label': 'مسح الكل',
          onClick: handleClearPin,
        }, 'مسح'),
        el('button', {
          type: 'button',
          className: 'pin-key-btn',
          disabled: isLoggingIn,
          'aria-label': 'رقم 0',
          onClick: () => handleDigitPress('0'),
        }, '0'),
        el('button', {
          type: 'button',
          className: 'pin-key-btn pin-key-util',
          disabled: isLoggingIn || password.length === 0,
          'aria-label': 'حذف رقم',
          onClick: handleBackspace,
        }, icon('Delete', 22))
      );

      body = el('div', { className: 'pin-lock-shell' }, [
        el('div', { className: 'text-center' }, [
          el('div', {
            style: {
              width: '3.25rem', height: '3.25rem', borderRadius: '1.1rem',
              background: 'rgba(225,29,72,0.14)', color: '#e11d48',
              display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 0.65rem',
            },
          }, icon('Lock', 24)),
          el('h3', { className: 'text-base font-black', style: { margin: '0 0 0.2rem' } }, 'أدخل رمز الأدمن'),
          el('p', { className: 'text-xs text-muted', style: { margin: 0 } }, 'اختر الأرقام الستة لفتح لوحة الأدمن'),
        ]),
        el('div', {
          className: `pin-dots-row${shakeError ? ' is-shake' : ''}`,
          role: 'status',
          'aria-label': `تم إدخال ${password.length} من ${PIN_LENGTH} أرقام`,
        }, dots),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          style: { fontSize: '0.75rem', padding: '0.25rem 0.65rem', color: 'var(--text-muted)' },
          onClick: () => { showPass = !showPass; render(); },
        }, [
          icon(showPass ? 'EyeOff' : 'Eye', 14),
          el('span', null, showPass ? 'إخفاء الأرقام' : 'إظهار الأرقام'),
        ]),
        el('div', { className: 'pin-status-slot' }, [
          isLoggingIn
            ? el('span', { className: 'text-muted' }, 'جاري التحقق من الرمز...')
            : loginError
            ? el('span', { style: { color: '#e11d48' } }, loginError)
            : null,
        ]),
        el('div', { className: 'pin-keypad-grid', dir: 'ltr' }, keypadButtons),
      ]);
    } else if (view === 'menu') {
      body = el('div', { className: 'flex flex-col gap-3', style: { maxWidth: '30rem', margin: '0.5rem auto' } }, [
        el('button', {
          type: 'button',
          className: 'q-panel semantic-card p-5 flex items-center justify-between gap-4',
          style: { cursor: 'pointer', border: '2px solid rgba(225,29,72,0.45)', background: 'rgba(225,29,72,0.08)' },
          onClick: () => { view = 'users'; loadUsers(); },
        }, [
          el('div', { className: 'flex items-center gap-3' }, [
            el('div', { className: 'btn btn-rose btn-icon', style: { width: '3rem', height: '3rem' } }, icon('Ban', 22)),
            el('div', { style: { textAlign: 'start' } }, [
              el('div', { className: 'text-base font-black' }, 'حظر ناس'),
              el('div', { className: 'text-xs text-muted' }, 'عرض كل مستخدمين الموقع وحظرهم أو فك الحظر عنهم'),
            ]),
          ]),
          icon('Users', 20),
        ]),
        el('button', {
          type: 'button',
          className: 'q-panel semantic-card p-5 flex items-center justify-between gap-4',
          style: { cursor: 'pointer', border: '2px solid rgba(245,158,11,0.5)', background: 'rgba(245,158,11,0.08)' },
          onClick: () => { view = 'content'; loadAllContent(); },
        }, [
          el('div', { className: 'flex items-center gap-3' }, [
            el('div', { className: 'btn btn-primary btn-icon', style: { width: '3rem', height: '3rem' } }, icon('Trash2', 22)),
            el('div', { style: { textAlign: 'start' } }, [
              el('div', { className: 'text-base font-black' }, 'مسح'),
              el('div', { className: 'text-xs text-muted' }, 'عرض كل المذكرات والفيديوهات والأسئلة ومسح أي منها من الموقع'),
            ]),
          ]),
          icon('Trash2', 20),
        ]),
      ]);
    } else if (view === 'users') {
      const q = userSearch.trim().toLowerCase();
      const filteredUsers = !q ? users : users.filter((u) =>
        (u.name || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.uid || '').toLowerCase().includes(q)
      );

      body = el('div', { className: 'flex flex-col gap-3' }, [
        el('div', { className: 'flex gap-2' }, [
          el('input', {
            type: 'search',
            className: 'q-input flex-1',
            dataset: { adminInput: 'userSearch' },
            value: userSearch,
            placeholder: 'ابحث باسم المستخدم أو الإيميل...',
            onInput: (e) => { userSearch = e.target.value; render(); },
          }),
          el('button', { type: 'button', className: 'btn btn-outline', onClick: loadUsers }, [
            icon('RefreshCw', 16), el('span', null, 'تحديث'),
          ]),
        ]),
        usersLoading
          ? el('div', { className: 'p-6 text-center text-sm font-bold text-muted' }, 'جاري تحميل مستخدمين الموقع...')
          : filteredUsers.length === 0
          ? el('div', { className: 'q-panel p-6 text-center text-sm font-bold text-muted' }, 'لا يوجد مستخدمون مسجلون حالياً')
          : el('div', { className: 'flex flex-col gap-2' }, filteredUsers.map((u) => {
              const key = u.uid || u.email || '';
              const isBusy = busyUserKey === key;
              const isBanned = Boolean(u.banned || u.isBanned);
              return el('div', {
                className: 'q-panel p-3 flex flex-wrap items-center justify-between gap-3',
                style: isBanned ? { borderColor: 'rgba(225,29,72,0.55)', background: 'rgba(225,29,72,0.06)' } : undefined,
              }, [
                el('div', { className: 'flex items-center gap-3 flex-1' }, [
                  createAvatarEl({ photoURL: u.photoURL, name: u.name || u.email || 'U', sizePx: 40 }),
                  el('div', null, [
                    el('div', { className: 'flex flex-wrap items-center gap-2' }, [
                      el('span', { className: 'text-sm font-black' }, u.name || u.email || u.uid || 'مستخدم'),
                      isBanned ? el('span', { className: 'q-badge badge-rose' }, 'محظور') : null,
                    ]),
                    u.email ? el('div', { className: 'text-xs text-muted', dir: 'ltr' }, u.email) : null,
                  ]),
                ]),
                isBanned
                  ? el('button', {
                      type: 'button',
                      className: 'btn btn-emerald btn-sm',
                      disabled: isBusy,
                      onClick: () => handleToggleBan(u),
                    }, [icon('ShieldCheck', 15), el('span', null, isBusy ? 'جاري الفك...' : 'فك الحظر')])
                  : el('button', {
                      type: 'button',
                      className: 'btn btn-rose btn-sm',
                      disabled: isBusy,
                      onClick: () => handleToggleBan(u),
                    }, [icon('Ban', 15), el('span', null, isBusy ? 'جاري الحظر...' : 'الحظر من الموقع')]),
              ]);
            })),
      ]);
    } else {
      const q = contentSearch.trim().toLowerCase();
      const filteredContent = contentItems.filter((item) => {
        if (contentFilter !== 'all' && item.kind !== contentFilter) return false;
        if (!q) return true;
        return (
          item.title.toLowerCase().includes(q) ||
          item.author.toLowerCase().includes(q) ||
          item.subLabel.toLowerCase().includes(q)
        );
      });

      const docCount = contentItems.filter((i) => i.kind === 'document').length;
      const vidCount = contentItems.filter((i) => i.kind === 'video').length;
      const quizCount = contentItems.filter((i) => i.kind === 'quiz').length;
      const postCount = contentItems.filter((i) => i.kind === 'post').length;
      const commentCount = contentItems.filter((i) => i.kind === 'comment').length;

      body = el('div', { className: 'flex flex-col gap-3' }, [
        el('div', { className: 'flex flex-wrap gap-2' }, [
          el('input', {
            type: 'search',
            className: 'q-input flex-1',
            dataset: { adminInput: 'contentSearch' },
            value: contentSearch,
            placeholder: 'ابحث في المذكرات والفيديوهات والأسئلة والبوستات والتعليقات...',
            onInput: (e) => { contentSearch = e.target.value; render(); },
          }),
          el('button', { type: 'button', className: 'btn btn-outline', onClick: loadAllContent }, [
            icon('RefreshCw', 16), el('span', null, 'تحديث'),
          ]),
        ]),
        el('div', { className: 'flex flex-wrap gap-1-5' }, [
          ['all', `الكل (${contentItems.length})`],
          ['document', `مذكرات (${docCount})`],
          ['video', `فيديوهات (${vidCount})`],
          ['quiz', `أسئلة (${quizCount})`],
          ['post', `بوستات (${postCount})`],
          ['comment', `تعليقات (${commentCount})`],
        ].map(([id, lbl]) =>
          el('button', {
            type: 'button',
            className: `btn btn-sm ${contentFilter === id ? 'btn-primary' : 'btn-outline'}`,
            onClick: () => { contentFilter = id; render(); },
          }, lbl)
        )),
        contentLoading
          ? el('div', { className: 'p-6 text-center text-sm font-bold text-muted' }, 'جاري تحميل كل محتويات الموقع...')
          : filteredContent.length === 0
          ? el('div', { className: 'q-panel p-6 text-center text-sm font-bold text-muted' }, 'لا يوجد محتوى مطابق للعرض')
          : el('div', { className: 'flex flex-col gap-2' }, filteredContent.map((item) => {
              const key = `${item.kind}:${item.id}`;
              const isDeleting = deletingItemKey === key;
              const badgeCls =
                item.kind === 'document' ? 'badge-amber'
                  : item.kind === 'video' ? 'badge-rose'
                  : item.kind === 'quiz' ? 'badge-emerald'
                  : item.kind === 'post' ? 'badge-indigo'
                  : 'badge-slate';
              return el('div', { className: 'q-panel p-3 flex flex-wrap items-center justify-between gap-3' }, [
                el('div', { className: 'flex-1' }, [
                  el('div', { className: 'flex flex-wrap items-center gap-2' }, [
                    el('span', { className: 'text-sm font-black' }, item.title),
                    el('span', { className: `q-badge ${badgeCls}` }, item.subLabel),
                  ]),
                  el('div', { className: 'text-xs text-muted mt-1' }, `الناشر: ${item.author}`),
                ]),
                el('button', {
                  type: 'button',
                  className: 'btn btn-rose btn-sm',
                  disabled: isDeleting,
                  onClick: () => handleDeleteItem(item),
                }, [icon('Trash2', 15), el('span', null, isDeleting ? 'جاري المسح...' : 'مسح')]),
              ]);
            })),
      ]);
    }

    backdrop.appendChild(
      el('div', { className: 'q-modal-dialog modal-xl' }, [
        header,
        el('div', { className: 'q-modal-body' }, [
          errorMsg ? el('div', { className: 'btn-soft-rose p-3 rounded-xl text-xs font-black mb-3' }, errorMsg) : null,
          body,
        ]),
      ])
    );

    if (focusedKey) {
      const targetInput = backdrop.querySelector(`[data-admin-input="${focusedKey}"]`);
      if (targetInput) {
        targetInput.focus({ preventScroll: true });
        if (typeof selStart === 'number' && typeof selEnd === 'number') {
          try { targetInput.setSelectionRange(selStart, selEnd); } catch {}
        }
      }
    }
  }

  render();

  return {
    el: backdrop,
    destroy() {
      window.removeEventListener('keydown', onKeyDown);
      if (shakeTimer) clearTimeout(shakeTimer);
      if (pendingSubmitTimer) clearTimeout(pendingSubmitTimer);
      AdminService.lock();
      clearEl(backdrop);
    },
  };
}
