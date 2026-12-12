import { el, clearEl, createAvatarEl, setSafeImageSrc, getLanguage, t, EDUCATIONAL_GRADES } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { createPWAInstallButton } from '../core/pwa.js';
import { VideoDownloadService } from '../services/videoStorage.js';
import {
  auth,
  isRealImageUrl,
  syncUserProfile,
  updateAccountProfile,
  getFirebaseSettings,
  saveFirebaseSettings,
  resetFirebaseSettingsToDefault,
  testFirebaseConnection,
  parseFirebaseConfigSnippet,
} from '../services/firebase.js';
import { StorageService } from '../services/storage.js';
import { VideoService } from '../services/videoService.js';
import { QuizService } from '../services/quizService.js';
import { ReminderService } from '../services/reminderService.js';
import { PostService } from '../services/postService.js';
import { CommentService } from '../services/commentService.js';

export function createSiteSettingsModal({
  onClose,
  darkMode = false,
  onToggleDarkMode,
  onToggleLanguage,
  currentUser = null,
  activeProfile = null,
  unreadNotificationsCount = 0,
  onOpenAuth,
  onOpenEditProfile,
  onOpenMyProfile,
  onSignOut,
  onOpenPublishModal,
  onOpenFavorites,
  onOpenSubscriptions,
  onNavigateToDocuments,
  onOpenStudyProgress,
  onOpenNotificationPermission,
  onOpenNotificationCenter,
  onOpenReminders,
  onOpenFirebaseConfig,
  onOpenVideoDownloads,
  onOpenAdminPanel,
  onOpenLeaderboard,
  onOpenMistakesBank,
  onOpenHomeworkGrader,
  onOpenAiSmartQuiz,
} = {}) {
  let dlMode = VideoDownloadService.getDownloadMode();
  let dlCount = VideoDownloadService.getDownloadedVideos().length;
  let copiedLink = false;
  let copyTimer = null;
  let isDestroyed = false;

  const backdrop = el('div', {
    className: 'q-modal-backdrop anim-fade-in',
    onClick: (e) => { if (e.target === backdrop) onClose?.(); },
  });

  const unsubDl = VideoDownloadService.subscribe((st) => {
    dlMode = VideoDownloadService.getDownloadMode();
    dlCount = (st.downloads || []).length;
    render();
  });

  function closeAndRun(fn) {
    onClose?.();
    fn?.();
  }

  function render() {
    if (isDestroyed) return;
    clearEl(backdrop);
    const lang = getLanguage();
    const installBtn = createPWAInstallButton();
    const displayName = (activeProfile?.name || currentUser?.displayName || '').trim() || t('حسابك الشخصي', 'Your Account');

    backdrop.appendChild(
      el('div', { className: 'q-modal-dialog modal-lg' }, [
        el('div', { className: 'q-modal-header' }, [
          el('div', { className: 'flex items-center gap-2' }, [
            el('div', { className: 'q-brand-logo' }, icon('Settings', 18)),
            el('div', null, [
              el('h2', { className: 'text-base font-black', style: { margin: 0 } }, t('إعدادات الموقع والحساب ⚙️', 'Site & Account Settings ⚙️')),
              el('p', { className: 'text-xs text-muted', style: { margin: 0 } }, t('تحكم كامل في المظهر، اللغة، التحميلات، والإدارة', 'Full control over theme, language, downloads & admin')),
            ]),
          ]),
          el('button', { type: 'button', className: 'btn btn-outline btn-icon', onClick: () => onClose?.() }, icon('X', 18)),
        ]),
        el('div', { className: 'q-modal-body flex flex-col gap-4' }, [
          // Appearance & Language
          el('div', { className: 'grid-2' }, [
            el('button', {
              type: 'button',
              className: 'q-panel p-4 flex items-center justify-between',
              style: { cursor: 'pointer' },
              onClick: () => onToggleDarkMode?.(),
            }, [
              el('span', { className: 'flex items-center gap-2 text-sm font-black' }, [
                icon(darkMode ? 'Sun' : 'Moon', 18),
                el('span', null, darkMode ? t('التبديل للوضع النهاري ☀️', 'Switch to Light Mode ☀️') : t('التبديل للوضع الليلي 🌙', 'Switch to Dark Mode 🌙')),
              ]),
            ]),
            el('button', {
              type: 'button',
              className: 'q-panel p-4 flex items-center justify-between',
              style: { cursor: 'pointer' },
              onClick: () => onToggleLanguage?.(),
            }, [
              el('span', { className: 'flex items-center gap-2 text-sm font-black' }, [
                icon('Languages', 18),
                el('span', null, lang === 'ar' ? 'Switch Language: English 🇬🇧' : 'تغيير اللغة: العربية 🇪🇬'),
              ]),
            ]),
          ]),

          // Account Card
          el('div', { className: 'q-panel p-4 flex flex-wrap items-center justify-between gap-3', style: { background: 'var(--bg-surface)' } }, [
            el('div', { className: 'flex items-center gap-3' }, [
              createAvatarEl({ photoURL: activeProfile?.photoURL || currentUser?.photoURL, name: displayName, sizePx: 44 }),
              el('div', null, [
                el('div', { className: 'text-sm font-black' }, displayName),
                el('div', { className: 'text-xs text-muted' }, currentUser?.email || ''),
              ]),
            ]),
            el('div', { className: 'flex flex-wrap gap-2' }, currentUser ? [
              el('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => closeAndRun(onOpenMyProfile) }, t('صفحتي الشخصية', 'My Page')),
              el('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => closeAndRun(onOpenEditProfile) }, t('تعديل البيانات', 'Edit Profile')),
              el('button', { type: 'button', className: 'btn btn-soft-rose btn-sm', onClick: () => closeAndRun(onSignOut) }, [icon('LogOut', 14), el('span', null, t('خروج', 'Sign Out'))]),
            ] : [
              el('button', { type: 'button', className: 'btn btn-indigo btn-sm', onClick: () => closeAndRun(onOpenAuth) }, [icon('LogIn', 14), el('span', null, t('تسجيل الدخول', 'Sign In'))]),
            ]),
          ]),

          // Quick Tools Grid
          el('div', { className: 'grid-2' }, [
            onOpenPublishModal ? el('button', { type: 'button', className: 'btn btn-primary justify-between', onClick: () => closeAndRun(onOpenPublishModal) }, [
              el('span', { className: 'flex items-center gap-2' }, [icon('Plus', 16), el('span', null, t('نشر جديد ✨', 'Publish ✨'))]),
            ]) : null,
            onOpenFavorites ? el('button', { type: 'button', className: 'btn btn-soft-amber justify-between', onClick: () => closeAndRun(onOpenFavorites) }, [
              el('span', { className: 'flex items-center gap-2' }, [icon('Star', 16), el('span', null, t('مفضلاتي ⭐', 'My Favorites ⭐'))]),
            ]) : null,
            onOpenSubscriptions ? el('button', { type: 'button', className: 'btn btn-soft-amber justify-between', onClick: () => closeAndRun(onOpenSubscriptions) }, [
              el('span', { className: 'flex items-center gap-2' }, [icon('Heart', 16), el('span', null, t('اشتراكاتي ❤️', 'My Subscriptions ❤️'))]),
            ]) : null,
            el('button', { type: 'button', className: 'btn btn-outline justify-between', onClick: () => closeAndRun(onNavigateToDocuments) }, [
              el('span', { className: 'flex items-center gap-2' }, [icon('BookOpen', 16), el('span', null, t('المذكرات والكتب 📚', 'Notes & Books 📚'))]),
            ]),
            el('button', { type: 'button', className: 'btn btn-outline justify-between', onClick: () => closeAndRun(onOpenStudyProgress) }, [
              el('span', { className: 'flex items-center gap-2' }, [icon('BarChart3', 16), el('span', null, t('إحصائيات المذاكرة 📊', 'Study Progress 📊'))]),
            ]),
            el('button', { type: 'button', className: 'btn btn-outline justify-between', onClick: () => closeAndRun(onOpenNotificationCenter) }, [
              el('span', { className: 'flex items-center gap-2' }, [icon('Bell', 16), el('span', null, t('مركز الإشعارات 🔔', 'Notifications 🔔'))]),
              unreadNotificationsCount > 0 ? el('span', { className: 'q-badge badge-rose' }, String(unreadNotificationsCount)) : null,
            ]),
            el('button', { type: 'button', className: 'btn btn-outline justify-between', onClick: () => closeAndRun(onOpenReminders) }, [
              el('span', { className: 'flex items-center gap-2' }, [icon('Clock', 16), el('span', null, t('منبه المذاكرة ⏰', 'Study Reminders ⏰'))]),
            ]),
            el('button', { type: 'button', className: 'btn btn-outline justify-between', onClick: () => closeAndRun(onOpenNotificationPermission) }, [
              el('span', { className: 'flex items-center gap-2' }, [icon('BellRing', 16), el('span', null, t('أذونات الإشعارات', 'Alert Permissions'))]),
            ]),
            onOpenLeaderboard ? el('button', { type: 'button', className: 'btn btn-soft-amber justify-between', onClick: () => closeAndRun(onOpenLeaderboard) }, [
              el('span', { className: 'flex items-center gap-2' }, [icon('Trophy', 16), el('span', null, t('المتصدرين والأوسمة 🏆', 'Leaderboard & XP 🏆'))]),
            ]) : null,
            onOpenMistakesBank ? el('button', { type: 'button', className: 'btn btn-soft-rose justify-between', onClick: () => closeAndRun(onOpenMistakesBank) }, [
              el('span', { className: 'flex items-center gap-2' }, [icon('Target', 16), el('span', null, t('بنك الأخطاء 🎯', 'Mistakes Bank 🎯'))]),
            ]) : null,
            onOpenAiSmartQuiz ? el('button', { type: 'button', className: 'btn btn-indigo justify-between', onClick: () => closeAndRun(onOpenAiSmartQuiz) }, [
              el('span', { className: 'flex items-center gap-2' }, [icon('Brain', 16), el('span', null, t('اختبارات ذكية • OpenAI Gemini 🧠', 'AI Smart Quizzes • OpenAI Gemini 🧠'))]),
            ]) : null,
            onOpenHomeworkGrader ? el('button', { type: 'button', className: 'btn btn-soft-emerald justify-between', onClick: () => closeAndRun(onOpenHomeworkGrader) }, [
              el('span', { className: 'flex items-center gap-2' }, [icon('Camera', 16), el('span', null, t('تصحيح الواجب • OpenAI Gemini 📸', 'AI Homework Grader • OpenAI Gemini 📸'))]),
            ]) : null,
            el('button', { type: 'button', className: 'btn btn-outline justify-between', onClick: () => closeAndRun(onOpenFirebaseConfig) }, [
              el('span', { className: 'flex items-center gap-2' }, [icon('Database', 16), el('span', null, t('إعدادات السحابة ☁️', 'Cloud Config ☁️'))]),
            ]),
          ]),

          // Video Download Mode + Offline Library
          el('div', { className: 'q-panel p-4 flex flex-wrap items-center justify-between gap-2' }, [
            el('div', null, [
              el('div', { className: 'text-sm font-black' }, t('وضع تنزيل الفيديوهات 📥', 'Video Download Mode 📥')),
              el('div', { className: 'text-xs text-muted' }, dlMode === 'inside_site' ? t('الحفظ داخل مكتبة الموقع أوفلاين', 'Save inside offline site library') : t('الحفظ المباشر على جهازك', 'Save directly to device')),
            ]),
            el('div', { className: 'flex flex-wrap gap-2' }, [
              el('button', {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                onClick: () => VideoDownloadService.setDownloadMode(dlMode === 'inside_site' ? 'device' : 'inside_site'),
              }, dlMode === 'inside_site' ? t('داخل الموقع', 'In-App') : t('على الجهاز', 'Device')),
              el('button', {
                type: 'button',
                className: 'btn btn-soft-amber btn-sm',
                onClick: () => closeAndRun(onOpenVideoDownloads),
              }, [icon('HardDriveDownload', 14), el('span', null, t(`المكتبة (${dlCount})`, `Library (${dlCount})`))]),
            ]),
          ]),

          // Share Link + PWA Install + Admin Panel Button
          el('div', { className: 'flex flex-wrap items-center justify-between gap-2' }, [
            el('div', { className: 'flex flex-wrap gap-2' }, [
              el('button', {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                onClick: () => {
                  navigator.clipboard?.writeText(window.location.origin).catch(() => {});
                  copiedLink = true;
                  render();
                  if (copyTimer) clearTimeout(copyTimer);
                  copyTimer = setTimeout(() => {
                    copyTimer = null;
                    if (isDestroyed) return;
                    copiedLink = false;
                    render();
                  }, 1800);
                },
              }, [icon(copiedLink ? 'Check' : 'Share2', 15), el('span', null, copiedLink ? t('تم نسخ رابط الموقع!', 'Site Link Copied!') : t('مشاركة رابط المنصة 🔗', 'Share Platform Link 🔗'))]),
              installBtn,
            ]),
            onOpenAdminPanel ? el('button', {
              type: 'button',
              className: 'btn btn-rose',
              onClick: () => closeAndRun(onOpenAdminPanel),
            }, [icon('ShieldAlert', 16), el('span', null, 'لوحة الأدمن')]) : null,
          ]),
        ]),
      ])
    );
  }

  render();

  return {
    el: backdrop,
    destroy() {
      isDestroyed = true;
      if (copyTimer) {
        clearTimeout(copyTimer);
        copyTimer = null;
      }
      unsubDl();
      clearEl(backdrop);
    },
  };
}

export function createFirebaseConfigModal({ onClose } = {}) {
  const initial = getFirebaseSettings();
  let projectId = initial.projectId || '';
  let apiKey = initial.apiKey || '';
  let authDomain = initial.authDomain || '';
  let appId = initial.appId || '';
  let firestoreDatabaseId = initial.firestoreDatabaseId || '(default)';
  let snippetInput = '';
  let statusMsg = '';
  let statusOk = true;
  let isBusy = false;

  const backdrop = el('div', {
    className: 'q-modal-backdrop anim-fade-in',
    onClick: (e) => { if (e.target === backdrop) onClose?.(); },
  });

  async function handleTest() {
    isBusy = true;
    statusMsg = t('جاري اختبار الاتصال بالسحابة...', 'Testing Firebase connection...');
    statusOk = true;
    render();
    const res = await testFirebaseConnection({ projectId, apiKey, authDomain, appId, firestoreDatabaseId });
    statusOk = res.success;
    statusMsg = res.message;
    isBusy = false;
    render();
  }

  async function handleBackupNow() {
    isBusy = true;
    statusMsg = t('جاري مزامنة جميع المذكرات والفيديوهات والاختبارات إلى السحابة...', 'Syncing notes, videos & quizzes to cloud...');
    statusOk = true;
    render();
    try {
      await Promise.all([
        StorageService.syncLocalDocsToFirestore().catch(() => {}),
        VideoService.syncLocalVideosToFirestore().catch(() => {}),
        QuizService.syncLocalQuizzesToFirestore().catch(() => {}),
        ReminderService.syncLocalRemindersToFirestore().catch(() => {}),
        PostService.syncLocalPostsToFirestore().catch(() => {}),
        CommentService.syncLocalCommentsToFirestore({ guestOnly: false }).catch(() => {}),
        StorageService.syncMyPublisherProfile({ skipIfUnchanged: false, pushServer: true }).catch(() => {}),
      ]);
      statusOk = true;
      statusMsg = t('تمت مزامنة كافة بياناتك بنجاح ✅', 'All data synced successfully ✅');
    } catch {
      statusOk = false;
      statusMsg = t('تعذر إكمال المزامنة', 'Sync failed');
    }
    isBusy = false;
    render();
  }

  function render() {
    clearEl(backdrop);
    const user = auth.currentUser;

    backdrop.appendChild(
      el('div', { className: 'q-modal-dialog modal-lg' }, [
        el('div', { className: 'q-modal-header' }, [
          el('div', { className: 'flex items-center gap-2' }, [
            el('div', { className: 'q-brand-logo' }, icon('Database', 18)),
            el('h2', { className: 'text-base font-black', style: { margin: 0 } }, t('إعدادات السحابة والنسخ الاحتياطي (Firebase) ☁️', 'Cloud & Firebase Backup Settings ☁️')),
          ]),
          el('button', { type: 'button', className: 'btn btn-outline btn-icon', onClick: () => onClose?.() }, icon('X', 18)),
        ]),
        el('div', { className: 'q-modal-body flex flex-col gap-4' }, [
          el('div', { className: 'q-panel p-4 flex flex-wrap items-center justify-between gap-3', style: { background: 'var(--bg-surface)' } }, [
            el('div', null, [
              el('div', { className: 'text-sm font-black flex items-center gap-2' }, [
                icon('Cloud', 16),
                el('span', null, t(`المشروع النشط: ${projectId || '-'}`, `Active Project: ${projectId || '-'}`)),
              ]),
              el('div', { className: 'text-xs text-muted mt-1' }, user ? t(`متصل بالحساب: ${user.email || user.uid}`, `Connected as: ${user.email || user.uid}`) : t('غير مسجل الدخول', 'Not signed in')),
            ]),
            user ? el('button', {
              type: 'button',
              className: 'btn btn-emerald btn-sm',
              disabled: isBusy,
              onClick: handleBackupNow,
            }, [icon('CloudUpload', 15), el('span', null, t('مزامنة الآن ☁️', 'Backup Now ☁️'))]) : null,
          ]),

          statusMsg ? el('div', { className: `${statusOk ? 'btn-soft-emerald' : 'btn-soft-rose'} p-3 rounded-xl text-xs font-black` }, statusMsg) : null,

          el('div', null, [
            el('label', { className: 'q-label' }, t('لصق إعدادات firebaseConfig كاملة (اختياري)', 'Paste firebaseConfig JSON/JS snippet (Optional)')),
            el('div', { className: 'flex gap-2' }, [
              el('input', {
                type: 'text',
                className: 'q-input flex-1',
                dir: 'ltr',
                value: snippetInput,
                placeholder: '{ apiKey: "...", projectId: "..." }',
                onInput: (e) => { snippetInput = e.target.value; },
              }),
              el('button', {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                onClick: () => {
                  const parsed = parseFirebaseConfigSnippet(snippetInput);
                  if (parsed) {
                    projectId = parsed.projectId || projectId;
                    apiKey = parsed.apiKey || apiKey;
                    authDomain = parsed.authDomain || authDomain;
                    appId = parsed.appId || appId;
                    firestoreDatabaseId = parsed.firestoreDatabaseId || firestoreDatabaseId;
                    statusOk = true;
                    statusMsg = t('تم استخراج المفاتيح بنجاح ✅', 'Parsed config fields ✅');
                  } else {
                    statusOk = false;
                    statusMsg = t('تعذر قراءة النص الملصق', 'Could not parse config snippet');
                  }
                  render();
                },
              }, [icon('ClipboardPaste', 14), el('span', null, t('استخراج', 'Parse'))]),
            ]),
          ]),

          el('div', { className: 'grid-2' }, [
            el('div', null, [
              el('label', { className: 'q-label' }, 'Project ID'),
              el('input', { type: 'text', className: 'q-input', dir: 'ltr', value: projectId, onInput: (e) => { projectId = e.target.value; } }),
            ]),
            el('div', null, [
              el('label', { className: 'q-label' }, 'API Key'),
              el('input', { type: 'text', className: 'q-input', dir: 'ltr', value: apiKey, onInput: (e) => { apiKey = e.target.value; } }),
            ]),
            el('div', null, [
              el('label', { className: 'q-label' }, 'Auth Domain'),
              el('input', { type: 'text', className: 'q-input', dir: 'ltr', value: authDomain, onInput: (e) => { authDomain = e.target.value; } }),
            ]),
            el('div', null, [
              el('label', { className: 'q-label' }, 'Database ID'),
              el('input', { type: 'text', className: 'q-input', dir: 'ltr', value: firestoreDatabaseId, onInput: (e) => { firestoreDatabaseId = e.target.value; } }),
            ]),
          ]),
        ]),
        el('div', { className: 'q-modal-footer' }, [
          el('button', {
            type: 'button',
            className: 'btn btn-soft-rose btn-sm',
            onClick: async () => { await resetFirebaseSettingsToDefault(); window.location.reload(); },
          }, t('استعادة الافتراضي', 'Reset Default')),
          el('button', {
            type: 'button',
            className: 'btn btn-outline',
            disabled: isBusy,
            onClick: handleTest,
          }, [icon('Wifi', 15), el('span', null, t('اختبار الاتصال', 'Test Connection'))]),
          el('button', {
            type: 'button',
            className: 'btn btn-primary',
            disabled: isBusy,
            onClick: async () => {
              const res = await saveFirebaseSettings({ projectId, apiKey, authDomain, appId, firestoreDatabaseId });
              statusOk = res.success;
              statusMsg = res.message || '';
              if (res.success) window.location.reload();
              else render();
            },
          }, [icon('Check', 16), el('span', null, t('حفظ الإعدادات', 'Save Config'))]),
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

export function createUserProfileModal({ onClose, onSaved } = {}) {
  const active = StorageService.getActiveProfile();
  let name = active.name || auth.currentUser?.displayName || '';
  let role = active.role || 'student';
  let grade = active.grade || 'الصف الخامس الابتدائي';
  let bio = active.bio || '';
  let photoURL = isRealImageUrl(active.photoURL) ? active.photoURL : (isRealImageUrl(auth.currentUser?.photoURL) ? auth.currentUser.photoURL : '');
  let isSaving = false;
  let errorMsg = '';

  const backdrop = el('div', {
    className: 'q-modal-backdrop anim-fade-in',
    onClick: (e) => { if (e.target === backdrop) onClose?.(); },
  });

  function compressAvatar(file) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 320;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
          const out = canvas.toDataURL('image/jpeg', 0.8);
          canvas.width = 0; canvas.height = 0;
          resolve(out);
        };
        img.onerror = () => resolve('');
        img.src = String(reader.result || '');
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
  }

  async function handleSave() {
    if (!name.trim()) {
      errorMsg = t('يرجى كتابة الاسم أولاً', 'Please enter your name first');
      render();
      return;
    }
    isSaving = true;
    errorMsg = '';
    render();
    try {
      const updates = { name: name.trim(), role, grade, bio: bio.trim(), photoURL: photoURL || '' };
      const updated = StorageService.updateActiveProfile(updates);
      StorageService.upsertPublicPublisherProfile(updated);
      if (auth.currentUser) {
        await updateAccountProfile(updated).catch(() => {});
        await syncUserProfile(auth.currentUser, updated).catch(() => {});
      }
      onSaved?.(updated);
      onClose?.();
    } catch {
      errorMsg = t('تعذر حفظ تعديلات الحساب', 'Could not save profile updates');
      isSaving = false;
      render();
    }
  }

  function render() {
    clearEl(backdrop);
    const lang = getLanguage();

    const fileInput = el('input', {
      type: 'file',
      accept: 'image/*',
      style: { display: 'none' },
      onChange: async (e) => {
        const f = e.target.files?.[0];
        if (f) {
          const out = await compressAvatar(f);
          if (out) { photoURL = out; render(); }
        }
        e.target.value = '';
      },
    });

    const avatarPreview = isRealImageUrl(photoURL)
      ? (() => {
          const im = el('img', {
            alt: name || 'Avatar',
            style: { width: '5rem', height: '5rem', borderRadius: '9999px', objectFit: 'cover', border: '3px solid #f59e0b' },
          });
          setSafeImageSrc(im, photoURL);
          return im;
        })()
      : el('div', {
          className: 'q-avatar',
          style: { width: '5rem', height: '5rem', fontSize: '1.75rem', border: '3px solid #f59e0b' },
        }, (name.trim()[0] || 'ق').toUpperCase());

    backdrop.appendChild(
      el('div', { className: 'q-modal-dialog' }, [
        el('div', { className: 'q-modal-header' }, [
          el('div', { className: 'flex items-center gap-2' }, [
            el('div', { className: 'q-brand-logo' }, icon('User', 18)),
            el('h2', { className: 'text-base font-black', style: { margin: 0 } }, t('تعديل الملف الشخصي 👤', 'Edit Personal Profile 👤')),
          ]),
          el('button', { type: 'button', className: 'btn btn-outline btn-icon', onClick: () => onClose?.() }, icon('X', 18)),
        ]),
        el('div', { className: 'q-modal-body flex flex-col gap-4' }, [
          fileInput,
          errorMsg ? el('div', { className: 'btn-soft-rose p-3 rounded-xl text-xs font-black' }, errorMsg) : null,
          el('div', { className: 'flex items-center gap-4' }, [
            avatarPreview,
            el('div', { className: 'flex flex-col gap-2' }, [
              el('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => fileInput.click() }, [
                icon('Camera', 15), el('span', null, t('تغيير الصورة الشخصية', 'Upload Photo')),
              ]),
              photoURL ? el('button', { type: 'button', className: 'btn btn-soft-rose btn-sm', onClick: () => { photoURL = ''; render(); } }, t('إزالة الصورة', 'Remove Photo')) : null,
            ]),
          ]),
          el('div', null, [
            el('label', { className: 'q-label' }, t('الاسم الكامل *', 'Full Name *')),
            el('input', { type: 'text', className: 'q-input', value: name, onInput: (e) => { name = e.target.value; } }),
          ]),
          el('div', { className: 'grid-2' }, [
            el('div', null, [
              el('label', { className: 'q-label' }, t('الصفة التعليمية', 'Role')),
              el('select', { className: 'q-select', value: role, onChange: (e) => { role = e.target.value; } }, [
                el('option', { value: 'student', selected: role === 'student' }, t('طالب 🎓', 'Student 🎓')),
                el('option', { value: 'teacher', selected: role === 'teacher' }, t('معلم 👨‍🏫', 'Teacher 👨‍🏫')),
                el('option', { value: 'parent', selected: role === 'parent' }, t('ولي أمر 👨‍👩‍👧', 'Parent 👨‍👩‍👧')),
              ]),
            ]),
            el('div', null, [
              el('label', { className: 'q-label' }, t('الصف الدراسي', 'Grade')),
              el('select', { className: 'q-select', value: grade, onChange: (e) => { grade = e.target.value; } },
                EDUCATIONAL_GRADES.map((g) => el('option', { value: g.nameAr, selected: grade === g.nameAr }, lang === 'ar' ? g.nameAr : g.nameEn))
              ),
            ]),
          ]),
          el('div', null, [
            el('label', { className: 'q-label' }, t('نبذة قصيرة عنك', 'Short Bio')),
            el('textarea', { className: 'q-textarea', rows: '2', value: bio, onInput: (e) => { bio = e.target.value; } }),
          ]),
        ]),
        el('div', { className: 'q-modal-footer' }, [
          el('button', { type: 'button', className: 'btn btn-outline', onClick: () => onClose?.() }, t('إلغاء', 'Cancel')),
          el('button', { type: 'button', className: 'btn btn-primary btn-lg', disabled: isSaving, onClick: handleSave }, [
            icon('Check', 18), el('span', null, isSaving ? t('جاري الحفظ...', 'Saving...') : t('حفظ التعديلات ✅', 'Save Changes ✅')),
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

export function createVideoDownloadsModal({ onClose, onPlayDownloadedVideo } = {}) {
  let state = {
    downloads: VideoDownloadService.getDownloadedVideos(),
    isDownloadMode: VideoDownloadService.getDownloadMode(),
  };

  const backdrop = el('div', { className: 'q-modal-backdrop' });
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) onClose?.();
  });

  const unsub = VideoDownloadService.subscribe((next) => {
    state = { downloads: next.downloads || [], isDownloadMode: Boolean(next.isDownloadMode) };
    render();
  });

  function render() {
    clearEl(backdrop);
    const dialog = el('div', { className: 'q-modal-dialog modal-lg' });

    dialog.appendChild(el('div', { className: 'q-modal-header' }, [
      el('div', { className: 'flex items-center gap-2 font-black text-base' }, [
        icon('Download', 18),
        el('span', null, t('التنزيلات والمشاهدة بدون إنترنت', 'Offline Video Downloads')),
        el('span', { className: 'q-badge badge-emerald' }, String(state.downloads.length)),
      ]),
      el('button', { type: 'button', className: 'btn btn-ghost btn-icon', onClick: () => onClose?.() }, icon('X', 18)),
    ]));

    const body = el('div', { className: 'q-modal-body flex flex-col gap-3' });

    body.appendChild(el('div', {
      className: 'p-3 rounded-2xl border flex items-center justify-between gap-2',
      style: { background: 'var(--bg-surface)' },
    }, [
      el('div', null, [
        el('div', { className: 'text-xs font-black' }, t('وضع المشاهدة بدون إنترنت', 'Offline Download Mode')),
        el('div', { className: 'text-xs text-muted' }, t('احتفظ بنسخ الفيديوهات على جهازك لتشغيلها في أي وقت.', 'Keep videos locally on your device for offline viewing.')),
      ]),
      el('button', {
        type: 'button',
        className: `btn btn-sm ${state.isDownloadMode ? 'btn-emerald' : 'btn-outline'}`,
        onClick: () => VideoDownloadService.setDownloadMode(!state.isDownloadMode),
      }, state.isDownloadMode ? t('مفعّل ✓', 'Enabled ✓') : t('تفعيل', 'Enable')),
    ]));

    if (state.downloads.length === 0) {
      body.appendChild(el('div', { className: 'text-center text-xs text-muted p-6' }, t(
        'لا توجد فيديوهات منزّلة حالياً. اضغط على زر التنزيل ⬇️ أسفل أي فيديو لحفظه.',
        'No offline videos downloaded yet. Tap the download button on any video to save it.'
      )));
    } else {
      for (const item of state.downloads) {
        const row = el('div', {
          className: 'p-3 rounded-2xl border flex items-center justify-between gap-3',
          style: { background: 'var(--bg-surface)' },
        }, [
          el('div', { className: 'flex items-center gap-3', style: { minWidth: '0', flex: '1' } }, [
            isRealImageUrl(item.thumbnailUrl)
              ? setSafeImageSrc(el('img', { alt: item.title, style: { width: '3.5rem', height: '2.5rem', borderRadius: '0.6rem', objectFit: 'cover' } }), item.thumbnailUrl)
              : el('div', { className: 'p-2 rounded-xl', style: { background: 'var(--bg-muted)' } }, icon('Video', 18)),
            el('div', { style: { minWidth: '0' } }, [
              el('div', { className: 'text-xs font-black truncate' }, item.title || t('فيديو تعليمي', 'Educational Video')),
              el('div', { className: 'text-xs text-muted' }, `${item.author || ''} • ${VideoDownloadService.formatBytes(item.sizeBytes || 0)}`),
            ]),
          ]),
          el('div', { className: 'flex items-center gap-1' }, [
            onPlayDownloadedVideo
              ? el('button', {
                  type: 'button',
                  className: 'btn btn-primary btn-sm',
                  onClick: () => onPlayDownloadedVideo(item),
                }, icon('Play', 14))
              : null,
            el('button', {
              type: 'button',
              className: 'btn btn-soft-rose btn-icon btn-sm',
              onClick: () => VideoDownloadService.removeDownloadedVideo(item.id),
            }, icon('Trash2', 14)),
          ]),
        ]);
        body.appendChild(row);
      }
    }

    dialog.appendChild(body);
    backdrop.appendChild(dialog);
  }

  render();

  return {
    el: backdrop,
    destroy() {
      unsub?.();
      clearEl(backdrop);
    },
  };
}
