import confetti from 'canvas-confetti';
import { el, clearEl, setSafeImageSrc, getLanguage, t, getGradeLabel } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { VideoService } from '../services/videoService.js';
import { CommentService } from '../services/commentService.js';
import { isRealImageUrl } from '../services/firebase.js';
import { getImmediateVideoUrl, resolveVideoUrl, VideoDownloadService } from '../services/videoStorage.js';
import { unlockAudioNow } from '../services/audioUnlock.js';
import { createInteractiveCommentsSection } from '../ui/interactiveCommentsSection.js';
import { createVideoDownloadsModal } from './siteSettingsModal.js';

export function createLessonsCatalogView({ onOpenPublishVideo, onOpenPublisherProfile } = {}) {
  let lessons = VideoService.getLessons();
  let activePlayingLessonId = null;
  let modalVideoUrl = '';
  let copiedId = null;
  let downloads = VideoDownloadService.getDownloadedVideos();
  let downloadsOpen = false;
  let isDestroyed = false;

  let commentsInst = null;
  let downloadsInst = null;

  const catalogWrap = el('div', { className: 'flex flex-col gap-6' });
  const playerSlot = el('div');
  const downloadsSlot = el('div');
  const root = el('div', { className: 'container-max py-6 anim-fade-in' }, [catalogWrap, playerSlot, downloadsSlot]);

  function closePlayerModal() {
    const vid = playerSlot.querySelector('#active-lesson-video');
    if (vid) {
      try { vid.pause(); vid.removeAttribute('src'); vid.load(); } catch {}
    }
    if (commentsInst) { commentsInst.destroy(); commentsInst = null; }
    clearEl(playerSlot);
  }

  function closeDownloadsModal() {
    if (downloadsInst) { downloadsInst.destroy(); downloadsInst = null; }
    clearEl(downloadsSlot);
  }

  function renderPlayerModal() {
    closePlayerModal();
    const activeLesson = lessons.find((l) => l.id === activePlayingLessonId);
    if (!activeLesson) return;

    commentsInst = createInteractiveCommentsSection({ targetId: activeLesson.id, targetType: 'video' });
    const playerDialog = el('div', { className: 'q-modal-dialog modal-xl' }, [
      el('div', { className: 'q-modal-header' }, [
        el('div', { className: 'font-black text-base truncate' }, activeLesson.title),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-icon',
          onClick: () => { activePlayingLessonId = null; closePlayerModal(); },
        }, icon('X', 18)),
      ]),
      el('div', { className: 'q-modal-body flex flex-col gap-4' }, [
        el('video', {
          id: 'active-lesson-video',
          src: modalVideoUrl,
          controls: true,
          autoplay: true,
          playsInline: true,
          style: { width: '100%', maxHeight: '60vh', borderRadius: '1rem', background: '#000' },
        }),
        commentsInst.el,
      ]),
    ]);
    const modal = el('div', { className: 'q-modal-backdrop' }, playerDialog);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        activePlayingLessonId = null;
        closePlayerModal();
      }
    });
    playerSlot.appendChild(modal);
  }

  function renderDownloadsModal() {
    closeDownloadsModal();
    if (!downloadsOpen) return;
    downloadsInst = createVideoDownloadsModal({
      onClose: () => {
        downloadsOpen = false;
        closeDownloadsModal();
      },
    });
    downloadsSlot.appendChild(downloadsInst.el);
  }

  async function openLessonPlayer(lesson) {
    unlockAudioNow();
    activePlayingLessonId = lesson.id;
    modalVideoUrl = getImmediateVideoUrl(lesson);
    renderPlayerModal();
    const resolved = await resolveVideoUrl(lesson).catch(() => '');
    if (!isDestroyed && resolved && activePlayingLessonId === lesson.id && resolved !== modalVideoUrl) {
      modalVideoUrl = resolved;
      const vid = playerSlot.querySelector('#active-lesson-video');
      if (vid && vid.src !== resolved) vid.src = resolved;
    }
  }

  function renderCatalog() {
    if (isDestroyed) return;
    clearEl(catalogWrap);
    const lang = getLanguage();
    const dlSet = new Set(downloads.map((d) => d.id));

    // Header
    catalogWrap.appendChild(el('div', {
      style: {
        borderRadius: '1.75rem',
        padding: '1.75rem',
        background: 'linear-gradient(135deg, #4f46e5, #7c3aed)',
        color: '#ffffff',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '1rem',
      },
    }, [
      el('div', null, [
        el('div', { className: 'q-badge mb-2', style: { background: 'rgba(255,255,255,0.2)', color: '#fff' } }, t('شروحات الدروس الكاملة', 'Full Curriculum Video Lessons')),
        el('h1', { className: 'text-2xl font-black', style: { margin: 0 } }, t('الدروس والشروحات 📺', 'Video Lessons 📺')),
        el('p', { className: 'text-xs mt-1', style: { opacity: '0.88', margin: '0.25rem 0 0' } }, t('شاهد شروحات الفيديو وحمّلها للمشاهدة بدون إنترنت.', 'Watch full video lessons and download them for offline study.')),
      ]),
      el('div', { className: 'flex flex-wrap items-center gap-2' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-outline btn-sm',
          style: { background: 'rgba(255,255,255,0.16)', color: '#fff', borderColor: 'rgba(255,255,255,0.3)' },
          onClick: () => { downloadsOpen = true; renderDownloadsModal(); },
        }, [icon('Download', 15), el('span', null, t(`التنزيلات (${downloads.length})`, `Downloads (${downloads.length})`))]),
        el('button', {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          onClick: () => onOpenPublishVideo?.(),
        }, [icon('Plus', 15), el('span', null, t('رفع درس جديد', 'Publish Lesson'))]),
      ]),
    ]));

    if (lessons.length === 0) {
      catalogWrap.appendChild(el('div', { className: 'q-panel p-6 text-center' }, [
        icon('Video', 42),
        el('h3', { className: 'text-lg font-black mt-3 mb-2' }, t('لا توجد دروس فيديو منشورة بعد', 'No Video Lessons Published Yet')),
        el('p', { className: 'text-xs text-muted mb-4' }, t('ارفع أول حصة فيديو تعليمية لطلابك أو زملائك الآن!', 'Upload your first educational video lesson now!')),
        el('button', { type: 'button', className: 'btn btn-indigo', onClick: () => onOpenPublishVideo?.() }, [icon('Plus', 16), el('span', null, t('نشر أول درس الآن', 'Publish First Lesson'))]),
      ]));
    } else {
      const grid = el('div', { className: 'grid-3' });
      for (const lesson of lessons) {
        const isDl = dlSet.has(lesson.id);

        const thumb = el('div', {
          style: { position: 'relative', aspectRatio: '16 / 9', background: '#020617', cursor: 'pointer', overflow: 'hidden' },
          onClick: () => openLessonPlayer(lesson),
        });
        if (isRealImageUrl(lesson.thumbnailUrl)) {
          const img = el('img', { alt: lesson.title, style: { width: '100%', height: '100%', objectFit: 'cover' } });
          setSafeImageSrc(img, lesson.thumbnailUrl);
          thumb.appendChild(img);
        } else {
          thumb.appendChild(el('div', {
            className: 'flex items-center justify-center',
            style: { width: '100%', height: '100%', color: '#a5b4fc' },
          }, icon('Video', 42)));
        }
        thumb.appendChild(el('div', {
          style: {
            position: 'absolute',
            inset: '0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(2,6,23,0.32)',
          },
        }, el('div', {
          style: {
            width: '3rem',
            height: '3rem',
            borderRadius: '9999px',
            background: '#f59e0b',
            color: '#020617',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: 'var(--shadow-lg)',
          },
        }, icon('Play', 20))));

        const cardBody = el('div', { className: 'p-4 flex flex-col justify-between gap-3 flex-1' }, [
          el('div', null, [
            el('div', { className: 'flex items-center justify-between gap-2 mb-2' }, [
              el('button', {
                type: 'button',
                className: 'q-badge badge-indigo',
                onClick: () => onOpenPublisherProfile?.(lesson.userId || lesson.author),
              }, lesson.author || t('معلم', 'Teacher')),
              el('span', { className: 'text-xs text-muted font-bold' }, getGradeLabel(lesson.grade, lang)),
            ]),
            el('h3', {
              className: 'text-base font-black',
              style: { margin: '0 0 0.3rem', cursor: 'pointer' },
              onClick: () => openLessonPlayer(lesson),
            }, lesson.title),
            lesson.description ? el('p', { className: 'text-xs text-muted', style: { margin: 0 } }, lesson.description) : null,
          ]),
          el('div', { className: 'flex items-center gap-2 pt-3', style: { borderTop: '1px solid var(--border-subtle)' } }, [
            el('button', {
              type: 'button',
              className: `btn btn-sm ${lesson.likedByUser ? 'btn-soft-rose' : 'btn-outline'}`,
              onClick: () => {
                const liked = VideoService.toggleLike(lesson.id);
                if (liked) confetti({ particleCount: 25, spread: 50, origin: { y: 0.7 } });
              },
            }, [icon('Heart', 14, { fill: lesson.likedByUser ? 'currentColor' : 'none' }), el('span', null, String(lesson.likesCount || 0))]),
            el('button', {
              type: 'button',
              className: 'btn btn-sm btn-outline',
              title: t('التعليقات والاستفسارات', 'Comments'),
              onClick: () => openLessonPlayer(lesson),
            }, [icon('MessageCircle', 14), el('span', null, String(Math.max(Number(lesson.commentsCount || 0), CommentService.getCommentsCount(lesson.id))))]),
            el('button', {
              type: 'button',
              className: `btn btn-sm ${isDl ? 'btn-soft-emerald' : 'btn-outline'}`,
              onClick: () => isDl ? VideoDownloadService.removeDownloadedVideo(lesson.id) : VideoDownloadService.downloadVideoOffline(lesson).catch(() => {}),
            }, icon(isDl ? 'CheckCircle2' : 'Download', 14)),
            el('button', {
              type: 'button',
              className: 'btn btn-sm btn-outline',
              onClick: async () => {
                try {
                  await navigator.clipboard.writeText(window.location.href);
                  copiedId = lesson.id;
                  renderCatalog();
                  setTimeout(() => { if (!isDestroyed && copiedId === lesson.id) { copiedId = null; renderCatalog(); } }, 1800);
                } catch {}
              },
            }, icon(copiedId === lesson.id ? 'Check' : 'Share2', 14)),
            el('button', {
              type: 'button',
              className: 'btn btn-indigo btn-sm flex-1',
              onClick: () => openLessonPlayer(lesson),
            }, [icon('Play', 14), el('span', null, t('مشاهدة', 'Watch'))]),
          ]),
        ]);

        grid.appendChild(el('article', { className: 'doc-card' }, [thumb, cardBody]));
      }
      catalogWrap.appendChild(grid);
    }
  }

  const unsub = VideoService.subscribe(() => {
    lessons = VideoService.getLessons();
    if (activePlayingLessonId && !lessons.some((l) => l.id === activePlayingLessonId)) {
      activePlayingLessonId = null;
      closePlayerModal();
    }
    renderCatalog();
  });

  const unsubDl = VideoDownloadService.subscribe((st) => {
    downloads = st.downloads || [];
    renderCatalog();
  });

  const handleCommentsUpdated = (ev) => {
    const tid = ev?.detail?.targetId;
    if (!tid || lessons.some((l) => l.id === tid)) {
      renderCatalog();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('qalami_comments_updated', handleCommentsUpdated);
  }

  renderCatalog();

  return {
    el: root,
    destroy() {
      isDestroyed = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener('qalami_comments_updated', handleCommentsUpdated);
      }
      unsub?.();
      unsubDl?.();
      closePlayerModal();
      closeDownloadsModal();
      clearEl(root);
    },
  };
}
