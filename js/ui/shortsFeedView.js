import confetti from 'canvas-confetti';
import { el, clearEl, setSafeImageSrc, getLanguage, t, getGradeLabel } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { StorageService } from '../services/storage.js';
import { VideoService } from '../services/videoService.js';
import { CommentService } from '../services/commentService.js';
import { isRealImageUrl } from '../services/firebase.js';
import { getImmediateVideoUrl, resolveVideoUrl, prewarmVideoUrls, VideoDownloadService } from '../services/videoStorage.js';
import { unlockAudioNow } from '../services/audioUnlock.js';
import { createInteractiveCommentsSection } from './interactiveCommentsSection.js';
import { createVideoDownloadsModal } from './siteSettingsModal.js';

function formatCompactCount(num) {
  const n = Math.max(0, Number(num) || 0);
  if (n >= 1000) {
    const k = (n / 1000).toFixed(1).replace(/\.0$/, '');
    return getLanguage() === 'en' ? `${k}K` : `${k} ألف`;
  }
  return String(n);
}

export function createShortsFeedView({ onOpenPublishVideo, onOpenPublisherProfile } = {}) {
  let shorts = VideoService.getShorts();
  let currentIndex = 0;
  let isMuted = false;
  let commentsTarget = null;
  let downloadsOpen = false;
  let copiedId = null;
  let resolvedUrls = {};
  let downloads = VideoDownloadService.getDownloadedVideos();

  let commentsInst = null;
  let downloadsInst = null;
  const videoEls = [];
  const slideRefs = [];
  let feedEl = null;
  let isMounted = false;
  let isDestroyed = false;

  const root = el('div', { className: 'shorts-immersive-root' });

  const unsubVideos = VideoService.subscribe(() => {
    const prevLen = shorts.length;
    shorts = VideoService.getShorts();
    if (currentIndex >= shorts.length) currentIndex = Math.max(0, shorts.length - 1);
    if (!isMounted || isDestroyed) return;
    prewarmActive();
    if (shorts.length !== prevLen || !feedEl) {
      render();
    } else {
      syncSlideStates();
    }
  });

  const unsubStorage = StorageService.subscribe(() => {
    if (!isMounted || isDestroyed) return;
    syncSlideStates();
  });

  const unsubDl = VideoDownloadService.subscribe((st) => {
    downloads = st.downloads || [];
    if (!isMounted || isDestroyed) return;
    syncSlideStates();
  });

  const handleCommentsUpdated = (ev) => {
    if (!isMounted || isDestroyed) return;
    const tid = ev?.detail?.targetId;
    if (!tid || shorts.some((s) => s.id === tid)) {
      syncSlideStates();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('qalami_comments_updated', handleCommentsUpdated);
  }

  function syncSlideStates() {
    const dlSet = new Set(downloads.map((d) => d.id));
    slideRefs.forEach((ref, idx) => {
      const video = shorts[idx];
      if (!video || !ref) return;

      ref.likeBtn.className = `shorts-action-circle ${video.likedByUser ? 'is-liked' : ''}`;
      clearEl(ref.likeBtn);
      ref.likeBtn.appendChild(icon('Heart', 22, { fill: video.likedByUser ? '#ffffff' : 'none' }));
      ref.likeCountEl.textContent = formatCompactCount(video.likesCount || 0);

      const totalComments = Math.max(Number(video.commentsCount || 0), CommentService.getCommentsCount(video.id));
      ref.commentCountEl.textContent = formatCompactCount(totalComments);

      const isDl = dlSet.has(video.id);
      clearEl(ref.saveBtn);
      ref.saveBtn.appendChild(icon(isDl ? 'CheckCircle2' : 'Bookmark', 21));
      ref.saveLabelEl.textContent = isDl ? t('تم الحفظ', 'Saved') : t('حفظ', 'Save');

      const pubKey = StorageService.resolvePublisherKey(video.userId || video.author);
      const isSub = pubKey ? StorageService.isSubscribed(pubKey) : false;
      ref.subBtn.textContent = isSub ? t('مشترك ✓', 'Subscribed') : t('الاشتراك', 'Subscribe');
      ref.subBtn.style.background = isSub ? 'rgba(255,255,255,0.2)' : '#ffffff';
      ref.subBtn.style.color = isSub ? '#ffffff' : '#0f172a';
      ref.subBtn.style.border = isSub ? '1px solid rgba(255,255,255,0.35)' : '1px solid transparent';
    });
  }

  function prewarmActive() {
    const slice = shorts.slice(Math.max(0, currentIndex), Math.min(shorts.length, currentIndex + 3));
    if (slice.length > 0) prewarmVideoUrls(slice);
    slice.forEach((v) => {
      if (v && !resolvedUrls[v.id]) {
        const imm = getImmediateVideoUrl(v);
        if (imm) resolvedUrls[v.id] = imm;
        resolveVideoUrl(v).then((url) => {
          if (url && resolvedUrls[v.id] !== url) {
            resolvedUrls[v.id] = url;
            const vidEl = videoEls[shorts.findIndex((s) => s.id === v.id)];
            if (vidEl && vidEl.src !== url) vidEl.src = url;
          }
        }).catch(() => {});
      }
    });
  }

  function closeOverlays() {
    videoEls.forEach((v) => {
      if (v) {
        try { v.pause(); v.removeAttribute('src'); v.load(); } catch {}
      }
    });
    if (commentsInst) { commentsInst.destroy(); commentsInst = null; }
    if (downloadsInst) { downloadsInst.destroy(); downloadsInst = null; }
  }

  function renderTopOverlay() {
    const muteBtn = el('button', {
      type: 'button',
      className: 'shorts-top-icon-btn',
      title: isMuted ? t('تشغيل الصوت', 'Unmute') : t('كتم الصوت', 'Mute'),
      onClick: () => {
        unlockAudioNow();
        isMuted = !isMuted;
        videoEls.forEach((v) => { if (v) v.muted = isMuted; });
        clearEl(muteBtn);
        muteBtn.appendChild(icon(isMuted ? 'VolumeX' : 'Volume2', 18));
      },
    }, icon(isMuted ? 'VolumeX' : 'Volume2', 18));

    return el('div', { className: 'shorts-top-overlay' }, [
      el('div', { className: 'flex items-center gap-2' }, [
        el('span', {
          style: {
            color: '#ffffff',
            fontSize: '1.25rem',
            fontWeight: '900',
            letterSpacing: '-0.02em',
            textShadow: '0 2px 8px rgba(0,0,0,0.75)',
          },
        }, 'Shorts'),
      ]),
      el('div', { className: 'flex items-center gap-2' }, [
        muteBtn,
        el('button', {
          type: 'button',
          className: 'shorts-top-icon-btn',
          title: t(`التنزيلات (${downloads.length})`, `Downloads (${downloads.length})`),
          onClick: () => { downloadsOpen = true; render(); },
        }, [
          icon('Download', 18),
          downloads.length > 0
            ? el('span', {
                style: {
                  position: 'absolute',
                  top: '-3px',
                  insetInlineEnd: '-3px',
                  minWidth: '1rem',
                  height: '1rem',
                  borderRadius: '9999px',
                  background: '#ef4444',
                  color: '#fff',
                  fontSize: '0.6rem',
                  fontWeight: '900',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                },
              }, String(downloads.length))
            : null,
        ]),
        el('button', {
          type: 'button',
          className: 'shorts-top-icon-btn',
          style: { background: 'rgba(225, 29, 72, 0.88)', borderColor: 'rgba(255,255,255,0.28)' },
          title: t('رفع Short جديد', 'Post Short'),
          onClick: () => onOpenPublishVideo?.(),
        }, icon('Plus', 19)),
      ]),
    ]);
  }

  function renderAvatarThumb(photoUrl, name, sizePx, borderRadius) {
    const initial = Array.from(name || 'Q')[0]?.toUpperCase() || 'Q';
    if (isRealImageUrl(photoUrl)) {
      const img = el('img', {
        alt: name || '',
        referrerPolicy: 'no-referrer',
        style: {
          width: `${sizePx}px`,
          height: `${sizePx}px`,
          borderRadius,
          objectFit: 'cover',
          border: '2px solid rgba(255,255,255,0.9)',
          flexShrink: '0',
        },
      });
      setSafeImageSrc(img, photoUrl);
      return img;
    }
    return el('span', {
      style: {
        width: `${sizePx}px`,
        height: `${sizePx}px`,
        borderRadius,
        background: 'linear-gradient(135deg, #f59e0b, #ea580c)',
        color: '#020617',
        fontWeight: '900',
        fontSize: '0.85rem',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: '2px solid rgba(255,255,255,0.9)',
        flexShrink: '0',
      },
    }, initial);
  }

  function render() {
    closeOverlays();
    clearEl(root);
    videoEls.length = 0;
    slideRefs.length = 0;
    feedEl = null;

    root.appendChild(renderTopOverlay());

    if (shorts.length === 0) {
      root.appendChild(el('div', {
        className: 'flex flex-col items-center justify-center text-center p-6',
        style: { height: '100%', color: '#ffffff' },
      }, [
        icon('Film', 48),
        el('h3', { className: 'text-xl font-black mt-3 mb-2' }, t('لا توجد فيديوهات Shorts بعد', 'No Shorts yet')),
        el('p', { className: 'text-xs mb-5', style: { color: '#94a3b8' } }, t('صوّر أو ارفع أول فيديو تعليمي قصير لزملائك الآن!', 'Record or upload the first educational Short now!')),
        el('button', { type: 'button', className: 'btn btn-primary', onClick: () => onOpenPublishVideo?.() }, [icon('Camera', 16), el('span', null, t('تسجيل / رفع Short الآن', 'Record / Upload Short'))]),
      ]));
      return;
    }

    const feed = el('div', { className: 'shorts-feed-shell' });
    feedEl = feed;
    const dlSet = new Set(downloads.map((d) => d.id));

    shorts.forEach((video, idx) => {
      const srcUrl = resolvedUrls[video.id] || getImmediateVideoUrl(video);
      const isDownloaded = dlSet.has(video.id);
      const pubKey = StorageService.resolvePublisherKey(video.userId || video.author);
      const pubProfile = pubKey ? StorageService.getPublisherProfile(pubKey) : null;
      const authorName = pubProfile?.name || video.author || t('ناشر', 'Publisher');
      const authorPhoto = pubProfile?.photoURL || video.authorPhoto || video.authorPhotoURL || '';
      const isSub = pubKey ? StorageService.isSubscribed(pubKey) : false;

      const progressFill = el('div', { className: 'shorts-progress-fill' });
      const progressTrack = el('div', { className: 'shorts-progress-track' }, progressFill);

      const pauseFlash = el('div', {
        style: {
          position: 'absolute',
          inset: '0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          pointerEvents: 'none',
          opacity: '0',
          transition: 'opacity 0.2s ease',
          zIndex: '12',
        },
      }, el('div', {
        style: {
          width: '4rem',
          height: '4rem',
          borderRadius: '9999px',
          background: 'rgba(0,0,0,0.55)',
          color: '#ffffff',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        },
      }, icon('Play', 28)));

      const vidEl = el('video', {
        className: 'shorts-video-el',
        playsInline: true,
        loop: true,
        muted: isMuted,
        preload: idx === currentIndex ? 'auto' : 'metadata',
        poster: video.thumbnailUrl || '',
        onClick: () => {
          unlockAudioNow();
          if (vidEl.paused) {
            vidEl.play().catch(() => {});
            pauseFlash.style.opacity = '0';
          } else {
            vidEl.pause();
            pauseFlash.style.opacity = '1';
          }
        },
      });
      vidEl.addEventListener('timeupdate', () => {
        if (vidEl.duration > 0) {
          const pct = Math.min(100, Math.max(0, (vidEl.currentTime / vidEl.duration) * 100));
          progressFill.style.width = `${pct}%`;
        }
      });
      if (srcUrl) vidEl.src = srcUrl;
      videoEls[idx] = vidEl;

      if (idx === currentIndex) {
        setTimeout(() => {
          vidEl.muted = isMuted;
          vidEl.play().catch(() => {});
        }, 60);
      }

      const likeBtn = el('button', {
        type: 'button',
        className: `shorts-action-circle ${video.likedByUser ? 'is-liked' : ''}`,
        onClick: () => {
          const liked = VideoService.toggleLike(video.id);
          if (liked) confetti({ particleCount: 25, spread: 55, origin: { y: 0.7 } });
          syncSlideStates();
        },
      }, icon('Heart', 22, { fill: video.likedByUser ? '#ffffff' : 'none' }));
      const likeCountEl = el('span', { className: 'shorts-action-label' }, formatCompactCount(video.likesCount || 0));

      const commentCountEl = el('span', { className: 'shorts-action-label' }, formatCompactCount(Math.max(Number(video.commentsCount || 0), CommentService.getCommentsCount(video.id))));

      const saveBtn = el('button', {
        type: 'button',
        className: 'shorts-action-circle',
        onClick: async () => {
          if (dlSet.has(video.id)) {
            downloadsOpen = true;
            render();
          } else {
            await VideoDownloadService.downloadVideoOffline(video).catch(() => {});
            syncSlideStates();
          }
        },
      }, icon(isDownloaded ? 'CheckCircle2' : 'Bookmark', 21));
      const saveLabelEl = el('span', { className: 'shorts-action-label' }, isDownloaded ? t('تم الحفظ', 'Saved') : t('حفظ', 'Save'));

      const shareBtnIconWrap = el('span', null, icon(copiedId === video.id ? 'Check' : 'Share2', 21));
      const shareLabelEl = el('span', { className: 'shorts-action-label' }, copiedId === video.id ? t('تم النسخ', 'Copied') : t('مشاركة', 'Share'));

      const sideActions = el('div', { className: 'shorts-side-actions' }, [
        el('div', { className: 'shorts-action-item' }, [likeBtn, likeCountEl]),
        el('div', { className: 'shorts-action-item' }, [
          el('button', {
            type: 'button',
            className: 'shorts-action-circle',
            onClick: () => { commentsTarget = video; render(); },
          }, icon('MessageCircle', 22)),
          commentCountEl,
        ]),
        el('div', { className: 'shorts-action-item' }, [saveBtn, saveLabelEl]),
        el('div', { className: 'shorts-action-item' }, [
          el('button', {
            type: 'button',
            className: 'shorts-action-circle',
            onClick: async () => {
              try {
                await navigator.clipboard.writeText(window.location.href);
                copiedId = video.id;
                clearEl(shareBtnIconWrap);
                shareBtnIconWrap.appendChild(icon('Check', 21));
                shareLabelEl.textContent = t('تم النسخ', 'Copied');
                setTimeout(() => {
                  if (copiedId === video.id) {
                    copiedId = null;
                    clearEl(shareBtnIconWrap);
                    shareBtnIconWrap.appendChild(icon('Share2', 21));
                    shareLabelEl.textContent = t('مشاركة', 'Share');
                  }
                }, 1800);
              } catch {}
            },
          }, shareBtnIconWrap),
          shareLabelEl,
        ]),
        el('div', { className: 'shorts-action-item' }, [
          el('button', {
            type: 'button',
            className: 'shorts-action-circle',
            title: t('إعادة تشغيل', 'Replay'),
            onClick: () => {
              unlockAudioNow();
              vidEl.currentTime = 0;
              vidEl.play().catch(() => {});
              pauseFlash.style.opacity = '0';
            },
          }, icon('RotateCw', 20)),
          el('span', { className: 'shorts-action-label' }, t('إعادة', 'Replay')),
        ]),
        el('button', {
          type: 'button',
          style: { background: 'transparent', border: 'none', padding: '0', marginTop: '0.15rem' },
          title: authorName,
          onClick: () => onOpenPublisherProfile?.(video.userId || video.author),
        }, renderAvatarThumb(authorPhoto, authorName, 38, '0.65rem')),
      ]);

      const subBtn = el('button', {
        type: 'button',
        style: {
          background: isSub ? 'rgba(255,255,255,0.2)' : '#ffffff',
          color: isSub ? '#ffffff' : '#0f172a',
          border: isSub ? '1px solid rgba(255,255,255,0.35)' : '1px solid transparent',
          borderRadius: '9999px',
          padding: '0.28rem 0.85rem',
          fontSize: '0.74rem',
          fontWeight: '900',
          flexShrink: '0',
        },
        onClick: () => {
          if (pubKey) {
            StorageService.toggleSubscription(pubKey);
            syncSlideStates();
          }
        },
      }, isSub ? t('مشترك ✓', 'Subscribed') : t('الاشتراك', 'Subscribe'));

      const overlayBottom = el('div', { className: 'shorts-overlay-bottom' }, [
        el('div', { className: 'flex items-center gap-2 mb-2', style: { flexWrap: 'wrap' } }, [
          el('button', {
            type: 'button',
            className: 'flex items-center gap-2',
            style: { background: 'transparent', border: 'none', padding: '0', color: '#ffffff' },
            onClick: () => onOpenPublisherProfile?.(video.userId || video.author),
          }, [
            renderAvatarThumb(authorPhoto, authorName, 34, '9999px'),
            el('span', {
              className: 'font-black text-sm',
              style: { textShadow: '0 1px 4px rgba(0,0,0,0.85)' },
            }, `@${authorName}`),
          ]),
          subBtn,
        ]),
        el('div', {
          className: 'font-black text-sm',
          style: { lineHeight: '1.45', textShadow: '0 1px 4px rgba(0,0,0,0.9)' },
        }, video.title),
        el('div', {
          className: 'text-xs mt-1',
          style: { color: 'rgba(255,255,255,0.82)', textShadow: '0 1px 4px rgba(0,0,0,0.85)' },
        }, getGradeLabel(video.grade, getLanguage())),
      ]);

      slideRefs[idx] = {
        likeBtn,
        likeCountEl,
        commentCountEl,
        saveBtn,
        saveLabelEl,
        subBtn,
      };

      const slide = el('div', { className: 'shorts-slide' }, [
        el('div', { className: 'shorts-video-frame' }, [
          vidEl,
          pauseFlash,
          sideActions,
          overlayBottom,
          progressTrack,
        ]),
      ]);
      feed.appendChild(slide);
    });

    feed.addEventListener('scroll', () => {
      const h = feed.clientHeight || 1;
      const idx = Math.round(feed.scrollTop / h);
      if (idx !== currentIndex && idx >= 0 && idx < shorts.length) {
        if (videoEls[currentIndex]) videoEls[currentIndex].pause();
        currentIndex = idx;
        prewarmActive();
        const activeVid = videoEls[currentIndex];
        if (activeVid) {
          activeVid.muted = isMuted;
          activeVid.play().catch(() => {});
        }
      }
    });

    root.appendChild(feed);
    if (currentIndex > 0) {
      setTimeout(() => {
        if (!isDestroyed && feedEl && feedEl.clientHeight > 0) {
          feedEl.scrollTop = currentIndex * feedEl.clientHeight;
        }
      }, 0);
    }

    if (commentsTarget) {
      commentsInst = createInteractiveCommentsSection({
        targetId: commentsTarget.id,
        targetType: 'video',
        isModal: true,
        onClose: () => { commentsTarget = null; render(); },
      });
      const modal = el('div', { className: 'q-modal-backdrop' },
        el('div', { className: 'q-modal-dialog p-5' }, commentsInst.el)
      );
      modal.addEventListener('click', (e) => { if (e.target === modal) { commentsTarget = null; render(); } });
      root.appendChild(modal);
    }

    if (downloadsOpen) {
      downloadsInst = createVideoDownloadsModal({ onClose: () => { downloadsOpen = false; render(); } });
      root.appendChild(downloadsInst.el);
    }
  }

  prewarmActive();
  render();
  isMounted = true;

  return {
    el: root,
    destroy() {
      isDestroyed = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener('qalami_comments_updated', handleCommentsUpdated);
      }
      unsubVideos?.();
      unsubStorage?.();
      unsubDl?.();
      closeOverlays();
      clearEl(root);
    },
  };
}
