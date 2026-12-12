import { onAuthStateChanged } from 'firebase/auth';
import { el, clearEl, getLanguage, toggleLanguage, subscribeLanguage, t } from './core/dom.js';
import { icon } from './core/icons.js';
import { StorageService } from './services/storage.js';
import { ReminderService } from './services/reminderService.js';
import { CommentService } from './services/commentService.js';
import { PostService } from './services/postService.js';
import { VideoService } from './services/videoService.js';
import { QuizService } from './services/quizService.js';
import { NotificationService, PushService } from './services/notificationService.js';
import { AdminService } from './services/adminService.js';
import { prewarmVideoUrls } from './services/videoStorage.js';
import {
  auth,
  logOut,
  fetchDocumentsFromFirestore,
  fetchPublicDocumentsWithDeletions,
  fetchPublicSyncState,
  fetchVideosFromFirestore,
  fetchQuizzesFromFirestore,
  fetchCommentsFromFirestore,
  fetchPostsFromFirestore,
  fetchPublishersFromFirestore,
  fetchUserPreferencesFromFirestore,
  fetchUserSyncStateFromServer,
  pushUserSyncStateToServer,
  saveUserPreferencesToFirestore,
  subscribeToFirestoreDocuments,
  subscribeToFirestoreVideos,
  subscribeToFirestoreQuizzes,
  subscribeToFirestoreComments,
  subscribeToFirestorePosts,
  subscribeToFirestorePublishers,
  subscribeToUserPreferencesFirestore,
  subscribeToUserReminders,
  subscribeTabSync,
  isFirestoreWritePaused,
  syncUserProfile,
  generateEmailAvatarDataUrl,
  parseRemoteDocumentSnap,
} from './services/firebase.js';

import { createAuthModal, createBanScreen } from './ui/authModal.js';
import { createNavbar, createBottomTabBar } from './ui/navbar.js';
import { createHomeView } from './ui/homeView.js';
import { createLibraryView } from './ui/libraryView.js';
import { createDocumentViewer } from './ui/documentViewer.js';
import { createShortsFeedView } from './ui/shortsFeedView.js';
import { createLessonsCatalogView } from './ui/lessonsCatalogView.js';
import { createQuizzesCatalogView } from './ui/quizzesCatalogView.js';
import { createPublishModal, createPublishChoiceModal } from './ui/publishModal.js';
import { createPublishVideoModal } from './ui/publishVideoModal.js';
import { createPublishQuizModal } from './ui/publishQuizModal.js';
import { createPublishPostModal } from './ui/profilePostsSection.js';
import { createPeoplePagesSearchModal } from './ui/peoplePagesSearchModal.js';
import { createPublisherProfileModal, createMyProfileView } from './ui/publisherProfileModal.js';
import {
  createSiteSettingsModal,
  createUserProfileModal,
  createVideoDownloadsModal,
  createFirebaseConfigModal,
} from './ui/siteSettingsModal.js';
import { createAdminPanelModal } from './ui/adminPanelModal.js';
import { createRemindersModal, createStudyAlarmModal } from './ui/remindersModal.js';
import { createNotificationCenter, createNotificationPermissionModal } from './ui/notificationCenter.js';
import { GamificationService, MistakesService, StudyProgressService } from './services/gamificationService.js';
import {
  createGamificationModal,
  createStudyProgressModal,
  createMistakesBankModal,
} from './ui/gamificationModal.js';
import { createHomeworkGraderModal } from './ui/homeworkGraderModal.js';
import { createAiSmartQuizModal } from './ui/aiSmartQuizModal.js';

function bootstrapApp() {
  const rootEl = document.getElementById('root');
  if (!rootEl) return;

  // ── 1. Core Application State ─────────────────────────────────────────────
  let darkMode = (() => {
    try {
      const saved = localStorage.getItem('qalami_theme_mode');
      if (saved) return saved === 'dark';
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  })();

  function applyThemeClass() {
    if (darkMode) {
      document.documentElement.classList.add('dark');
      try { localStorage.setItem('qalami_theme_mode', 'dark'); } catch {}
    } else {
      document.documentElement.classList.remove('dark');
      try { localStorage.setItem('qalami_theme_mode', 'light'); } catch {}
    }
  }
  applyThemeClass();

  const state = {
    currentUser: null,
    activeProfile: StorageService.getActiveProfile(),
    documents: StorageService.getDocuments(),
    openDocuments: [],
    activeDocId: null,
    viewMode: 'library', // 'library' | 'viewer'
    activeBottomTab: 'home', // 'home' | 'documents' | 'quizzes' | 'lessons' | 'shorts' | 'profile'
    selectedSubjectFilter: 'all',
    selectedLibraryFilter: 'all', // 'all' | 'favorites' | 'subscriptions'
    shortsCount: VideoService.getShorts().length,
    lessonsCount: VideoService.getLessons().length,
    reminders: ReminderService.getReminders(),
    unreadNotificationsCount: NotificationService.getUnreadCount(),
    authInitialized: false,
    isBanCheckPending: true,
    isBannedUser: Boolean(AdminService.readBanCache()?.banned),
    toastMessage: null,

    // Modal & Overlay Flags
    isPublishChoiceOpen: false,
    isPublishModalOpen: false,
    isPublishVideoOpen: false,
    isPublishQuizOpen: false,
    isPublishPostOpen: false,
    isPeopleSearchOpen: false,
    peopleSearchInitialFilter: 'all',
    isAuthModalOpen: false,
    authPromptHint: undefined,
    isSiteSettingsOpen: false,
    isProfileModalOpen: false,
    isStudyProgressModalOpen: false,
    isVideoDownloadsOpen: false,
    isFirebaseModalOpen: false,
    isAdminPanelOpen: false,
    isRemindersModalOpen: false,
    preselectedDocForReminder: null,
    activeAlarmReminder: null,
    isNotificationCenterOpen: false,
    isNotificationPermissionModalOpen: false,
    viewingPublisherKey: null,
    selectedQuizIdToOpen: null,
    isGamificationModalOpen: false,
    gamificationInitialTab: 'overview',
    isMistakesBankOpen: false,
    isHomeworkGraderOpen: false,
    isAiSmartQuizOpen: false,
    aiSmartQuizSubject: 'arabic',
  };

  let pendingOpenMyProfile = false;
  let pendingOpenPublishPost = false;
  let pendingAuthWelcomeToast = null;
  let toastTimer = null;
  let userStateSyncInFlight = null;
  let initialCloudHydratePromise = null;

  function resetSessionUiState() {
    state.openDocuments = [];
    state.activeDocId = null;
    state.viewMode = 'library';
    state.activeBottomTab = 'home';
    state.viewingPublisherKey = null;
    state.isProfileModalOpen = false;
    state.isPublishChoiceOpen = false;
    state.isPublishModalOpen = false;
    state.isPublishVideoOpen = false;
    state.isPublishQuizOpen = false;
    state.isPublishPostOpen = false;
    state.isPeopleSearchOpen = false;
    state.isAuthModalOpen = false;
    state.authPromptHint = undefined;
    state.isSiteSettingsOpen = false;
    state.isStudyProgressModalOpen = false;
    state.isVideoDownloadsOpen = false;
    state.isFirebaseModalOpen = false;
    state.isAdminPanelOpen = false;
    state.isRemindersModalOpen = false;
    state.preselectedDocForReminder = null;
    state.activeAlarmReminder = null;
    state.isNotificationCenterOpen = false;
    state.isNotificationPermissionModalOpen = false;
    state.selectedQuizIdToOpen = null;
    state.isGamificationModalOpen = false;
    state.isMistakesBankOpen = false;
    state.isHomeworkGraderOpen = false;
    state.isAiSmartQuizOpen = false;
    state.aiSmartQuizSubject = 'arabic';
    pendingOpenMyProfile = false;
    pendingOpenPublishPost = false;
  }

  // Deep-link support (?doc=... or ?publisher=...)
  let pendingUrlDocId = null;
  try {
    const params = new URLSearchParams(window.location.search);
    const docParam = params.get('doc');
    const pubParam = params.get('publisher');
    if (docParam) pendingUrlDocId = docParam;
    if (pubParam) state.viewingPublisherKey = pubParam;
  } catch {}

  // Persistent DOM instances so views keep state cleanly without extra re-mounts
  let activeScreenMode = null; // 'boot' | 'ban' | 'auth' | 'workspace'
  let gateInst = null;
  let workspaceShell = null;
  let toastEl = null;
  let navbarInst = null;
  let mainLayoutEl = null;
  let activeViewInst = null;
  let activeViewType = null;
  let bottomBarInst = null;
  let modalLayerEl = null;
  let activeModalKey = null;
  let activeModalInst = null;
  let alarmInst = null;

  function showToast(msg) {
    state.toastMessage = msg;
    renderToast();
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (state.toastMessage === msg) {
        state.toastMessage = null;
        renderToast();
      }
    }, 2800);
  }

  function renderToast() {
    if (!toastEl) return;
    clearEl(toastEl);
    if (!state.toastMessage) {
      toastEl.classList.add('hidden');
      return;
    }
    toastEl.classList.remove('hidden');
    toastEl.appendChild(el('span', null, state.toastMessage));
  }

  function toggleDarkMode() {
    darkMode = !darkMode;
    applyThemeClass();
    if (activeViewType === 'viewer' && activeViewInst?.update) {
      activeViewInst.update({ darkMode });
    }
    if (state.isSiteSettingsOpen) {
      renderActiveModal(true);
    }
  }

  function handleOpenDocument(doc) {
    if (!doc) return;
    if (!state.openDocuments.some((d) => d.id === doc.id)) {
      state.openDocuments = [...state.openDocuments, doc];
    }
    state.activeDocId = doc.id;
    state.viewMode = 'viewer';
    state.viewingPublisherKey = null;
    if (!doc.pdfFileId) {
      StorageService.ensureDocumentPagesLoaded(doc.id, 1).catch(() => {});
    }
    renderWorkspace();
  }

  function handleCloseDocumentTab(docId) {
    const remaining = state.openDocuments.filter((d) => d.id !== docId);
    state.openDocuments = remaining;
    if (state.activeDocId === docId) {
      if (remaining.length > 0) {
        state.activeDocId = remaining[remaining.length - 1].id;
      } else {
        state.activeDocId = null;
        state.viewMode = 'library';
      }
    }
    renderWorkspace();
  }

  function handleToggleFavorite(docId) {
    StorageService.toggleFavorite(docId);
    state.documents = StorageService.getDocuments();
    updateActiveMainView();
  }

  function handleLoadSampleExam() {
    const sample = StorageService.createSampleArabicExam(auth.currentUser?.uid || 'guest_user');
    StorageService.saveDocument(sample);
    state.documents = StorageService.getDocuments();
    handleOpenDocument(sample);
    showToast(t('تم تحميل نموذج اختبارات كتاب الامتحان للصف الخامس بنجاح 📚', 'Grade 5 Arabic sample exam loaded successfully 📚'));
  }

  function handleDocumentCreated(newDoc) {
    state.documents = StorageService.getDocuments();
    handleOpenDocument(newDoc);
    showToast(t('تم نشر المذكرة بنجاح في مكتبة الصف الخامس ✨', 'Note published successfully in Grade 5 library ✨'));
  }

  function handleOpenMyProfile() {
    const authedUser = auth.currentUser || state.currentUser;
    if (!authedUser) {
      pendingOpenMyProfile = true;
      state.authPromptHint = t(
        'سجّل دخولك أولاً لتظهر صفحتك الشخصية ومنشوراتك ✨',
        'Sign in first to view your personal profile & posts ✨'
      );
      state.isAuthModalOpen = true;
      renderActiveModal();
      return;
    }
    state.isSiteSettingsOpen = false;
    state.isPeopleSearchOpen = false;
    state.viewingPublisherKey = null;
    state.viewMode = 'library';
    state.activeBottomTab = 'profile';
    renderWorkspace();
  }

  async function handleSignOut() {
    if (state.isBannedUser) return;
    try {
      await logOut();
      AdminService.clearBanCache();
      state.isBannedUser = false;
      StorageService.clearActiveUserSession();
      state.activeProfile = StorageService.getActiveProfile();
      resetSessionUiState();
      state.reminders = ReminderService.getReminders();
      state.unreadNotificationsCount = NotificationService.getUnreadCount();
      StudyProgressService.notifyRefresh();
      PostService.notifyRefresh();
      showToast(t('تم تسجيل الخروج بنجاح 👋', 'Signed out successfully 👋'));
      renderRoot();
    } catch (err) {
      console.error(err);
    }
  }

  function handleOpenDocById(docId) {
    const doc = state.documents.find((d) => d.id === docId) || StorageService.getDocuments().find((d) => d.id === docId);
    if (doc) handleOpenDocument(doc);
  }

  // ── 2. Screen & Workspace Rendering ───────────────────────────────────────
  function destroyGate() {
    if (gateInst?.destroy) gateInst.destroy();
    gateInst = null;
  }

  function destroyActiveView() {
    if (activeViewInst?.destroy) activeViewInst.destroy();
    activeViewInst = null;
    activeViewType = null;
  }

  function destroyActiveModal() {
    if (activeModalInst?.destroy) activeModalInst.destroy();
    activeModalInst = null;
    activeModalKey = null;
    if (modalLayerEl) clearEl(modalLayerEl);
  }

  function renderAlarmOverlay() {
    if (!modalLayerEl) return;
    if (alarmInst?.destroy) {
      alarmInst.destroy();
      alarmInst = null;
    } else if (alarmInst?.el?.parentNode) {
      alarmInst.el.remove();
    }
    if (!state.activeAlarmReminder) return;

    alarmInst = createStudyAlarmModal({
      reminder: state.activeAlarmReminder,
      onStartStudying: (rem) => {
        state.activeAlarmReminder = null;
        renderAlarmOverlay();
        if (rem?.docId) {
          handleOpenDocById(rem.docId);
        } else {
          state.viewMode = 'library';
          state.activeBottomTab = 'documents';
          renderWorkspace();
        }
      },
      onSnooze: (id, mins = 5) => {
        ReminderService.snoozeReminder(id, mins);
        state.activeAlarmReminder = null;
        state.reminders = ReminderService.getReminders();
        renderAlarmOverlay();
        updateActiveMainView();
        showToast(t(`تم تأجيل تنبيه المذاكرة ${mins} دقائق ⏱️`, `Study reminder snoozed for ${mins} minutes ⏱️`));
      },
      onMarkCompleted: (id) => {
        ReminderService.toggleCompleted(id);
        state.activeAlarmReminder = null;
        state.reminders = ReminderService.getReminders();
        renderAlarmOverlay();
        updateActiveMainView();
        showToast(t('أحسنت يا بطل! تم إنجاز مراجعة المادة بنجاح 🌟', 'Great job! Subject review completed 🌟'));
      },
      onDismiss: () => {
        state.activeAlarmReminder = null;
        renderAlarmOverlay();
      },
    });
    modalLayerEl.appendChild(alarmInst.el);
  }

  function resolveDesiredModalSpec() {
    if (state.isAdminPanelOpen) return { key: 'admin' };
    if (state.isAuthModalOpen) return { key: 'auth' };
    if (state.isVideoDownloadsOpen) return { key: 'videoDownloads' };
    if (state.isNotificationPermissionModalOpen) return { key: 'notifPerm' };
    if (state.isNotificationCenterOpen) return { key: 'notifCenter' };
    if (state.isRemindersModalOpen) return { key: 'reminders' };
    if (state.isStudyProgressModalOpen) return { key: 'studyProgress' };
    if (state.isFirebaseModalOpen) return { key: 'firebaseConfig' };
    if (state.isProfileModalOpen) return { key: 'userProfile' };
    if (state.isPublishModalOpen) return { key: 'publishDoc' };
    if (state.isPublishVideoOpen) return { key: 'publishVideo' };
    if (state.isPublishQuizOpen) return { key: 'publishQuiz' };
    if (state.isPublishPostOpen) return { key: 'publishPost' };
    if (state.isPublishChoiceOpen) return { key: 'publishChoice' };
    if (state.isPeopleSearchOpen) return { key: `peopleSearch:${state.peopleSearchInitialFilter || 'all'}` };
    if (state.viewingPublisherKey) return { key: `publisher:${state.viewingPublisherKey}` };
    if (state.isGamificationModalOpen) return { key: `gamification:${state.gamificationInitialTab || 'overview'}` };
    if (state.isMistakesBankOpen) return { key: 'mistakesBank' };
    if (state.isHomeworkGraderOpen) return { key: 'homeworkGrader' };
    if (state.isAiSmartQuizOpen) return { key: `aiSmartQuiz:${state.aiSmartQuizSubject || 'arabic'}` };
    if (state.isSiteSettingsOpen) return { key: 'siteSettings' };
    return null;
  }

  function renderActiveModal(forceRebuild = false) {
    if (!modalLayerEl) return;
    const spec = resolveDesiredModalSpec();
    if (!spec) {
      destroyActiveModal();
      renderAlarmOverlay();
      return;
    }
    if (!forceRebuild && activeModalKey === spec.key && activeModalInst) {
      renderAlarmOverlay();
      return;
    }

    destroyActiveModal();
    activeModalKey = spec.key;

    if (spec.key === 'publishChoice') {
      activeModalInst = createPublishChoiceModal({
        onClose: () => {
          state.isPublishChoiceOpen = false;
          renderActiveModal();
        },
        onSelectDocument: () => {
          state.isPublishChoiceOpen = false;
          state.isPublishModalOpen = true;
          renderActiveModal();
        },
        onSelectVideo: () => {
          state.isPublishChoiceOpen = false;
          state.isPublishVideoOpen = true;
          renderActiveModal();
        },
        onSelectQuiz: () => {
          state.isPublishChoiceOpen = false;
          state.isPublishQuizOpen = true;
          renderActiveModal();
        },
        onSelectPost: () => {
          state.isPublishChoiceOpen = false;
          if (!(auth.currentUser || state.currentUser)) {
            pendingOpenPublishPost = true;
            state.authPromptHint = t(
              'سجّل دخولك أولاً لتتمكن من نشر بوست مع صورة أو أغنية على صفحتك ✨',
              'Sign in first to publish a post with photos or music on your profile ✨'
            );
            state.isAuthModalOpen = true;
            renderActiveModal();
            return;
          }
          state.isPublishPostOpen = true;
          renderActiveModal();
        },
      });
    } else if (spec.key === 'publishDoc') {
      activeModalInst = createPublishModal({
        onClose: () => {
          state.isPublishModalOpen = false;
          renderActiveModal();
        },
        onPublished: (newDoc) => {
          state.isPublishModalOpen = false;
          renderActiveModal();
          handleDocumentCreated(newDoc);
        },
      });
    } else if (spec.key === 'publishVideo') {
      activeModalInst = createPublishVideoModal({
        initialType: state.activeBottomTab === 'lessons' ? 'lesson' : 'shorts',
        onClose: () => {
          state.isPublishVideoOpen = false;
          renderActiveModal();
        },
        onPublished: (newVideo) => {
          state.isPublishVideoOpen = false;
          renderActiveModal();
          state.viewMode = 'library';
          if (newVideo?.type === 'shorts') {
            state.activeBottomTab = 'shorts';
            showToast(t('تم نشر Shorts بنجاح! تم التحويل لقسم فيديوهات Shorts 🎬 ✨', 'Shorts published successfully! Switched to Shorts 🎬 ✨'));
          } else {
            state.activeBottomTab = 'lessons';
            showToast(t('تم نشر الدرس بنجاح! تم التحويل لقسم الدروس والشروحات 📺 ✨', 'Lesson published successfully! Switched to Lessons 📺 ✨'));
          }
          renderWorkspace();
        },
      });
    } else if (spec.key === 'publishQuiz') {
      activeModalInst = createPublishQuizModal({
        onClose: () => {
          state.isPublishQuizOpen = false;
          renderActiveModal();
        },
        onPublished: (newQuiz) => {
          state.isPublishQuizOpen = false;
          renderActiveModal();
          state.viewMode = 'library';
          state.activeBottomTab = 'quizzes';
          renderWorkspace();
          showToast(t(`تم نشر بنك الأسئلة التفاعلي بنجاح: ${newQuiz?.title || ''} 📝`, `Interactive quiz published: ${newQuiz?.title || ''} 📝`));
        },
      });
    } else if (spec.key === 'publishPost') {
      activeModalInst = createPublishPostModal({
        onClose: () => {
          state.isPublishPostOpen = false;
          renderActiveModal();
        },
        onPublished: () => {
          state.isPublishPostOpen = false;
          state.viewingPublisherKey = null;
          state.viewMode = 'library';
          state.activeBottomTab = 'profile';
          renderWorkspace();
          showToast(t('تم نشر البوست بنجاح على صفحتك الشخصية ✨🎵', 'Post published successfully to your profile ✨🎵'));
        },
      });
    } else if (spec.key.startsWith('peopleSearch')) {
      activeModalInst = createPeoplePagesSearchModal({
        initialRoleFilter: state.peopleSearchInitialFilter || 'all',
        onClose: () => {
          state.isPeopleSearchOpen = false;
          renderActiveModal();
        },
        onSelectProfile: (key) => {
          state.isPeopleSearchOpen = false;
          const authedUid = auth.currentUser?.uid;
          const resolvedKey = StorageService.resolvePublisherKey(key) || key;
          if (authedUid && resolvedKey === authedUid) {
            state.viewingPublisherKey = null;
            state.viewMode = 'library';
            state.activeBottomTab = 'profile';
            renderWorkspace();
            return;
          }
          state.viewingPublisherKey = resolvedKey;
          renderActiveModal();
          updateChrome();
        },
      });
    } else if (spec.key.startsWith('publisher:')) {
      activeModalInst = createPublisherProfileModal({
        authorOrUserId: state.viewingPublisherKey,
        onClose: () => {
          state.viewingPublisherKey = null;
          renderActiveModal();
          updateChrome();
        },
        onOpenDocument: (doc) => {
          state.viewingPublisherKey = null;
          renderActiveModal();
          updateChrome();
          handleOpenDocument(doc);
        },
        onOpenQuiz: (quiz) => {
          state.viewingPublisherKey = null;
          state.selectedQuizIdToOpen = quiz?.id || null;
          state.viewMode = 'library';
          state.activeBottomTab = 'quizzes';
          renderWorkspace();
        },
        onOpenPublishModal: () => {
          state.viewingPublisherKey = null;
          state.isPublishChoiceOpen = true;
          renderActiveModal();
          updateChrome();
        },
        onOpenPublishVideo: () => {
          state.viewingPublisherKey = null;
          state.isPublishVideoOpen = true;
          renderActiveModal();
          updateChrome();
        },
        onEditMyAccount: () => {
          state.viewingPublisherKey = null;
          state.isProfileModalOpen = true;
          renderActiveModal();
          updateChrome();
        },
        onOpenOtherProfile: (key) => {
          const authedUid = auth.currentUser?.uid;
          const resolvedKey = StorageService.resolvePublisherKey(key) || key;
          if (authedUid && resolvedKey === authedUid) {
            state.viewingPublisherKey = null;
            state.viewMode = 'library';
            state.activeBottomTab = 'profile';
            renderWorkspace();
            return;
          }
          state.viewingPublisherKey = resolvedKey;
          renderActiveModal(true);
          updateChrome();
        },
      });
    } else if (spec.key === 'userProfile') {
      activeModalInst = createUserProfileModal({
        onClose: () => {
          state.isProfileModalOpen = false;
          renderActiveModal();
        },
        onSaved: (updated) => {
          state.activeProfile = updated;
          state.isProfileModalOpen = false;
          if (auth.currentUser) {
            AdminService.registerPresence(auth.currentUser, updated).catch(() => {});
          }
          renderActiveModal();
          updateChrome();
          showToast(t(`تم حفظ وتحديث حسابك: ${updated?.name || ''} ✨`, `Profile saved and updated: ${updated?.name || ''} ✨`));
        },
      });
    } else if (spec.key === 'reminders') {
      activeModalInst = createRemindersModal({
        initialDoc: state.preselectedDocForReminder,
        initialSubjectId: state.preselectedDocForReminder?.subject || 'arabic',
        onClose: () => {
          state.isRemindersModalOpen = false;
          state.preselectedDocForReminder = null;
          state.reminders = ReminderService.getReminders();
          renderActiveModal();
          updateActiveMainView();
        },
      });
    } else if (spec.key === 'auth') {
      activeModalInst = createAuthModal({
        subtitleHint: state.authPromptHint,
        fullPageGate: false,
        onClose: () => {
          state.isAuthModalOpen = false;
          state.authPromptHint = undefined;
          if (!auth.currentUser) {
            pendingOpenMyProfile = false;
            pendingOpenPublishPost = false;
          }
          renderActiveModal();
        },
        onSuccess: () => {
          state.isAuthModalOpen = false;
          state.authPromptHint = undefined;
          showToast(t('تم تسجيل الدخول بنجاح! مرحباً بك 🌟', 'Signed in successfully! Welcome 🌟'));
          if (pendingOpenPublishPost) {
            pendingOpenPublishPost = false;
            state.isPublishPostOpen = true;
            renderActiveModal();
            return;
          }
          if (pendingOpenMyProfile) {
            pendingOpenMyProfile = false;
            state.viewingPublisherKey = null;
            state.viewMode = 'library';
            state.activeBottomTab = 'profile';
            renderWorkspace();
            return;
          }
          renderActiveModal();
          updateChrome();
        },
      });
    } else if (spec.key === 'notifCenter') {
      activeModalInst = createNotificationCenter({
        onClose: () => {
          state.isNotificationCenterOpen = false;
          state.unreadNotificationsCount = NotificationService.getUnreadCount();
          renderActiveModal();
          updateChrome();
        },
        onOpenPermissionModal: () => {
          state.isNotificationCenterOpen = false;
          state.isNotificationPermissionModalOpen = true;
          renderActiveModal();
        },
        onOpenReminders: () => {
          state.isNotificationCenterOpen = false;
          state.preselectedDocForReminder = null;
          state.isRemindersModalOpen = true;
          renderActiveModal();
        },
      });
    } else if (spec.key === 'notifPerm') {
      activeModalInst = createNotificationPermissionModal({
        onClose: () => {
          state.isNotificationPermissionModalOpen = false;
          renderActiveModal();
        },
        onGranted: () => {
          state.unreadNotificationsCount = NotificationService.getUnreadCount();
          updateChrome();
        },
      });
    } else if (spec.key === 'studyProgress') {
      activeModalInst = createStudyProgressModal({
        onClose: () => {
          state.isStudyProgressModalOpen = false;
          renderActiveModal();
        },
      });
    } else if (spec.key === 'firebaseConfig') {
      activeModalInst = createFirebaseConfigModal({
        onClose: () => {
          state.isFirebaseModalOpen = false;
          renderActiveModal();
        },
      });
    } else if (spec.key === 'videoDownloads') {
      activeModalInst = createVideoDownloadsModal({
        onClose: () => {
          state.isVideoDownloadsOpen = false;
          renderActiveModal();
        },
        onPlayDownloadedVideo: (video) => {
          state.isVideoDownloadsOpen = false;
          renderActiveModal();
          state.viewMode = 'library';
          state.activeBottomTab = video?.type === 'lesson' ? 'lessons' : 'shorts';
          renderWorkspace();
        },
      });
    } else if (spec.key === 'siteSettings') {
      activeModalInst = createSiteSettingsModal({
        onClose: () => {
          state.isSiteSettingsOpen = false;
          renderActiveModal();
        },
        darkMode,
        onToggleDarkMode: toggleDarkMode,
        onToggleLanguage: () => {
          toggleLanguage();
          showToast(getLanguage() === 'en' ? 'Language switched to English 🇬🇧' : 'تم تحويل اللغة إلى العربية 🇪🇬');
        },
        currentUser: state.currentUser,
        activeProfile: state.activeProfile,
        unreadNotificationsCount: state.unreadNotificationsCount,
        onOpenAuth: () => { state.isAuthModalOpen = true; renderActiveModal(); },
        onOpenEditProfile: () => { state.isProfileModalOpen = true; renderActiveModal(); },
        onOpenMyProfile: () => handleOpenMyProfile(),
        onSignOut: () => handleSignOut(),
        onOpenPublishModal: () => { state.isPublishChoiceOpen = true; renderActiveModal(); },
        onOpenFavorites: () => {
          state.viewingPublisherKey = null;
          state.selectedLibraryFilter = 'favorites';
          state.viewMode = 'library';
          state.activeBottomTab = 'documents';
          renderWorkspace();
        },
        onOpenSubscriptions: () => {
          state.peopleSearchInitialFilter = 'subscribed';
          state.isPeopleSearchOpen = true;
          renderActiveModal();
        },
        onNavigateToDocuments: () => {
          state.selectedLibraryFilter = 'all';
          state.viewMode = 'library';
          state.activeBottomTab = 'documents';
          renderWorkspace();
        },
        onOpenStudyProgress: () => { state.isStudyProgressModalOpen = true; renderActiveModal(); },
        onOpenNotificationPermission: () => { state.isNotificationPermissionModalOpen = true; renderActiveModal(); },
        onOpenNotificationCenter: () => { state.isNotificationCenterOpen = true; renderActiveModal(); },
        onOpenReminders: () => {
          state.preselectedDocForReminder = null;
          state.isRemindersModalOpen = true;
          renderActiveModal();
        },
        onOpenFirebaseConfig: () => { state.isFirebaseModalOpen = true; renderActiveModal(); },
        onOpenVideoDownloads: () => { state.isVideoDownloadsOpen = true; renderActiveModal(); },
        onOpenAdminPanel: () => { state.isAdminPanelOpen = true; renderActiveModal(); },
        onOpenLeaderboard: () => { state.gamificationInitialTab = 'leaderboard'; state.isGamificationModalOpen = true; renderActiveModal(); },
        onOpenMistakesBank: () => { state.isMistakesBankOpen = true; renderActiveModal(); },
        onOpenHomeworkGrader: () => { state.isHomeworkGraderOpen = true; renderActiveModal(); },
        onOpenAiSmartQuiz: () => { state.aiSmartQuizSubject = 'arabic'; state.isAiSmartQuizOpen = true; renderActiveModal(); },
      });
    } else if (spec.key.startsWith('gamification:')) {
      activeModalInst = createGamificationModal({
        initialTab: state.gamificationInitialTab || 'overview',
        onClose: () => {
          state.isGamificationModalOpen = false;
          renderActiveModal();
        },
      });
    } else if (spec.key === 'mistakesBank') {
      activeModalInst = createMistakesBankModal({
        onClose: () => {
          state.isMistakesBankOpen = false;
          renderActiveModal();
        },
      });
    } else if (spec.key === 'homeworkGrader') {
      activeModalInst = createHomeworkGraderModal({
        grade: state.activeProfile?.grade || 'الصف الخامس الابتدائي',
        onClose: () => {
          state.isHomeworkGraderOpen = false;
          renderActiveModal();
        },
      });
    } else if (spec.key.startsWith('aiSmartQuiz:')) {
      activeModalInst = createAiSmartQuizModal({
        initialSubject: state.aiSmartQuizSubject || 'arabic',
        onClose: () => {
          state.isAiSmartQuizOpen = false;
          renderActiveModal();
        },
        onQuizPublished: (newQuiz) => {
          state.isAiSmartQuizOpen = false;
          state.selectedQuizIdToOpen = newQuiz?.id || null;
          state.viewMode = 'library';
          state.activeBottomTab = 'quizzes';
          renderWorkspace(true);
          showToast(t(`تم نشر الاختبار الذكي بنجاح: ${newQuiz?.title || ''} 📝`, `Smart quiz published: ${newQuiz?.title || ''} 📝`));
        },
      });
    } else if (spec.key === 'admin') {
      activeModalInst = createAdminPanelModal({
        onClose: () => {
          state.isAdminPanelOpen = false;
          renderActiveModal();
        },
        onContentDeleted: () => {
          state.documents = StorageService.getDocuments();
          state.shortsCount = VideoService.getShorts().length;
          state.lessonsCount = VideoService.getLessons().length;
          PostService.notifyRefresh();
          updateActiveMainView();
          if (state.viewingPublisherKey) renderActiveModal(true);
          updateChrome();
          showToast(t('تم حذف العنصر من المنصة للجميع 🗑️', 'Item deleted across the platform 🗑️'));
        },
      });
    }

    if (activeModalInst?.el) {
      modalLayerEl.appendChild(activeModalInst.el);
    }
    renderAlarmOverlay();
  }

  function updateChrome() {
    const isImmersiveShorts = state.viewMode === 'library' && state.activeBottomTab === 'shorts';
    if (navbarInst) {
      if (state.viewMode === 'library' && !isImmersiveShorts) {
        navbarInst.el.classList.remove('hidden');
        navbarInst.update({
          currentUser: state.currentUser,
          activeProfile: state.activeProfile,
          unreadNotificationsCount: state.unreadNotificationsCount,
          subscribedCount: StorageService.getSubscriptions().length,
          favoritesCount: StorageService.getFavoriteDocIds().length,
        });
      } else {
        navbarInst.el.classList.add('hidden');
      }
    }

    if (bottomBarInst) {
      if (state.viewMode !== 'viewer') {
        bottomBarInst.el.classList.remove('hidden');
        bottomBarInst.update({
          activeTab: state.activeBottomTab,
          shortsCount: state.shortsCount,
          lessonsCount: state.lessonsCount,
          isMyProfileOpen: Boolean(
            (state.viewMode === 'library' && state.activeBottomTab === 'profile') ||
            (state.currentUser && state.viewingPublisherKey && state.viewingPublisherKey === state.currentUser.uid)
          ),
          userPhotoURL: state.currentUser ? (state.activeProfile?.photoURL || state.currentUser.photoURL || '') : '',
          userName: state.currentUser ? (state.activeProfile?.name || state.currentUser.displayName || '') : '',
        });
      } else {
        bottomBarInst.el.classList.add('hidden');
      }
    }

    if (mainLayoutEl) {
      if (state.viewMode !== 'viewer' && !isImmersiveShorts) {
        mainLayoutEl.classList.add('with-bottom-pad');
      } else {
        mainLayoutEl.classList.remove('with-bottom-pad');
      }
    }
  }

  function getActiveDocument() {
    return (
      state.openDocuments.find((d) => d.id === state.activeDocId) ||
      state.documents.find((d) => d.id === state.activeDocId) ||
      null
    );
  }

  function updateActiveMainView() {
    if (!activeViewInst?.update) return;
    if (activeViewType === 'home') {
      activeViewInst.update({ documents: state.documents, reminders: state.reminders });
    } else if (activeViewType === 'documents') {
      activeViewInst.update({ documents: state.documents, currentUser: state.currentUser });
    } else if (activeViewType === 'viewer') {
      const doc = getActiveDocument();
      if (doc) {
        activeViewInst.update({
          currentDoc: doc,
          openDocuments: state.openDocuments,
          activeDocId: state.activeDocId,
          darkMode,
        });
      }
    }
  }

  function renderMainView(forceRebuild = false) {
    if (!mainLayoutEl) return;

    if (state.viewMode === 'viewer' && state.activeDocId && !state.openDocuments.some((d) => d.id === state.activeDocId)) {
      if (state.openDocuments.length > 0) {
        state.activeDocId = state.openDocuments[state.openDocuments.length - 1].id;
      } else {
        state.activeDocId = null;
        state.viewMode = 'library';
      }
    }

    const activeDoc = state.viewMode === 'viewer' ? getActiveDocument() : null;
    const desiredType = activeDoc ? 'viewer' : state.activeBottomTab;

    if (!forceRebuild && activeViewType === desiredType && activeViewInst) {
      if (desiredType === 'documents' && state.selectedSubjectFilter !== 'all' && activeViewInst.setSubject) {
        activeViewInst.setSubject(state.selectedSubjectFilter);
        state.selectedSubjectFilter = 'all';
      }
      if (desiredType === 'documents' && state.selectedLibraryFilter !== 'all' && activeViewInst.setFilterMode) {
        activeViewInst.setFilterMode(state.selectedLibraryFilter);
        state.selectedLibraryFilter = 'all';
      }
      updateActiveMainView();
      return;
    }

    destroyActiveView();
    clearEl(mainLayoutEl);
    activeViewType = desiredType;

    if (desiredType === 'viewer' && activeDoc) {
      activeViewInst = createDocumentViewer({
        initialDocument: activeDoc,
        openDocuments: state.openDocuments,
        activeDocId: state.activeDocId,
        darkMode,
        onSelectDocument: (docId) => {
          state.activeDocId = docId;
          updateActiveMainView();
        },
        onCloseDocument: (docId) => handleCloseDocumentTab(docId),
        onBackToLibrary: () => {
          state.viewMode = 'library';
          renderWorkspace();
        },
        onOpenPublishModal: () => {
          state.isPublishChoiceOpen = true;
          renderActiveModal();
        },
        onToggleDarkMode: toggleDarkMode,
        onOpenReminderForDoc: (doc) => {
          state.preselectedDocForReminder = doc;
          state.isRemindersModalOpen = true;
          renderActiveModal();
        },
      });
    } else if (desiredType === 'home') {
      activeViewInst = createHomeView({
        documents: state.documents,
        reminders: state.reminders,
        onNavigateTab: (tab) => {
          state.activeBottomTab = tab;
          renderWorkspace();
        },
        onOpenPublishModal: () => {
          state.isPublishChoiceOpen = true;
          renderActiveModal();
        },
        onOpenDocument: (doc) => handleOpenDocument(doc),
        onSelectSubject: (subjId) => {
          state.selectedSubjectFilter = subjId;
          state.activeBottomTab = 'documents';
          renderWorkspace();
        },
        onOpenStudyProgress: () => {
          state.isStudyProgressModalOpen = true;
          renderActiveModal();
        },
        onOpenReminders: () => {
          state.preselectedDocForReminder = null;
          state.isRemindersModalOpen = true;
          renderActiveModal();
        },
        onOpenLeaderboard: (tab = 'leaderboard') => {
          state.gamificationInitialTab = tab;
          state.isGamificationModalOpen = true;
          renderActiveModal();
        },
        onOpenMistakesBank: () => {
          state.isMistakesBankOpen = true;
          renderActiveModal();
        },
        onOpenHomeworkGrader: () => {
          state.isHomeworkGraderOpen = true;
          renderActiveModal();
        },
        onOpenAiSmartQuiz: () => {
          state.aiSmartQuizSubject = 'arabic';
          state.isAiSmartQuizOpen = true;
          renderActiveModal();
        },
        onQuickToggleComplete: (id) => {
          const isDone = ReminderService.toggleCompleted(id);
          state.reminders = ReminderService.getReminders();
          updateActiveMainView();
          if (isDone) {
            showToast(t('تم إنجاز المراجعة بنجاح! أحسنت 🌟', 'Review completed! Great job 🌟'));
          }
        },
      });
    } else if (desiredType === 'documents') {
      activeViewInst = createLibraryView({
        documents: state.documents,
        initialSubject: state.selectedSubjectFilter,
        initialFilter: state.selectedLibraryFilter,
        currentUser: state.currentUser,
        onOpenDocument: (doc) => handleOpenDocument(doc),
        onOpenPublishModal: () => {
          state.isPublishChoiceOpen = true;
          renderActiveModal();
        },
        onToggleFavorite: (docId) => handleToggleFavorite(docId),
        onLoadSampleExam: () => handleLoadSampleExam(),
        onDocumentUpdated: () => {
          state.documents = StorageService.getDocuments();
          updateActiveMainView();
        },
        onOpenPublisherProfile: (key) => {
          state.viewingPublisherKey = key;
          renderActiveModal();
          updateChrome();
        },
      });
      state.selectedSubjectFilter = 'all';
      state.selectedLibraryFilter = 'all';
    } else if (desiredType === 'shorts') {
      activeViewInst = createShortsFeedView({
        onOpenPublishVideo: () => {
          state.isPublishVideoOpen = true;
          renderActiveModal();
        },
        onOpenPublisherProfile: (key) => {
          state.viewingPublisherKey = key;
          renderActiveModal();
          updateChrome();
        },
      });
    } else if (desiredType === 'lessons') {
      activeViewInst = createLessonsCatalogView({
        onOpenPublishVideo: () => {
          state.isPublishVideoOpen = true;
          renderActiveModal();
        },
        onOpenPublisherProfile: (key) => {
          state.viewingPublisherKey = key;
          renderActiveModal();
          updateChrome();
        },
      });
    } else if (desiredType === 'quizzes') {
      const initialQuizId = state.selectedQuizIdToOpen || null;
      state.selectedQuizIdToOpen = null;
      activeViewInst = createQuizzesCatalogView({
        initialQuizId,
        onOpenPublishQuiz: () => {
          state.isPublishQuizOpen = true;
          renderActiveModal();
        },
        onOpenAiSmartQuiz: () => {
          state.aiSmartQuizSubject = 'arabic';
          state.isAiSmartQuizOpen = true;
          renderActiveModal();
        },
        onOpenPublisherProfile: (key) => {
          state.viewingPublisherKey = key;
          renderActiveModal();
          updateChrome();
        },
      });
    } else if (desiredType === 'profile') {
      activeViewInst = createMyProfileView({
        onOpenDocument: (doc) => handleOpenDocument(doc),
        onOpenQuiz: (quiz) => {
          state.selectedQuizIdToOpen = quiz?.id || null;
          state.viewMode = 'library';
          state.activeBottomTab = 'quizzes';
          renderWorkspace();
        },
        onOpenPublishModal: () => {
          state.isPublishChoiceOpen = true;
          renderActiveModal();
        },
        onEditMyAccount: () => {
          state.isProfileModalOpen = true;
          renderActiveModal();
        },
        onOpenOtherProfile: (key) => {
          const authedUid = auth.currentUser?.uid;
          const resolvedKey = StorageService.resolvePublisherKey(key) || key;
          if (authedUid && resolvedKey === authedUid) {
            state.viewingPublisherKey = null;
            state.viewMode = 'library';
            state.activeBottomTab = 'profile';
            renderWorkspace();
            return;
          }
          state.viewingPublisherKey = resolvedKey;
          renderActiveModal();
          updateChrome();
        },
      });
    }

    if (activeViewInst?.el) {
      mainLayoutEl.appendChild(activeViewInst.el);
    }
  }

  function renderWorkspace(forceRebuild = false) {
    updateChrome();
    renderMainView(forceRebuild);
    renderActiveModal(forceRebuild);
    renderToast();
  }

  function buildWorkspaceShell() {
    clearEl(rootEl);
    toastEl = el('div', { className: 'toast-banner no-print hidden' });

    navbarInst = createNavbar({
      onOpenPublishModal: () => { state.isPublishChoiceOpen = true; renderActiveModal(); },
      onOpenPeopleSearch: () => {
        state.peopleSearchInitialFilter = 'all';
        state.isPeopleSearchOpen = true;
        renderActiveModal();
      },
      onOpenSubscriptions: () => {
        state.peopleSearchInitialFilter = 'subscribed';
        state.isPeopleSearchOpen = true;
        renderActiveModal();
      },
      onOpenFavorites: () => {
        state.viewingPublisherKey = null;
        state.selectedLibraryFilter = 'favorites';
        state.viewMode = 'library';
        state.activeBottomTab = 'documents';
        renderWorkspace();
      },
      onOpenMyProfile: () => handleOpenMyProfile(),
      onOpenAuth: () => { state.isAuthModalOpen = true; renderActiveModal(); },
      onSignOut: () => handleSignOut(),
      onNavigateHome: () => {
        state.viewMode = 'library';
        state.activeBottomTab = 'home';
        renderWorkspace();
      },
      onOpenSiteSettings: () => { state.isSiteSettingsOpen = true; renderActiveModal(); },
      onOpenAdminPanel: () => { state.isAdminPanelOpen = true; renderActiveModal(); },
      onOpenLeaderboard: () => { state.gamificationInitialTab = 'leaderboard'; state.isGamificationModalOpen = true; renderActiveModal(); },
      onOpenMistakesBank: () => { state.isMistakesBankOpen = true; renderActiveModal(); },
      onOpenHomeworkGrader: () => { state.isHomeworkGraderOpen = true; renderActiveModal(); },
      onOpenAiSmartQuiz: () => { state.aiSmartQuizSubject = 'arabic'; state.isAiSmartQuizOpen = true; renderActiveModal(); },
    });

    mainLayoutEl = el('main', { id: 'main-layout', className: 'with-bottom-pad' });

    bottomBarInst = createBottomTabBar({
      onTabChange: (tab) => {
        state.viewMode = 'library';
        state.activeBottomTab = tab;
        state.viewingPublisherKey = null;
        renderWorkspace();
      },
      onOpenMyProfile: () => handleOpenMyProfile(),
    });

    modalLayerEl = el('div', { className: 'print-viewer-root' });

    workspaceShell = el('div', { className: 'app-shell' }, [
      toastEl,
      navbarInst.el,
      mainLayoutEl,
      bottomBarInst.el,
      modalLayerEl,
    ]);
    rootEl.appendChild(workspaceShell);
  }

  function renderRoot(forceRebuild = false) {
    const isValidAuthedUser = Boolean(state.currentUser && !state.currentUser.isAnonymous);
    const desiredMode = (!state.authInitialized || state.isBanCheckPending)
      ? 'boot'
      : state.isBannedUser
        ? 'ban'
        : !isValidAuthedUser
          ? 'auth'
          : 'workspace';

    if (!forceRebuild && activeScreenMode === desiredMode && desiredMode !== 'ban') {
      if (desiredMode === 'workspace') {
        renderWorkspace(false);
      }
      return;
    }

    // Tear down previous screen cleanly
    destroyGate();
    if (desiredMode !== 'workspace') {
      destroyActiveModal();
      destroyActiveView();
      if (alarmInst?.destroy) alarmInst.destroy();
      alarmInst = null;
      workspaceShell = null;
      navbarInst = null;
      mainLayoutEl = null;
      bottomBarInst = null;
      modalLayerEl = null;
      toastEl = null;
    }

    activeScreenMode = desiredMode;

    if (desiredMode === 'boot') {
      clearEl(rootEl);
      rootEl.appendChild(
        el('div', { className: 'boot-screen', dir: getLanguage() === 'en' ? 'ltr' : 'rtl' }, [
          el('div', { className: 'q-brand-logo', style: { width: '4rem', height: '4rem', borderRadius: '1.25rem' } }, icon('GraduationCap', 34)),
          el('div', { className: 'spinner' }),
          el('p', { className: 'text-sm font-black text-muted' }, t('جاري التحقق من الحساب والمزامنة...', 'Verifying account & syncing...')),
        ])
      );
      return;
    }

    if (desiredMode === 'ban') {
      clearEl(rootEl);
      const cachedBan = AdminService.readBanCache();
      const bannedEmailDisplay = state.currentUser?.email || cachedBan?.email || '';
      gateInst = createBanScreen({
        email: bannedEmailDisplay,
      });
      rootEl.appendChild(gateInst.el);
      return;
    }

    if (desiredMode === 'auth') {
      clearEl(rootEl);
      gateInst = createAuthModal({
        fullPageGate: true,
        onClose: () => {},
        onSuccess: () => {
          pendingAuthWelcomeToast = t('تم تسجيل الدخول بنجاح! مرحباً بك 🌟', 'Signed in successfully! Welcome 🌟');
          if (activeScreenMode === 'workspace') {
            const msg = pendingAuthWelcomeToast;
            pendingAuthWelcomeToast = null;
            showToast(msg);
          }
        },
      });
      rootEl.appendChild(gateInst.el);
      return;
    }

    if (!workspaceShell) {
      buildWorkspaceShell();
    }
    renderWorkspace(forceRebuild);
    if (pendingAuthWelcomeToast) {
      const msg = pendingAuthWelcomeToast;
      pendingAuthWelcomeToast = null;
      showToast(msg);
    }
  }

  // Re-render cleanly whenever global UI language toggles between AR / EN
  subscribeLanguage(() => {
    if (activeScreenMode === 'workspace') {
      renderWorkspace(true);
    } else {
      renderRoot(true);
    }
  });

  // ── 3. Subscriptions (Storage, Videos, Quizzes, Notifications, Reminders) ─
  StorageService.subscribe((updatedDocs) => {
    state.activeProfile = StorageService.getActiveProfile();
    state.documents = updatedDocs;
    state.openDocuments = state.openDocuments
      .map((openDoc) => updatedDocs.find((d) => d.id === openDoc.id))
      .filter(Boolean);

    if (pendingUrlDocId) {
      const target = updatedDocs.find((d) => d.id === pendingUrlDocId);
      if (target) {
        pendingUrlDocId = null;
        handleOpenDocument(target);
        return;
      }
    }

    if (activeScreenMode === 'workspace') {
      updateChrome();
      updateActiveMainView();
    }
  });

  VideoService.subscribe(() => {
    state.shortsCount = VideoService.getShorts().length;
    state.lessonsCount = VideoService.getLessons().length;
    if (activeScreenMode === 'workspace') updateChrome();
  });

  QuizService.subscribe(() => {
    if (activeScreenMode === 'workspace') updateChrome();
  });

  window.addEventListener('qalami_notifications_updated', () => {
    state.unreadNotificationsCount = NotificationService.getUnreadCount();
    if (activeScreenMode === 'workspace') updateChrome();
  });

  window.addEventListener('qalami_reminders_updated', () => {
    state.reminders = ReminderService.getReminders();
    if (activeScreenMode === 'workspace') updateActiveMainView();
  });

  window.addEventListener('qalami:subscription-changed', (ev) => {
    const subscribed = Boolean(ev?.detail?.subscribed);
    if (activeScreenMode === 'workspace') {
      updateChrome();
      showToast(subscribed ? t('تمت المتابعة بنجاح ❤️', 'Followed successfully ❤️') : t('تم إلغاء المتابعة', 'Unfollowed'));
    }
  });

  // Register Service Worker & background Web Push message actions
  PushService.registerServiceWorker().catch(() => {});
  PushService.onPushActionMessage(({ action, payload }) => {
    if (payload?.docId) {
      handleOpenDocById(payload.docId);
    } else if (action === 'open_reminders') {
      state.isRemindersModalOpen = true;
      renderActiveModal();
    }
  });

  // Check due study alarms immediately & every 10 seconds
  function checkStudyAlarms() {
    if (activeScreenMode !== 'workspace') return;
    const due = ReminderService.checkDueReminders();
    if (due.length > 0) {
      const topDue = due[0];
      ReminderService.triggerNotification(topDue);
      state.activeAlarmReminder = topDue;
      state.reminders = ReminderService.getReminders();
      renderAlarmOverlay();
      updateActiveMainView();
    }
  }
  setInterval(checkStudyAlarms, 10000);

  // ── 4. Bidirectional Cross-Device Sync & SSE ──────────────────────────────
  async function syncUserStateFromServer(uid, { pushLocalIfServerEmpty = false } = {}) {
    if (!uid || auth.currentUser?.uid !== uid) return;
    if (userStateSyncInFlight) return userStateSyncInFlight;

    userStateSyncInFlight = (async () => {
      try {
        const [res, fbPrefs] = await Promise.all([
          fetchUserSyncStateFromServer(),
          fetchUserPreferencesFromFirestore(uid).catch(() => null),
        ]);
        if (auth.currentUser?.uid !== uid) return;
        if (res.banned) {
          AdminService.saveBanCache({
            uid,
            email: auth.currentUser?.email?.toLowerCase() || undefined,
            banned: true,
          });
          state.isBannedUser = true;
          renderRoot();
          return;
        }
        if (res.subscriberCounts && Object.keys(res.subscriberCounts).length > 0) {
          StorageService.setSubscriberCountsFromServer(res.subscriberCounts);
        }
        const st = res.userState || {};
        const serverPrefsUpdatedAt = st.prefsUpdatedAt || st.updatedAt;
        const serverHasState = Boolean(serverPrefsUpdatedAt);
        const fbHasPrefs = Boolean(fbPrefs && fbPrefs.updatedAt);
        const serverTs = new Date(serverPrefsUpdatedAt || 0).getTime();
        const fbTs = new Date(fbPrefs?.updatedAt || 0).getTime();

        if (pushLocalIfServerEmpty && !serverHasState && !fbHasPrefs) {
          const mergedVideoLikes = Array.from(new Set([...(st.likedVideoIds || []), ...(fbPrefs?.likedVideoIds || []), ...VideoService.getLikedVideoIds()]));
          const mergedDocLikes = Array.from(new Set([...(st.likedDocIds || []), ...(fbPrefs?.likedDocIds || []), ...StorageService.getLikedDocIds()]));
          const mergedPostLikes = Array.from(new Set([...(st.likedPostIds || []), ...(fbPrefs?.likedPostIds || []), ...PostService.getLikedPostIds()]));
          const mergedCommentLikes = Array.from(new Set([...(st.likedCommentIds || []), ...(fbPrefs?.likedCommentIds || []), ...CommentService.getLikedCommentIds()]));
          const mergedFavDocs = Array.from(new Set([...(st.favoriteDocIds || []), ...(fbPrefs?.favoriteDocIds || []), ...StorageService.getFavoriteDocIds()]));
          const mergedSubs = Array.from(new Set([...(st.subscribedPublisherKeys || []), ...(fbPrefs?.subscribedPublisherKeys || []), ...StorageService.getSubscriptions()]));

          VideoService.setLikedVideoIdsForUser(mergedVideoLikes);
          StorageService.setLikedDocIdsForUser(mergedDocLikes);
          PostService.setLikedPostIdsForUser(mergedPostLikes);
          CommentService.setLikedCommentIdsForUser(mergedCommentLikes);
          StorageService.setFavoriteDocIdsForUser(mergedFavDocs);
          StorageService.setSubscriptionsForUser(mergedSubs, res.subscriberCounts);

          if (
            mergedVideoLikes.length > 0 ||
            mergedDocLikes.length > 0 ||
            mergedPostLikes.length > 0 ||
            mergedCommentLikes.length > 0 ||
            mergedFavDocs.length > 0 ||
            mergedSubs.length > 0
          ) {
            pushUserSyncStateToServer({
              likedVideoIds: mergedVideoLikes,
              likedDocIds: mergedDocLikes,
              likedPostIds: mergedPostLikes,
              likedCommentIds: mergedCommentLikes,
              favoriteDocIds: mergedFavDocs,
              subscribedPublisherKeys: mergedSubs,
            }).catch(() => {});
            saveUserPreferencesToFirestore({
              likedVideoIds: mergedVideoLikes,
              likedDocIds: mergedDocLikes,
              likedPostIds: mergedPostLikes,
              likedCommentIds: mergedCommentLikes,
              favoriteDocIds: mergedFavDocs,
              subscribedPublisherKeys: mergedSubs,
            }).catch(() => {});
          }
        } else if (serverHasState || fbHasPrefs) {
          const preferFb = fbHasPrefs && (!serverHasState || fbTs > serverTs);
          const pickList = (field) => {
            const primary = preferFb ? fbPrefs?.[field] : st[field];
            const secondary = preferFb ? st[field] : fbPrefs?.[field];
            if (Array.isArray(primary)) return primary;
            if (Array.isArray(secondary)) return secondary;
            return [];
          };
          const resolvedVideoLikes = pickList('likedVideoIds');
          const resolvedDocLikes = pickList('likedDocIds');
          const resolvedPostLikes = pickList('likedPostIds');
          const resolvedCommentLikes = pickList('likedCommentIds');
          const resolvedFavDocs = pickList('favoriteDocIds');
          const recentSubToggle = Date.now() - StorageService.getLastSubscriptionToggleAt() < 15000;
          const resolvedSubs = recentSubToggle ? StorageService.getSubscriptions() : pickList('subscribedPublisherKeys');

          VideoService.setLikedVideoIdsForUser(resolvedVideoLikes);
          StorageService.setLikedDocIdsForUser(resolvedDocLikes);
          PostService.setLikedPostIdsForUser(resolvedPostLikes);
          CommentService.setLikedCommentIdsForUser(resolvedCommentLikes);
          StorageService.setFavoriteDocIdsForUser(resolvedFavDocs);
          StorageService.setSubscriptionsForUser(resolvedSubs, res.subscriberCounts, { fromBackgroundSync: true });

          if (fbHasPrefs && fbTs - serverTs > 1500 && !recentSubToggle) {
            pushUserSyncStateToServer({
              likedVideoIds: resolvedVideoLikes,
              likedDocIds: resolvedDocLikes,
              likedPostIds: resolvedPostLikes,
              likedCommentIds: resolvedCommentLikes,
              favoriteDocIds: resolvedFavDocs,
              subscribedPublisherKeys: resolvedSubs,
            }).catch(() => {});
          } else if (serverHasState && serverTs - fbTs > 1500 && !recentSubToggle) {
            saveUserPreferencesToFirestore({
              likedVideoIds: resolvedVideoLikes,
              likedDocIds: resolvedDocLikes,
              likedPostIds: resolvedPostLikes,
              likedCommentIds: resolvedCommentLikes,
              favoriteDocIds: resolvedFavDocs,
              subscribedPublisherKeys: resolvedSubs,
            }).catch(() => {});
          }
        }

        if (Array.isArray(st.reminders) || (Array.isArray(st.deletedReminderIds) && st.deletedReminderIds.length > 0)) {
          ReminderService.applyServerRemindersState(st.reminders || [], st.deletedReminderIds || []);
        }
        if (st.studyProgress) {
          StudyProgressService.applyServerStudyProgress(uid, st.studyProgress);
        }
        if (st.gamification) {
          GamificationService.applyServerState(uid, st.gamification);
        }
        if (Array.isArray(st.mistakesBank)) {
          MistakesService.applyServerMistakes(uid, st.mistakesBank);
        }
      } catch {
        // ignore network hiccups
      } finally {
        userStateSyncInFlight = null;
      }
    })();

    return userStateSyncInFlight;
  }

  function pushLocalUnsyncedToServer() {
    try {
      StorageService.syncLocalDocsToPublicServer();
      VideoService.syncLocalVideosToPublicServer();
      QuizService.syncLocalQuizzesToPublicServer();
      CommentService.syncLocalCommentsToPublicServer();
      PostService.syncLocalPostsToPublicServer();
    } catch {}
  }

  let isSyncingBidirectional = false;
  async function pullPublicServer() {
    try {
      const [pubDocsRes, pubSync] = await Promise.all([
        fetchPublicDocumentsWithDeletions(),
        fetchPublicSyncState(),
      ]);

      StorageService.reconcileDeletedDocuments(pubDocsRes.deletedDocIds);
      VideoService.reconcileDeletedVideos(pubSync.deletedVideoIds);
      QuizService.reconcileDeletedQuizzes(pubSync.deletedQuizIds);
      CommentService.reconcileDeletedComments(pubSync.deletedCommentIds);
      ReminderService.reconcileDeletedReminders(pubSync.deletedReminderIds);
      PostService.reconcileDeletedPosts(pubSync.deletedPostIds);

      if (pubDocsRes.documents.length > 0) StorageService.mergeCloudDocuments(pubDocsRes.documents);
      if (pubSync.videos.length > 0) VideoService.mergeCloudVideos(pubSync.videos);
      if (pubSync.quizzes.length > 0) QuizService.mergeCloudQuizzes(pubSync.quizzes);
      if (pubSync.comments.length > 0) CommentService.mergePublicComments(pubSync.comments);
      if (pubSync.posts.length > 0) PostService.mergeCloudPosts(pubSync.posts);
      if (Array.isArray(pubSync.publisherProfiles) && pubSync.publisherProfiles.length > 0) {
        StorageService.mergePublisherProfiles(pubSync.publisherProfiles);
      }
      if (pubSync.subscriberCounts && Object.keys(pubSync.subscriberCounts).length > 0) {
        StorageService.setSubscriberCountsFromServer(pubSync.subscriberCounts);
      }

      if (auth.currentUser?.uid) {
        const activeUid = auth.currentUser.uid;
        AdminService.checkBanStatus(auth.currentUser)
          .then((banRes) => {
            if (auth.currentUser?.uid === activeUid && Boolean(banRes.banned) !== state.isBannedUser) {
              state.isBannedUser = Boolean(banRes.banned);
              renderRoot();
            }
          })
          .catch(() => {});
        syncUserStateFromServer(activeUid).catch(() => {});
      } else {
        AdminService.checkBanStatus(null)
          .then((banRes) => {
            if (!auth.currentUser && Boolean(banRes.banned) !== state.isBannedUser) {
              state.isBannedUser = Boolean(banRes.banned);
              renderRoot();
            }
          })
          .catch(() => {});
      }
    } catch {}
  }

  async function syncAllBidirectional() {
    if (!auth.currentUser || auth.currentUser.isAnonymous || state.isBannedUser) return;
    if (isSyncingBidirectional) return;
    isSyncingBidirectional = true;
    try {
      await pullPublicServer();
      pushLocalUnsyncedToServer();
      if (auth.currentUser && !auth.currentUser.isAnonymous && !isFirestoreWritePaused()) {
        await Promise.all([
          StorageService.syncLocalDocsToFirestore({ guestOnly: false }).catch(() => {}),
          VideoService.syncLocalVideosToFirestore({ guestOnly: false }).catch(() => {}),
          QuizService.syncLocalQuizzesToFirestore({ guestOnly: false }).catch(() => {}),
          CommentService.syncLocalCommentsToFirestore({ guestOnly: false }).catch(() => {}),
          PostService.syncLocalPostsToFirestore().catch(() => {}),
          StorageService.syncMyPublisherProfile({ skipIfUnchanged: true }).catch(() => {}),
        ]);
      }
      prewarmVideoUrls(VideoService.getAllVideos());
      if (auth.currentUser?.uid) {
        window.dispatchEvent(new CustomEvent('qalami:notes-sync'));
      }
    } finally {
      isSyncingBidirectional = false;
    }
  }

  function ensureInitialCloudHydrate() {
    if (initialCloudHydratePromise) return initialCloudHydratePromise;
    initialCloudHydratePromise = (async () => {
      await StorageService.init();
      const [pubDocsRes, pubSync, cloudDocs, cloudVideos, cloudQuizzes, cloudComments, cloudPosts, cloudPublishers] = await Promise.all([
        fetchPublicDocumentsWithDeletions(),
        fetchPublicSyncState(),
        fetchDocumentsFromFirestore(),
        fetchVideosFromFirestore(),
        fetchQuizzesFromFirestore(),
        fetchCommentsFromFirestore(),
        fetchPostsFromFirestore(),
        fetchPublishersFromFirestore(),
      ]);

      StorageService.reconcileDeletedDocuments(pubDocsRes.deletedDocIds);
      VideoService.reconcileDeletedVideos(pubSync.deletedVideoIds);
      QuizService.reconcileDeletedQuizzes(pubSync.deletedQuizIds);
      CommentService.reconcileDeletedComments(pubSync.deletedCommentIds);
      ReminderService.reconcileDeletedReminders(pubSync.deletedReminderIds);
      PostService.reconcileDeletedPosts(pubSync.deletedPostIds);

      StorageService.mergeCloudDocuments([...pubDocsRes.documents, ...cloudDocs]);
      VideoService.mergeCloudVideos([...pubSync.videos, ...cloudVideos]);
      QuizService.mergeCloudQuizzes([...pubSync.quizzes, ...cloudQuizzes]);
      CommentService.mergePublicComments([...pubSync.comments, ...cloudComments]);
      PostService.mergeCloudPosts([...pubSync.posts, ...cloudPosts]);

      if (Array.isArray(cloudPublishers) && cloudPublishers.length > 0) {
        StorageService.mergePublisherProfiles(cloudPublishers);
      }
      if (Array.isArray(pubSync.publisherProfiles) && pubSync.publisherProfiles.length > 0) {
        StorageService.mergePublisherProfiles(pubSync.publisherProfiles);
      }
      if (pubSync.subscriberCounts && Object.keys(pubSync.subscriberCounts).length > 0) {
        StorageService.setSubscriberCountsFromServer(pubSync.subscriberCounts);
      }

      pushLocalUnsyncedToServer();
      prewarmVideoUrls(VideoService.getAllVideos());
    })().catch(() => {});
    return initialCloudHydratePromise;
  }

  // Real-time Server-Sent Events (SSE) with exponential backoff
  let eventSource = null;
  let hasConnectedSseOnce = false;
  let sseRetryMs = 1500;
  let sseReconnectTimer = null;

  function disconnectSse() {
    if (sseReconnectTimer) {
      clearTimeout(sseReconnectTimer);
      sseReconnectTimer = null;
    }
    if (eventSource) {
      try { eventSource.close(); } catch {}
      eventSource = null;
    }
  }

  function connectSse() {
    if (typeof EventSource === 'undefined') return;
    if (!auth.currentUser || auth.currentUser.isAnonymous || state.isBannedUser) return;
    disconnectSse();
    try {
      const es = new EventSource('/api/public-documents/stream');
      eventSource = es;

      es.onopen = () => {
        sseRetryMs = 1500;
        if (hasConnectedSseOnce) {
          syncAllBidirectional().catch(() => {});
        } else {
          hasConnectedSseOnce = true;
        }
      };

      es.onmessage = (ev) => {
        if (!ev.data) return;
        try {
          const payload = JSON.parse(ev.data);
          if (payload?.type === 'doc_updated' && payload.doc) {
            StorageService.mergeCloudDocuments([parseRemoteDocumentSnap(payload.doc)]);
          } else if (payload?.type === 'pages_updated' && typeof payload.docId === 'string' && Array.isArray(payload.pageNumbers)) {
            StorageService.hydrateSpecificPages(payload.docId, payload.pageNumbers).catch(() => {});
          } else if (payload?.type === 'doc_deleted' && typeof payload.docId === 'string') {
            StorageService.removeRemoteDeletedDocument(payload.docId);
          } else if (payload?.type === 'video_updated' && payload.video) {
            VideoService.mergeCloudVideos([payload.video]);
            prewarmVideoUrls([payload.video]);
          } else if (payload?.type === 'video_deleted' && typeof payload.videoId === 'string') {
            VideoService.reconcileDeletedVideos([payload.videoId]);
          } else if (payload?.type === 'videos_deleted_batch' && Array.isArray(payload.videoIds)) {
            VideoService.reconcileDeletedVideos(payload.videoIds);
          } else if (payload?.type === 'quiz_updated' && payload.quiz) {
            QuizService.mergeCloudQuizzes([payload.quiz]);
          } else if (payload?.type === 'quiz_deleted' && typeof payload.quizId === 'string') {
            QuizService.reconcileDeletedQuizzes([payload.quizId]);
          } else if (payload?.type === 'quizzes_deleted_batch' && Array.isArray(payload.quizIds)) {
            QuizService.reconcileDeletedQuizzes(payload.quizIds);
          } else if (payload?.type === 'comment_updated' && payload.comment) {
            CommentService.mergePublicComments([payload.comment]);
          } else if (payload?.type === 'comment_deleted' && typeof payload.commentId === 'string') {
            CommentService.reconcileDeletedComments([payload.commentId], typeof payload.targetId === 'string' ? payload.targetId : undefined);
          } else if (payload?.type === 'reminder_deleted' && typeof payload.reminderId === 'string') {
            ReminderService.reconcileDeletedReminders([payload.reminderId]);
          } else if (payload?.type === 'post_updated' && payload.post) {
            PostService.mergeCloudPosts([payload.post]);
          } else if (payload?.type === 'post_deleted' && typeof payload.postId === 'string') {
            PostService.reconcileDeletedPosts([payload.postId]);
          } else if (payload?.type === 'note_sync' || payload?.type === 'note_deleted') {
            window.dispatchEvent(new CustomEvent('qalami:notes-sync', { detail: payload }));
          } else if (payload?.type === 'user_profile_updated' && payload.profile) {
            StorageService.upsertPublicPublisherProfile(payload.profile);
          } else if (payload?.type === 'subscriber_counts_updated') {
            if (payload.subscriberCounts && typeof payload.subscriberCounts === 'object') {
              StorageService.setSubscriberCountsFromServer(payload.subscriberCounts);
            }
          } else if (payload?.type === 'user_state_updated') {
            if (payload.subscriberCounts && typeof payload.subscriberCounts === 'object') {
              StorageService.setSubscriberCountsFromServer(payload.subscriberCounts);
            }
            if (Array.isArray(payload.followingKeys) && typeof payload.userId === 'string' && payload.userId) {
              StorageService.updatePublisherFollowingKeys?.(payload.userId, payload.followingKeys);
            }
            const activeUid = auth.currentUser?.uid;
            if (activeUid && (!payload.userId || payload.userId === activeUid)) {
              syncUserStateFromServer(activeUid).catch(() => {});
            }
          } else if (payload?.type === 'user_ban_updated') {
            const payloadUid = typeof payload.userId === 'string' ? payload.userId.trim() : '';
            const payloadEmail = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
            const activeU = auth.currentUser;
            const cachedBan = AdminService.readBanCache();
            const activeEmail = (activeU?.email || '').trim().toLowerCase();
            const cachedEmail = (cachedBan?.email || '').trim().toLowerCase();

            const matchesActive = Boolean(
              activeU && ((payloadUid && activeU.uid === payloadUid) || (payloadEmail && activeEmail && activeEmail === payloadEmail))
            );
            const matchesCached = Boolean(
              cachedBan && ((payloadUid && cachedBan.uid === payloadUid) || (payloadEmail && cachedEmail && cachedEmail === payloadEmail))
            );

            if (matchesActive || matchesCached || (!payload.banned && state.isBannedUser)) {
              const nextBanned = Boolean(payload.banned);
              if (nextBanned) {
                AdminService.saveBanCache({
                  uid: activeU?.uid || payloadUid || cachedBan?.uid,
                  email: activeEmail || payloadEmail || cachedEmail || undefined,
                  banned: true,
                });
                state.isBannedUser = true;
                cleanupPrivateSubscriptions();
                disconnectSse();
                renderRoot();
                AdminService.checkBanStatus(activeU || null).catch(() => {});
              } else {
                AdminService.checkBanStatus(activeU || null)
                  .then((res) => {
                    const stillBanned = Boolean(res?.banned);
                    state.isBannedUser = stillBanned;
                    if (!stillBanned) {
                      AdminService.clearBanCache();
                      if (auth.currentUser && !auth.currentUser.isAnonymous) connectSse();
                    }
                    renderRoot();
                  })
                  .catch(() => {
                    AdminService.clearBanCache();
                    state.isBannedUser = false;
                    if (auth.currentUser && !auth.currentUser.isAnonymous) connectSse();
                    renderRoot();
                  });
              }
            }
          }
        } catch {}
      };

      es.onerror = () => {
        try { es.close(); } catch {}
        if (eventSource === es) eventSource = null;
        if (sseReconnectTimer) clearTimeout(sseReconnectTimer);
        if (!auth.currentUser || auth.currentUser.isAnonymous || state.isBannedUser) return;
        const delay = sseRetryMs;
        sseRetryMs = Math.min(15000, Math.round(sseRetryMs * 1.7));
        sseReconnectTimer = setTimeout(() => connectSse(), delay);
      };
    } catch {
      eventSource = null;
    }
  }

  const handleVisibilityOrFocus = () => {
    if (!auth.currentUser || auth.currentUser.isAnonymous || state.isBannedUser) return;
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      syncAllBidirectional().catch(() => {});
      if (!eventSource || eventSource.readyState === EventSource.CLOSED) {
        sseRetryMs = 1500;
        connectSse();
      }
    }
  };
  window.addEventListener('focus', handleVisibilityOrFocus);
  window.addEventListener('online', handleVisibilityOrFocus);
  document.addEventListener('visibilitychange', handleVisibilityOrFocus);
  subscribeTabSync((type, detail) => {
    if (type === 'documents') {
      StorageService.reloadFromDb(detail?.id).catch(() => {});
    } else if (type === 'videos') {
      VideoService.reloadFromLocalStorage();
    } else if (type === 'quizzes') {
      QuizService.reloadFromLocalStorage();
    } else if (type === 'posts') {
      PostService.reloadFromLocalStorage();
    } else if (type === 'comments') {
      if (detail?.targetId) {
        CommentService.reloadTargetFromCache(detail.targetId);
        StorageService.reloadFromDb(detail.targetId).catch(() => {});
      }
    } else if (type === 'publishers') {
      StorageService.reloadPublishersFromLocalStorage();
    } else if (type === 'user_prefs') {
      StorageService.notifyPreferencesUpdated();
      VideoService.notifyRefresh();
      PostService.notifyRefresh();
    }
  });
  setInterval(() => {
    if (!auth.currentUser || auth.currentUser.isAnonymous || state.isBannedUser) return;
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      syncAllBidirectional().catch(() => {});
    }
  }, 15000);

  // ── 5. Firebase Auth Gate & Live Private Subscriptions ────────────────────
  let unsubReminders = null;
  let unsubDocs = null;
  let unsubVideos = null;
  let unsubQuizzes = null;
  let unsubComments = null;
  let unsubPosts = null;
  let unsubPublishers = null;
  let unsubUserPrefs = null;
  let prevUid;

  function cleanupPrivateSubscriptions() {
    [unsubReminders, unsubDocs, unsubVideos, unsubQuizzes, unsubComments, unsubPosts, unsubPublishers, unsubUserPrefs].forEach((fn) => {
      try { if (typeof fn === 'function') fn(); } catch {}
    });
    unsubReminders = unsubDocs = unsubVideos = unsubQuizzes = unsubComments = unsubPosts = unsubPublishers = unsubUserPrefs = null;
  }

  renderRoot();

  onAuthStateChanged(auth, (rawUser) => {
    if (rawUser && rawUser.isAnonymous) {
      logOut().catch(() => {});
    }
    const user = rawUser && !rawUser.isAnonymous ? rawUser : null;
    const nextUid = user?.uid || null;
    const didAccountChange = prevUid !== undefined && prevUid !== nextUid;
    prevUid = nextUid;

    state.isBanCheckPending = true;
    state.currentUser = user;
    cleanupPrivateSubscriptions();

    if (didAccountChange) {
      resetSessionUiState();
    }

    renderRoot();

    if (user) {
      const cachedBan = AdminService.readBanCache();
      if (
        cachedBan?.banned &&
        ((cachedBan.uid && cachedBan.uid === user.uid) ||
          (cachedBan.email && user.email && cachedBan.email.toLowerCase() === user.email.toLowerCase()))
      ) {
        state.isBannedUser = true;
      }

      const immediateName =
        user.displayName ||
        (user.email ? user.email.split('@')[0] : '') ||
        t('طالب متميز', 'Distinguished Student');
      const immediatePhoto =
        user.photoURL || generateEmailAvatarDataUrl(user.email || user.uid, immediateName);

      const immediateBound = StorageService.bindAuthenticatedProfile({
        id: user.uid,
        name: immediateName,
        email: user.email || '',
        photoURL: immediatePhoto,
        role: 'student',
        grade: 'الصف الخامس الابتدائي',
        avatarColor: 'from-amber-500 to-orange-600',
      });
      state.activeProfile = immediateBound;
      state.reminders = ReminderService.getReminders();
      state.unreadNotificationsCount = NotificationService.getUnreadCount();
      StudyProgressService.notifyRefresh();
      PostService.notifyRefresh();

      AdminService.registerPresence(user, immediateBound)
        .then((res) => {
          if (auth.currentUser?.uid !== user.uid) return;
          const banned = Boolean(res.banned);
          state.isBannedUser = banned;
          state.isBanCheckPending = false;
          state.authInitialized = true;
          renderRoot();
          if (!banned) {
            ensureInitialCloudHydrate();
            connectSse();
            PushService.syncExistingPushSubscription(user).catch(() => {});
            syncUserStateFromServer(user.uid, { pushLocalIfServerEmpty: true }).catch(() => {});
            checkStudyAlarms();
          } else {
            cleanupPrivateSubscriptions();
            disconnectSse();
          }
        })
        .catch(() => {
          if (auth.currentUser?.uid === user.uid) {
            state.isBanCheckPending = false;
            state.authInitialized = true;
            renderRoot();
            if (!state.isBannedUser) {
              ensureInitialCloudHydrate();
              connectSse();
            }
          }
        });

      syncUserProfile(user, undefined, { readOnly: true })
        .then((fbProfile) => {
          if (auth.currentUser?.uid !== user.uid) return;
          const synced = StorageService.bindAuthenticatedProfile({
            id: user.uid,
            name: fbProfile.name || immediateName,
            email: fbProfile.email || user.email || '',
            photoURL: fbProfile.photoURL || immediatePhoto,
            role: fbProfile.role || 'student',
            grade: fbProfile.grade || 'الصف الخامس الابتدائي',
            bio: fbProfile.bio || '',
            avatarColor: fbProfile.avatarColor || 'from-amber-500 to-orange-600',
            updatedAt: fbProfile.updatedAt || '',
          });
          StorageService.mergePublisherProfiles([{
            ...synced,
            followingKeys: StorageService.getSubscriptions(),
            followingCount: StorageService.getSubscriptions().length,
            subscribersCount: StorageService.getSubscribersCount(user.uid),
          }]);
          state.activeProfile = StorageService.getActiveProfile();
          if (activeScreenMode === 'workspace') updateChrome();
          AdminService.registerPresence(user, state.activeProfile)
            .then((res) => {
              if (auth.currentUser?.uid === user.uid && res.banned) {
                state.isBannedUser = true;
                cleanupPrivateSubscriptions();
                disconnectSse();
                renderRoot();
              }
            })
            .catch(() => {});
        })
        .catch(() => {});

      let hasSyncedRemindersOnce = false;
      unsubReminders = subscribeToUserReminders(user.uid, (cloudReminders, removedIds) => {
        if (auth.currentUser?.uid !== user.uid) return;
        ReminderService.mergeCloudReminders(cloudReminders, removedIds);
        if (!hasSyncedRemindersOnce) {
          hasSyncedRemindersOnce = true;
          ReminderService.syncLocalRemindersToFirestore(new Set(cloudReminders.map((r) => r.id)));
        }
      });

      try {
        unsubDocs = subscribeToFirestoreDocuments((docs, removedIds) => {
          if (removedIds && removedIds.length > 0) StorageService.reconcileDeletedDocuments(removedIds);
          StorageService.mergeCloudDocuments(docs);
        });
      } catch {}
      try {
        unsubVideos = subscribeToFirestoreVideos((videos, removedIds) => {
          if (removedIds && removedIds.length > 0) VideoService.reconcileDeletedVideos(removedIds);
          VideoService.mergeCloudVideos(videos);
        });
      } catch {}
      try {
        unsubQuizzes = subscribeToFirestoreQuizzes((quizzes, removedIds) => {
          if (removedIds && removedIds.length > 0) QuizService.reconcileDeletedQuizzes(removedIds);
          QuizService.mergeCloudQuizzes(quizzes);
        });
      } catch {}
      try {
        unsubComments = subscribeToFirestoreComments((comments, removedIds) => {
          if (removedIds && removedIds.length > 0) CommentService.reconcileDeletedComments(removedIds);
          CommentService.mergePublicComments(comments);
        });
      } catch {}
      try {
        unsubPosts = subscribeToFirestorePosts((posts, removedIds) => {
          if (removedIds && removedIds.length > 0) PostService.reconcileDeletedPosts(removedIds);
          PostService.mergeCloudPosts(posts);
        });
      } catch {}
      try {
        unsubPublishers = subscribeToFirestorePublishers((list) => {
          if (Array.isArray(list) && list.length > 0) {
            StorageService.mergePublisherProfiles(list);
          }
        });
      } catch {}
      try {
        unsubUserPrefs = subscribeToUserPreferencesFirestore(user.uid, (prefs) => {
          if (auth.currentUser?.uid !== user.uid || !prefs) return;
          const sameArr = (a, b) => {
            const x = Array.isArray(a) ? a : [];
            const y = Array.isArray(b) ? b : [];
            return x.length === y.length && x.every((v, i) => v === y[i]);
          };
          if (Array.isArray(prefs.likedVideoIds) && !sameArr(prefs.likedVideoIds, VideoService.getLikedVideoIds())) {
            VideoService.setLikedVideoIdsForUser(prefs.likedVideoIds);
          }
          if (Array.isArray(prefs.likedDocIds) && !sameArr(prefs.likedDocIds, StorageService.getLikedDocIds())) {
            StorageService.setLikedDocIdsForUser(prefs.likedDocIds);
          }
          if (Array.isArray(prefs.likedPostIds) && !sameArr(prefs.likedPostIds, PostService.getLikedPostIds())) {
            PostService.setLikedPostIdsForUser(prefs.likedPostIds);
          }
          if (Array.isArray(prefs.likedCommentIds) && !sameArr(prefs.likedCommentIds, CommentService.getLikedCommentIds())) {
            CommentService.setLikedCommentIdsForUser(prefs.likedCommentIds);
          }
          if (Array.isArray(prefs.favoriteDocIds) && !sameArr(prefs.favoriteDocIds, StorageService.getFavoriteDocIds())) {
            StorageService.setFavoriteDocIdsForUser(prefs.favoriteDocIds);
          }
          if (
            Array.isArray(prefs.subscribedPublisherKeys) &&
            Date.now() - StorageService.getLastSubscriptionToggleAt() >= 15000 &&
            !sameArr(prefs.subscribedPublisherKeys, StorageService.getSubscriptions())
          ) {
            StorageService.setSubscriptionsForUser(prefs.subscribedPublisherKeys, undefined, { fromBackgroundSync: true });
          }
        });
      } catch {}

      Promise.all([StorageService.init(), ensureInitialCloudHydrate()])
        .then(async () => {
          if (auth.currentUser?.uid !== user.uid) return;
          pushLocalUnsyncedToServer();
          await StorageService.syncLocalDocsToFirestore({ guestOnly: false });
          await VideoService.syncLocalVideosToFirestore({ guestOnly: false });
          await QuizService.syncLocalQuizzesToFirestore({ guestOnly: false });
          await CommentService.syncLocalCommentsToFirestore({ guestOnly: false }).catch(() => {});
          await PostService.syncLocalPostsToFirestore().catch(() => {});
        })
        .catch(() => {});

      StudyProgressService.loadFromCloud(user.uid).catch(() => {});
    } else {
      disconnectSse();
      StorageService.clearActiveUserSession();
      state.activeProfile = StorageService.getActiveProfile();
      resetSessionUiState();
      state.reminders = ReminderService.getReminders();
      state.unreadNotificationsCount = NotificationService.getUnreadCount();
      StudyProgressService.notifyRefresh();
      PostService.notifyRefresh();

      AdminService.checkBanStatus(null)
        .then((banRes) => {
          if (auth.currentUser && !auth.currentUser.isAnonymous) return;
          state.isBannedUser = Boolean(banRes.banned);
          state.isBanCheckPending = false;
          state.authInitialized = true;
          renderRoot();
        })
        .catch(() => {
          if (!auth.currentUser || auth.currentUser.isAnonymous) {
            state.isBanCheckPending = false;
            state.authInitialized = true;
            renderRoot();
          }
        });
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrapApp);
} else {
  bootstrapApp();
}
