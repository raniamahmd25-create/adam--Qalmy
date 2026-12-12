import { el, clearEl, createAvatarEl, setSafeImageSrc, getLanguage, isRTL, t, getSubjectInfo, getGradeLabel } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { StorageService } from '../services/storage.js';
import { VideoService } from '../services/videoService.js';
import { QuizService } from '../services/quizService.js';
import { PostService } from '../services/postService.js';
import { auth, isRealImageUrl, syncUserProfile } from '../services/firebase.js';
import { getImmediateVideoUrl, resolveVideoUrl } from '../services/videoStorage.js';
import { unlockAudioNow } from '../services/audioUnlock.js';
import { createProfilePostsSection } from './profilePostsSection.js';
import { createInteractiveCommentsSection } from './interactiveCommentsSection.js';

function createPublisherProfileController({
  embedded = false,
  authorOrUserId,
  onClose,
  onOpenDocument,
  onOpenQuiz,
  onOpenPublishModal,
  onEditMyAccount,
  onOpenOtherProfile,
} = {}) {
  let activeTab = 'posts'; // 'posts' | 'documents' | 'shorts' | 'lessons' | 'quizzes' | 'following'
  let subjectFilter = 'all';
  let isEditingBio = false;
  let bioDraft = '';
  let activeVideo = null;
  let activeVideoUrl = '';
  let copiedShare = false;
  let copyTimer = null;
  let isDestroyed = false;

  let postsSection = null;
  let videoComments = null;

  const root = embedded
    ? el('div', { className: 'profile-embedded-shell anim-fade-in' })
    : el('div', {
        className: 'q-modal-backdrop is-fullscreen anim-fade-in',
        onClick: (e) => { if (e.target === root && !activeVideo) onClose?.(); },
      });

  const handleBackgroundUpdate = () => {
    if (isDestroyed) return;
    if (isEditingBio || activeVideo) return;
    render();
  };

  const unsubDocs = StorageService.subscribe(handleBackgroundUpdate);
  const unsubVids = VideoService.subscribe(handleBackgroundUpdate);
  const unsubQuizzes = QuizService.subscribe(handleBackgroundUpdate);
  const unsubPosts = PostService.subscribe(handleBackgroundUpdate);

  async function openVideoModal(video) {
    unlockAudioNow();
    activeVideo = video;
    activeVideoUrl = getImmediateVideoUrl(video);
    render();
    const resolved = await resolveVideoUrl(video).catch(() => '');
    if (isDestroyed) return;
    if (resolved && activeVideo?.id === video.id && resolved !== activeVideoUrl) {
      activeVideoUrl = resolved;
      const vid = root.querySelector('#profile-modal-video');
      if (vid) vid.src = resolved;
    }
  }

  function cleanupNested() {
    const vid = root.querySelector('#profile-modal-video');
    if (vid) {
      try { vid.pause(); vid.removeAttribute('src'); vid.load(); } catch {}
    }
    if (postsSection) { postsSection.destroy?.(); postsSection = null; }
    if (videoComments) { videoComments.destroy?.(); videoComments = null; }
  }

  function render() {
    const prevBody = !embedded ? root.querySelector('.q-modal-body') : null;
    const prevScrollTop = prevBody ? prevBody.scrollTop : 0;
    const prevWindowY = embedded && typeof window !== 'undefined' ? window.scrollY : 0;
    const prevHeight = embedded ? root.offsetHeight : 0;
    if (embedded && prevHeight > 0) {
      root.style.minHeight = `${prevHeight}px`;
    }

    cleanupNested();
    clearEl(root);

    const lang = getLanguage();
    const active = StorageService.getActiveProfile();
    const uid = auth.currentUser?.uid;
    const rawTarget = (typeof authorOrUserId === 'function' ? authorOrUserId() : authorOrUserId)
      || uid
      || active?.id
      || active?.name;
    const canonicalArg = StorageService.resolvePublisherKey(rawTarget) || rawTarget;
    const profile = StorageService.getPublisherProfile(canonicalArg);
    const isMyProfile = Boolean(
      embedded ||
      (uid && (rawTarget === uid || canonicalArg === uid || profile.id === uid)) ||
      (active.id === rawTarget || active.id === canonicalArg)
    );

    const keys = Array.from(new Set([rawTarget, canonicalArg, profile.id, profile.name].filter(Boolean)));
    const keyLowerSet = new Set(keys.map((k) => String(k).trim().toLowerCase()));
    const matchesPublisher = (itemUserId, itemAuthor) =>
      keys.includes(itemUserId) ||
      keys.includes(itemAuthor) ||
      keyLowerSet.has(String(itemUserId || '').trim().toLowerCase()) ||
      keyLowerSet.has(String(itemAuthor || '').trim().toLowerCase());

    const allPosts = PostService.getPostsByAuthor(keys);
    const allDocs = StorageService.getDocuments().filter((d) => matchesPublisher(d.userId, d.author));
    const filteredDocs = subjectFilter === 'all' ? allDocs : allDocs.filter((d) => d.subject === subjectFilter);
    const allVideos = VideoService.getAllVideos().filter((v) => matchesPublisher(v.userId, v.author));
    const shorts = allVideos.filter((v) => v.type !== 'lesson');
    const lessons = allVideos.filter((v) => v.type === 'lesson');
    const allQuizzes = QuizService.getAllQuizzes().filter((q) => matchesPublisher(q.userId, q.author));
    const publisherKey = StorageService.resolvePublisherKey(profile.id || canonicalArg || profile.name) || profile.id || profile.name;
    const isSub = StorageService.isSubscribed(publisherKey);
    const subsCount = StorageService.getSubscribersCount(publisherKey);
    const followingKeys = Array.from(new Set(
      (isMyProfile ? StorageService.getSubscriptions() : (Array.isArray(profile.followingKeys) ? profile.followingKeys : []))
        .map((k) => StorageService.resolvePublisherKey(k) || k)
        .filter(Boolean)
    ));

    let tabBody;
    if (activeTab === 'posts') {
      postsSection = createProfilePostsSection({
        publisherKeys: keys,
        isMyProfile,
        onOpenProfile: onOpenOtherProfile,
      });
      tabBody = el('div', { style: { maxWidth: '64rem', marginInline: 'auto', width: '100%' } }, [
        postsSection.el,
      ]);
    } else if (activeTab === 'documents') {
      tabBody = el('div', { className: 'flex flex-col gap-3' }, [
        allDocs.length > 0 ? el('div', { className: 'flex flex-wrap gap-1-5' }, [
          el('button', {
            type: 'button',
            className: `btn btn-sm ${subjectFilter === 'all' ? 'btn-primary' : 'btn-outline'}`,
            onClick: () => { subjectFilter = 'all'; render(); },
          }, t(`الكل (${allDocs.length})`, `All (${allDocs.length})`)),
          ...Array.from(new Set(allDocs.map((d) => d.subject))).map((sid) => {
            const info = getSubjectInfo(sid);
            return el('button', {
              type: 'button',
              className: `btn btn-sm ${subjectFilter === sid ? 'btn-primary' : 'btn-outline'}`,
              onClick: () => { subjectFilter = sid; render(); },
            }, lang === 'ar' ? info.nameAr : info.nameEn);
          }),
        ]) : null,
        filteredDocs.length === 0
          ? el('div', { className: 'q-panel p-6 text-center text-muted text-sm font-bold' }, t('لا توجد مذكرات منشورة هنا بعد.', 'No published notes yet.'))
          : el('div', { className: 'grid-docs-compact' }, filteredDocs.map((doc) =>
              el('article', {
                className: 'doc-card doc-card-compact p-3 flex flex-col justify-between gap-2',
                style: { cursor: 'pointer' },
                onClick: () => { if (!embedded) onClose?.(); onOpenDocument?.(doc); },
              }, [
                el('div', null, [
                  el('h4', { className: 'doc-card-title-compact' }, doc.title),
                  el('div', { className: 'text-muted', style: { fontSize: '0.68rem' } }, t(
                    `${doc.pages?.length || 1} صفحة • ⭐ ${doc.averageRating || 5} • ❤️ ${doc.likesCount || 0}`,
                    `${doc.pages?.length || 1} pages • ⭐ ${doc.averageRating || 5} • ❤️ ${doc.likesCount || 0}`
                  )),
                ]),
                el('div', { className: 'flex items-center justify-between font-black', style: { fontSize: '0.7rem', color: '#d97706' } }, [
                  el('span', null, t('فتح المذكرة 📖', 'Open Note 📖')),
                  icon(isRTL() ? 'ArrowLeft' : 'ArrowRight', 13),
                ]),
              ])
            )),
      ]);
    } else if (activeTab === 'quizzes') {
      tabBody = allQuizzes.length === 0
        ? el('div', { className: 'q-panel p-6 text-center text-muted text-sm font-bold' }, t('لا توجد اختبارات تفاعلية منشورة هنا بعد.', 'No interactive quizzes published yet.'))
        : el('div', { className: 'grid-docs' }, allQuizzes.map((quiz) => {
            const subj = getSubjectInfo(quiz.subject);
            return el('article', {
              className: 'doc-card p-4 flex flex-col justify-between gap-3',
              style: { cursor: 'pointer' },
              onClick: () => { if (!embedded) onClose?.(); onOpenQuiz?.(quiz); },
            }, [
              el('div', null, [
                el('div', { className: 'flex items-center justify-between gap-2 mb-1' }, [
                  el('span', { className: `q-badge ${subj.badgeClass || 'badge-emerald'}` }, lang === 'ar' ? subj.nameAr : subj.nameEn),
                  el('span', { className: 'text-xs text-muted font-bold' }, getGradeLabel(quiz.grade, lang)),
                ]),
                el('h4', { className: 'text-sm font-black mb-1', style: { margin: '0 0 0.35rem' } }, quiz.title),
                el('div', { className: 'text-xs text-muted' }, t(`${quiz.questions?.length || quiz.totalQuestions || 0} سؤال • ${quiz.attemptsCount || 0} محاولة`, `${quiz.questions?.length || quiz.totalQuestions || 0} questions • ${quiz.attemptsCount || 0} attempts`)),
              ]),
              el('div', { className: 'flex items-center justify-between text-xs font-black', style: { color: '#059669' } }, [
                el('span', null, t('بدء الاختبار الآن 📝', 'Start Quiz Now 📝')),
                icon('Play', 14),
              ]),
            ]);
          }));
    } else if (activeTab === 'following') {
      tabBody = followingKeys.length === 0
        ? el('div', { className: 'q-panel p-6 text-center text-muted text-sm font-bold' }, t('لا يتابع أي صفحات بعد.', 'Not following any pages yet.'))
        : el('div', { className: 'grid-docs' }, followingKeys.map((fKey) => {
            const fProfile = StorageService.getPublisherProfile(fKey);
            const fKeyCanonical = StorageService.resolvePublisherKey(fProfile.id || fKey) || fProfile.id || fKey;
            const fIsSub = StorageService.isSubscribed(fKeyCanonical);
            const fSubsCount = StorageService.getSubscribersCount(fKeyCanonical);
            const fIsSelf = Boolean(uid && fKeyCanonical === uid);
            return el('article', {
              className: 'doc-card p-4 flex flex-col justify-between gap-3',
              style: { cursor: 'pointer' },
              onClick: () => onOpenOtherProfile?.(fKeyCanonical),
            }, [
              el('div', { className: 'flex items-center gap-3' }, [
                createAvatarEl({ photoURL: fProfile.photoURL, name: fProfile.name, sizePx: 44 }),
                el('div', { style: { minWidth: '0', flex: '1' } }, [
                  el('div', { className: 'text-sm font-black truncate' }, fProfile.name),
                  el('div', { className: 'text-xs text-muted font-bold' }, `${fProfile.role === 'teacher' ? t('معلم', 'Teacher') : fProfile.role === 'parent' ? t('ولي أمر', 'Parent') : t('طالب', 'Student')} • ${getGradeLabel(fProfile.grade, lang)}`),
                ]),
              ]),
              el('div', { className: 'flex items-center justify-between gap-2 text-xs font-bold', style: { borderTop: '1px solid var(--border-subtle)', paddingTop: '0.55rem' } }, [
                el('span', { className: 'text-muted' }, t(`👥 ${fSubsCount} متابع`, `👥 ${fSubsCount} followers`)),
                !fIsSelf ? el('button', {
                  type: 'button',
                  className: `btn btn-sm ${fIsSub ? 'btn-soft-amber' : 'btn-primary'}`,
                  onClick: (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    StorageService.toggleSubscription(fKeyCanonical);
                  },
                }, fIsSub ? t('متابَع ✓', 'Following ✓') : t('متابعة +', 'Follow +')) : el('span', { className: 'q-badge badge-amber' }, t('صفحتي', 'My Page')),
              ]),
            ]);
          }));
    } else {
      const vidList = activeTab === 'shorts' ? shorts : lessons;
      tabBody = vidList.length === 0
        ? el('div', { className: 'q-panel p-6 text-center text-muted text-sm font-bold' }, t('لا توجد فيديوهات في هذا القسم بعد.', 'No videos in this section yet.'))
        : el('div', { className: 'grid-docs' }, vidList.map((vid) =>
            el('article', {
              className: 'doc-card p-3 flex flex-col gap-2',
              style: { cursor: 'pointer' },
              onClick: () => openVideoModal(vid),
            }, [
              isRealImageUrl(vid.thumbnailUrl)
                ? (() => {
                    const im = el('img', { alt: vid.title, style: { width: '100%', height: '10rem', objectFit: 'cover', borderRadius: '0.75rem' } });
                    setSafeImageSrc(im, vid.thumbnailUrl);
                    return im;
                  })()
                : el('div', { className: 'flex items-center justify-center', style: { height: '10rem', borderRadius: '0.75rem', background: '#0f172a', color: '#fbbf24' } }, icon('Play', 28)),
              el('div', { className: 'text-sm font-black truncate' }, vid.title),
              el('div', { className: 'flex items-center justify-between text-xs text-muted' }, [
                el('span', null, `❤️ ${vid.likesCount || 0}`),
                el('span', null, `💬 ${vid.commentsCount || 0}`),
              ]),
            ])
          ));
    }

    const statTiles = [
      { label: t('المتابعون', 'Followers'), value: subsCount, tab: null },
    ];

    const shareButton = el('button', {
      type: 'button',
      className: embedded ? 'btn btn-sm' : 'btn btn-outline btn-sm',
      style: embedded ? { background: 'rgba(255,255,255,0.88)', color: '#020617', borderColor: 'transparent' } : undefined,
      onClick: () => {
        const shareUrl = `${window.location.origin}/?publisher=${encodeURIComponent(publisherKey)}`;
        navigator.clipboard?.writeText(shareUrl).catch(() => {});
        copiedShare = true;
        render();
        if (copyTimer) clearTimeout(copyTimer);
        copyTimer = setTimeout(() => {
          copyTimer = null;
          if (isDestroyed) return;
          copiedShare = false;
          render();
        }, 1800);
      },
    }, [icon(copiedShare ? 'Check' : 'Share2', 15), el('span', null, copiedShare ? t('تم نسخ الرابط', 'Copied') : t('مشاركة', 'Share'))]);

    const profileBodyChildren = [
      // Full-bleed edge-to-edge hero banner
      el('div', { className: 'profile-hero-full' }, [
        el('div', { className: 'flex flex-wrap items-center justify-between gap-4' }, [
          el('div', { className: 'flex items-center gap-4' }, [
            createAvatarEl({ photoURL: profile.photoURL, name: profile.name, sizePx: 84, fontSize: '1.85rem' }),
            el('div', null, [
              el('div', { className: 'text-2xl font-black' }, profile.name),
              el('div', { className: 'text-xs font-extrabold mt-1', style: { opacity: '0.9' } }, `${profile.role === 'teacher' ? t('معلم', 'Teacher') : profile.role === 'parent' ? t('ولي أمر', 'Parent') : t('طالب', 'Student')} • ${getGradeLabel(profile.grade, lang)}`),
              isEditingBio
                ? el('div', { className: 'flex items-center gap-2 mt-2' }, [
                    el('input', { type: 'text', className: 'q-input', value: bioDraft, style: { background: '#fff', color: '#020617' }, onInput: (e) => { bioDraft = e.target.value; } }),
                    el('button', {
                      type: 'button',
                      className: 'btn btn-dark btn-sm',
                      onClick: () => {
                        const updated = StorageService.updateActiveProfile({ bio: bioDraft.trim() });
                        StorageService.upsertPublicPublisherProfile(updated);
                        if (auth.currentUser) {
                          syncUserProfile(auth.currentUser, updated).catch(() => {});
                        }
                        isEditingBio = false;
                        render();
                      },
                    }, t('حفظ', 'Save')),
                  ])
                : el('div', { className: 'text-xs font-bold mt-2 flex items-center gap-2' }, [
                    el('span', null, profile.bio || ''),
                    isMyProfile ? el('button', {
                      type: 'button',
                      className: 'btn btn-sm',
                      style: { background: 'rgba(255,255,255,0.35)', padding: '0.15rem 0.45rem' },
                      onClick: () => { bioDraft = profile.bio || ''; isEditingBio = true; render(); },
                    }, icon('Edit3', 12)) : null,
                  ]),
            ]),
          ]),
          el('div', { className: 'flex flex-wrap items-center gap-2' }, [
            embedded ? shareButton : null,
            isMyProfile ? el('button', {
              type: 'button',
              className: 'btn btn-dark',
              onClick: () => { if (!embedded) onClose?.(); onEditMyAccount?.(); },
            }, [icon('Settings', 15), el('span', null, t('تعديل الحساب', 'Edit Account'))]) : null,
            isMyProfile ? el('button', {
              type: 'button',
              className: 'btn',
              style: { background: '#fff', color: '#020617' },
              onClick: () => { if (!embedded) onClose?.(); onOpenPublishModal?.(); },
            }, [icon('Plus', 15), el('span', null, t('نشر جديد ✨', 'Publish New ✨'))]) : null,
            !isMyProfile ? el('button', {
              type: 'button',
              className: `btn ${isSub ? 'btn-dark' : 'btn-outline'}`,
              style: !isSub ? { background: '#fff', color: '#020617', borderColor: 'transparent' } : undefined,
              onClick: (e) => {
                e.preventDefault();
                e.stopPropagation();
                StorageService.toggleSubscription(publisherKey);
              },
            }, [icon(isSub ? 'UserCheck' : 'Users', 15), el('span', null, isSub ? t(`متابَع (${subsCount}) ✓`, `Following (${subsCount}) ✓`) : t(`متابعة (${subsCount}) +`, `Follow (${subsCount}) +`))]) : null,
          ]),
        ]),
        el('div', { className: 'profile-stats-strip' }, statTiles.map((st) =>
          el('div', {
            className: 'profile-stat-tile',
            style: st.tab ? { cursor: 'pointer' } : undefined,
            onClick: st.tab ? () => { activeTab = st.tab; render(); } : undefined,
          }, [
            el('div', { className: 'text-lg font-black', style: { lineHeight: '1.1' } }, String(st.value)),
            el('div', { className: 'text-xs font-extrabold', style: { opacity: '0.88', marginTop: '0.15rem' } }, st.label),
          ])
        )),
      ]),

      // Sticky full-width tabs strip
      el('div', { className: 'profile-tabs-sticky' }, [
        el('button', { type: 'button', className: `btn btn-sm ${activeTab === 'posts' ? 'btn-indigo' : 'btn-outline'}`, style: { flexShrink: '0' }, onClick: () => { activeTab = 'posts'; render(); } }, t(`المنشورات (${allPosts.length}) ✍️`, `Posts (${allPosts.length}) ✍️`)),
        el('button', { type: 'button', className: `btn btn-sm ${activeTab === 'documents' ? 'btn-primary' : 'btn-outline'}`, style: { flexShrink: '0' }, onClick: () => { activeTab = 'documents'; render(); } }, t(`المذكرات (${allDocs.length}) 📚`, `Notes (${allDocs.length}) 📚`)),
        el('button', { type: 'button', className: `btn btn-sm ${activeTab === 'shorts' ? 'btn-rose' : 'btn-outline'}`, style: { flexShrink: '0' }, onClick: () => { activeTab = 'shorts'; render(); } }, t(`شورتس (${shorts.length}) 🎬`, `Shorts (${shorts.length}) 🎬`)),
        el('button', { type: 'button', className: `btn btn-sm ${activeTab === 'lessons' ? 'btn-emerald' : 'btn-outline'}`, style: { flexShrink: '0' }, onClick: () => { activeTab = 'lessons'; render(); } }, t(`الدروس (${lessons.length}) 📺`, `Lessons (${lessons.length}) 📺`)),
        el('button', { type: 'button', className: `btn btn-sm ${activeTab === 'quizzes' ? 'btn-emerald' : 'btn-outline'}`, style: { flexShrink: '0' }, onClick: () => { activeTab = 'quizzes'; render(); } }, t(`الاختبارات (${allQuizzes.length}) 📝`, `Quizzes (${allQuizzes.length}) 📝`)),
        el('button', { type: 'button', className: `btn btn-sm ${activeTab === 'following' ? 'btn-soft-amber' : 'btn-outline'}`, style: { flexShrink: '0' }, onClick: () => { activeTab = 'following'; render(); } }, t(`الاشتراكات (${followingKeys.length}) 👥`, `Following (${followingKeys.length}) 👥`)),
      ]),

      // Full-width content area
      el('div', { className: 'profile-content-full' }, [
        tabBody,
      ]),
    ];

    if (embedded) {
      for (const node of profileBodyChildren) {
        root.appendChild(node);
      }
      root.style.minHeight = '';
      if (prevWindowY > 0 && typeof window !== 'undefined') {
        window.scrollTo({ top: prevWindowY, behavior: 'auto' });
      }
    } else {
      root.appendChild(
        el('div', { className: 'q-modal-dialog modal-fullscreen' }, [
          el('div', { className: 'q-modal-header' }, [
            el('div', { className: 'flex items-center gap-2' }, [
              createAvatarEl({ photoURL: profile.photoURL, name: profile.name, sizePx: 38 }),
              el('div', null, [
                el('h2', { className: 'text-base font-black', style: { margin: 0 } }, profile.name || t('صفحتي الشخصية', 'My Profile')),
                el('div', { className: 'text-xs text-muted font-bold' }, isMyProfile ? t('الصفحة الشخصية الكاملة', 'Full-Screen Personal Profile') : t('صفحة الناشر', 'Publisher Page')),
              ]),
            ]),
            el('div', { className: 'flex items-center gap-2' }, [
              shareButton,
              el('button', {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                onClick: () => onClose?.(),
              }, [icon('X', 16), el('span', null, t('رجوع', 'Back'))]),
            ]),
          ]),
          el('div', { className: 'q-modal-body' }, profileBodyChildren),
        ])
      );
    }

    if (activeVideo) {
      videoComments = createInteractiveCommentsSection({
        targetType: 'video',
        targetId: activeVideo.id,
        targetOwnerId: activeVideo.userId,
        onCountChange: (c) => VideoService.syncCommentsCount(activeVideo.id, c),
        onAuthorClick: (who) => { activeVideo = null; onOpenOtherProfile?.(who); },
      });

      const vidModal = el('div', {
        className: 'q-modal-backdrop',
        style: { zIndex: '120' },
        onClick: (e) => { if (e.target === vidModal) { activeVideo = null; render(); } },
      }, [
        el('div', { className: 'q-modal-dialog modal-lg' }, [
          el('div', { className: 'q-modal-header' }, [
            el('h3', { className: 'text-sm font-black truncate', style: { margin: 0 } }, activeVideo.title),
            el('button', { type: 'button', className: 'btn btn-outline btn-icon', onClick: () => { activeVideo = null; render(); } }, icon('X', 16)),
          ]),
          el('div', { className: 'q-modal-body flex flex-col gap-3' }, [
            el('video', {
              id: 'profile-modal-video',
              src: activeVideoUrl,
              controls: true,
              autoplay: true,
              playsInline: true,
              style: { width: '100%', maxHeight: '22rem', borderRadius: '0.85rem', background: '#000' },
            }),
            videoComments.el,
          ]),
        ]),
      ]);
      root.appendChild(vidModal);
    }

    if (!embedded) {
      const nextBody = root.querySelector('.q-modal-body');
      if (nextBody && prevScrollTop > 0) {
        nextBody.scrollTop = prevScrollTop;
      }
    }
  }

  render();

  return {
    el: root,
    destroy() {
      isDestroyed = true;
      if (copyTimer) {
        clearTimeout(copyTimer);
        copyTimer = null;
      }
      unsubDocs();
      unsubVids();
      unsubQuizzes();
      unsubPosts();
      cleanupNested();
    },
  };
}

export function createMyProfileView({
  onOpenDocument,
  onOpenQuiz,
  onOpenPublishModal,
  onEditMyAccount,
  onOpenOtherProfile,
} = {}) {
  return createPublisherProfileController({
    embedded: true,
    onOpenDocument,
    onOpenQuiz,
    onOpenPublishModal,
    onEditMyAccount,
    onOpenOtherProfile,
  });
}

export function createPublisherProfileModal({
  authorOrUserId,
  onClose,
  onOpenDocument,
  onOpenQuiz,
  onOpenPublishModal,
  onEditMyAccount,
  onOpenOtherProfile,
} = {}) {
  return createPublisherProfileController({
    embedded: false,
    authorOrUserId,
    onClose,
    onOpenDocument,
    onOpenQuiz,
    onOpenPublishModal,
    onEditMyAccount,
    onOpenOtherProfile,
  });
}
