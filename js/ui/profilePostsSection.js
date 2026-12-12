import { el, clearEl, createAvatarEl, setSafeImageSrc, setSafeMediaSrc, formatRelativeDate, getLanguage, t } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { StorageService } from '../services/storage.js';
import { PostService, resolvePostAudioUrl, BUILTIN_MUSIC_TRACKS, getBuiltInTrackPlayableUrl } from '../services/postService.js';
import { auth, compressDataUrlForCloud, isRealImageUrl } from '../services/firebase.js';
import { createInteractiveCommentsSection } from './interactiveCommentsSection.js';

function createPostAudioPlayer(post) {
  const box = el('div', { className: 'q-panel p-3 flex items-center gap-3', style: { background: 'var(--bg-surface)' } });
  let isPlaying = false;
  let isMuted = false;
  let audioEl = null;
  let loadedUrl = '';

  const playBtn = el('button', { type: 'button', className: 'btn btn-indigo btn-icon' }, icon('Play', 16));
  const titleEl = el('div', { className: 'text-xs font-black truncate' }, post.audioTitle || t('مقطع صوتي', 'Audio Track'));
  const artistEl = el('div', { className: 'text-xs text-muted truncate' }, post.audioArtist || post.authorName || '');
  const progressInput = el('input', { type: 'range', min: '0', max: '100', value: '0', style: { width: '100%', accentColor: '#6366f1' } });
  const muteBtn = el('button', { type: 'button', className: 'btn btn-ghost btn-icon' }, icon('Volume2', 15));

  const onOtherAudioPlay = (ev) => {
    if (ev.detail !== post.id && audioEl && isPlaying) {
      audioEl.pause();
      isPlaying = false;
      updateBtn();
    }
  };
  window.addEventListener('qalami_post_audio_play', onOtherAudioPlay);

  function updateBtn() {
    clearEl(playBtn);
    playBtn.appendChild(icon(isPlaying ? 'Pause' : 'Play', 16));
    clearEl(muteBtn);
    muteBtn.appendChild(icon(isMuted ? 'VolumeX' : 'Volume2', 15));
  }

  async function ensureAudio() {
    if (!loadedUrl) {
      loadedUrl = await resolvePostAudioUrl(post).catch(() => '');
      if (loadedUrl && audioEl) setSafeMediaSrc(audioEl, loadedUrl);
    }
    return Boolean(loadedUrl);
  }

  audioEl = el('audio', { preload: 'metadata' });
  audioEl.addEventListener('timeupdate', () => {
    if (audioEl.duration && !Number.isNaN(audioEl.duration)) {
      progressInput.value = String(Math.round((audioEl.currentTime / audioEl.duration) * 100));
    }
  });
  audioEl.addEventListener('ended', () => {
    isPlaying = false;
    progressInput.value = '0';
    updateBtn();
  });

  playBtn.addEventListener('click', async () => {
    const ok = await ensureAudio();
    if (!ok) return;
    if (isPlaying) {
      audioEl.pause();
      isPlaying = false;
    } else {
      window.dispatchEvent(new CustomEvent('qalami_post_audio_play', { detail: post.id }));
      try {
        await audioEl.play();
        isPlaying = true;
      } catch {
        isPlaying = false;
      }
    }
    updateBtn();
  });

  progressInput.addEventListener('input', () => {
    if (audioEl.duration && !Number.isNaN(audioEl.duration)) {
      audioEl.currentTime = (Number(progressInput.value) / 100) * audioEl.duration;
    }
  });

  muteBtn.addEventListener('click', () => {
    isMuted = !isMuted;
    audioEl.muted = isMuted;
    updateBtn();
  });

  box.appendChild(playBtn);
  box.appendChild(el('div', { className: 'flex-1 flex flex-col gap-1' }, [titleEl, artistEl, progressInput]));
  box.appendChild(muteBtn);
  box.appendChild(audioEl);

  return {
    el: box,
    destroy() {
      window.removeEventListener('qalami_post_audio_play', onOtherAudioPlay);
      if (audioEl) { audioEl.pause(); audioEl.src = ''; }
    },
  };
}

export function createProfilePostsSection({ publisherKeys = [], onOpenProfile } = {}) {
  let posts = [];
  let expandedCommentsIds = new Set();
  let editingPost = null;
  let editContent = '';
  let lightboxUrl = '';
  let copiedPostId = null;
  let copyTimer = null;
  let isDestroyed = false;

  const root = el('div', { className: 'flex flex-col gap-4' });
  let players = [];
  let commentSections = [];

  function refreshPosts() {
    posts = PostService.getPostsByAuthor(publisherKeys);
  }
  refreshPosts();

  const unsub = PostService.subscribe(() => {
    refreshPosts();
    render();
  });

  function cleanupChildren() {
    players.forEach((p) => p.destroy?.());
    players = [];
    commentSections.forEach((c) => c.destroy?.());
    commentSections = [];
  }

  function render() {
    cleanupChildren();
    clearEl(root);
    const lang = getLanguage();
    const uid = auth.currentUser?.uid;

    if (posts.length === 0) {
      root.appendChild(el('div', { className: 'q-panel p-6 text-center text-muted text-sm font-bold' }, t('لا توجد منشورات على هذه الصفحة بعد.', 'No posts on this page yet.')));
    } else {
      posts.forEach((post) => {
        const isOwner = Boolean(uid && post.userId === uid);
        const hasStyledBg = (post.bgStyle && post.bgStyle !== 'default') || isRealImageUrl(post.bgImageUrl);
        const contentBoxStyle = isRealImageUrl(post.bgImageUrl)
          ? {
              backgroundImage: `linear-gradient(rgba(2,6,23,0.42), rgba(2,6,23,0.52)), url("${post.bgImageUrl}")`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
              color: '#ffffff',
              padding: '1.5rem 1.25rem',
              borderRadius: '1rem',
              textAlign: 'center',
              fontSize: '1.05rem',
              fontWeight: '900',
            }
          : hasStyledBg
          ? {
              background: post.bgStyle,
              color: '#ffffff',
              padding: '1.5rem 1.25rem',
              borderRadius: '1rem',
              textAlign: 'center',
              fontSize: '1.05rem',
              fontWeight: '900',
            }
          : { lineHeight: '1.75', whiteSpace: 'pre-wrap' };

        let audioPlayerInst = null;
        if (post.audioUrl) {
          audioPlayerInst = createPostAudioPlayer(post);
          players.push(audioPlayerInst);
        }

        let commentInst = null;
        if (expandedCommentsIds.has(post.id)) {
          commentInst = createInteractiveCommentsSection({
            targetType: 'post',
            targetId: post.id,
            targetOwnerId: post.userId,
            onCountChange: (count) => PostService.syncCommentsCount(post.id, count),
            onAuthorClick: onOpenProfile,
          });
          commentSections.push(commentInst);
        }

        const card = el('article', { className: 'q-panel p-4 flex flex-col gap-3' }, [
          el('div', { className: 'flex items-center justify-between gap-2' }, [
            el('div', {
              className: 'flex items-center gap-2',
              style: { cursor: 'pointer' },
              onClick: () => onOpenProfile?.(post.userId || post.authorName),
            }, [
              createAvatarEl({ photoURL: post.authorPhoto, name: post.authorName, sizePx: 38 }),
              el('div', null, [
                el('div', { className: 'text-sm font-black' }, post.authorName || t('طالب', 'Student')),
                el('div', { className: 'text-xs text-muted' }, formatRelativeDate(post.createdAt, lang)),
              ]),
            ]),
            isOwner ? el('div', { className: 'flex items-center gap-1' }, [
              el('button', {
                type: 'button',
                className: 'btn btn-ghost btn-icon',
                title: t('تعديل', 'Edit'),
                onClick: () => { editingPost = post; editContent = post.content || ''; render(); },
              }, icon('Edit3', 15)),
            ]) : null,
          ]),

          post.content ? el('div', { style: contentBoxStyle }, post.content) : null,

          isRealImageUrl(post.imageUrl) ? (() => {
            const im = el('img', {
              alt: 'Post image',
              style: { width: '100%', maxHeight: '22rem', objectFit: 'cover', borderRadius: '0.9rem', cursor: 'zoom-in' },
              onClick: () => { lightboxUrl = post.imageUrl; render(); },
            });
            setSafeImageSrc(im, post.imageUrl);
            return im;
          })() : null,

          audioPlayerInst ? audioPlayerInst.el : null,

          el('div', {
            className: 'flex flex-wrap items-center justify-between gap-2',
            style: { borderTop: '1px solid var(--border-subtle)', paddingTop: '0.6rem' },
          }, [
            el('div', { className: 'flex items-center gap-2' }, [
              el('button', {
                type: 'button',
                className: `btn btn-sm ${post.likedByUser ? 'btn-soft-rose' : 'btn-outline'}`,
                onClick: () => PostService.toggleLike(post.id),
              }, [
                icon('Heart', 15, { fill: post.likedByUser ? 'currentColor' : 'none' }),
                el('span', null, String(post.likesCount || 0)),
              ]),
              el('button', {
                type: 'button',
                className: `btn btn-sm ${expandedCommentsIds.has(post.id) ? 'btn-soft-amber' : 'btn-outline'}`,
                onClick: () => {
                  if (expandedCommentsIds.has(post.id)) expandedCommentsIds.delete(post.id);
                  else expandedCommentsIds.add(post.id);
                  render();
                },
              }, [icon('MessageCircle', 15), el('span', null, String(post.commentsCount || 0))]),
            ]),
            el('button', {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              onClick: () => {
                const url = `${window.location.origin}/?publisher=${encodeURIComponent(post.userId || post.authorName)}`;
                navigator.clipboard?.writeText(url).catch(() => {});
                copiedPostId = post.id;
                render();
                if (copyTimer) clearTimeout(copyTimer);
                copyTimer = setTimeout(() => {
                  copyTimer = null;
                  if (isDestroyed) return;
                  copiedPostId = null;
                  render();
                }, 1800);
              },
            }, [icon(copiedPostId === post.id ? 'Check' : 'Share2', 14), el('span', null, copiedPostId === post.id ? t('تم النسخ', 'Copied') : t('مشاركة', 'Share'))]),
          ]),

          commentInst ? el('div', { className: 'mt-2' }, commentInst.el) : null,
        ]);

        root.appendChild(card);
      });
    }

    if (editingPost) {
      const editModal = el('div', {
        className: 'q-modal-backdrop',
        style: { zIndex: '115' },
        onClick: (e) => { if (e.target === editModal) { editingPost = null; render(); } },
      }, [
        el('div', { className: 'q-modal-dialog modal-sm' }, [
          el('div', { className: 'q-modal-header' }, [
            el('h3', { className: 'text-sm font-black', style: { margin: 0 } }, t('تعديل المنشور', 'Edit Post')),
            el('button', { type: 'button', className: 'btn btn-outline btn-icon', onClick: () => { editingPost = null; render(); } }, icon('X', 16)),
          ]),
          el('div', { className: 'q-modal-body' }, [
            el('textarea', {
              className: 'q-textarea',
              rows: '4',
              value: editContent,
              onInput: (e) => { editContent = e.target.value; },
            }),
          ]),
          el('div', { className: 'q-modal-footer' }, [
            el('button', { type: 'button', className: 'btn btn-outline', onClick: () => { editingPost = null; render(); } }, t('إلغاء', 'Cancel')),
            el('button', {
              type: 'button',
              className: 'btn btn-primary',
              onClick: async () => {
                await PostService.updatePost(editingPost.id, { content: editContent });
                editingPost = null;
                render();
              },
            }, t('حفظ التعديل', 'Save')),
          ]),
        ]),
      ]);
      root.appendChild(editModal);
    }

    if (lightboxUrl) {
      const lb = el('div', {
        className: 'q-modal-backdrop',
        style: { zIndex: '125' },
        onClick: () => { lightboxUrl = ''; render(); },
      }, [
        (() => {
          const im = el('img', { alt: 'Preview', style: { maxWidth: '92vw', maxHeight: '88vh', borderRadius: '1rem', objectFit: 'contain' } });
          setSafeImageSrc(im, lightboxUrl);
          return im;
        })(),
      ]);
      root.appendChild(lb);
    }
  }

  render();

  return {
    el: root,
    update(next = {}) {
      if (Array.isArray(next.publisherKeys)) publisherKeys = next.publisherKeys;
      refreshPosts();
      render();
    },
    destroy() {
      isDestroyed = true;
      if (copyTimer) {
        clearTimeout(copyTimer);
        copyTimer = null;
      }
      unsub();
      cleanupChildren();
      clearEl(root);
    },
  };
}

const BG_PRESETS = [
  { id: 'none', nameAr: 'بدون خلفية', nameEn: 'No BG', css: '' },
  { id: 'amber', nameAr: 'كهرماني دافئ', nameEn: 'Warm Amber', css: 'linear-gradient(135deg, #f59e0b, #ea580c)' },
  { id: 'indigo', nameAr: 'سماوي عميق', nameEn: 'Deep Indigo', css: 'linear-gradient(135deg, #6366f1, #4338ca)' },
  { id: 'emerald', nameAr: 'زمردي هادئ', nameEn: 'Calm Emerald', css: 'linear-gradient(135deg, #10b981, #047857)' },
  { id: 'rose', nameAr: 'وردي مشرق', nameEn: 'Bright Rose', css: 'linear-gradient(135deg, #f43f5e, #be123c)' },
  { id: 'night', nameAr: 'ليلي فاخر', nameEn: 'Luxury Night', css: 'linear-gradient(135deg, #0f172a, #312e81)' },
];

export function createPostComposerCard({ onPostCreated, onCancel, compact = false } = {}) {
  const activeProfile = StorageService.getActiveProfile();

  let text = '';
  let bgPreset = '';
  let customBgColor = '#1e293b';
  let useCustomColor = false;
  let bgImageUrl = '';
  let attachedImageUrl = '';
  let audioMode = 'none';
  let selectedBuiltinId = BUILTIN_MUSIC_TRACKS[0].id;
  let audioUrlInput = '';
  let audioTitleInput = '';
  let audioFile = null;
  let audioPreviewUrl = '';
  let isPosting = false;
  let errorMsg = '';

  const root = el('div', { className: compact ? 'flex flex-col gap-3' : 'q-panel p-4 flex flex-col gap-3' });

  function readAndCompressImage(file, maxW = 900) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = async () => {
        const raw = String(reader.result || '');
        const compressed = await compressDataUrlForCloud(raw, maxW, 0.78).catch(() => raw);
        resolve(compressed || raw);
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
  }

  async function handleSubmit() {
    if (!text.trim() && !attachedImageUrl && audioMode === 'none') {
      errorMsg = t('اكتب منشوراً أو أضف صورة أو صوتاً على الأقل', 'Write some text or attach media first');
      render();
      return;
    }
    isPosting = true;
    errorMsg = '';
    render();

    try {
      const lang = getLanguage();
      let audioData = {};
      if (audioMode === 'upload' && audioFile) {
        audioData = {
          audioFile: audioFile,
          audioTitle: audioTitleInput.trim() || audioFile.name.replace(/\.[^/.]+$/, ''),
          audioArtist: activeProfile.name,
        };
      } else if (audioMode === 'builtin') {
        const track = BUILTIN_MUSIC_TRACKS.find((tr) => tr.id === selectedBuiltinId) || BUILTIN_MUSIC_TRACKS[0];
        audioData = {
          audioUrl: `builtin:${track.id}`,
          audioTitle: lang === 'ar' ? track.titleAr : track.titleEn,
          audioArtist: lang === 'ar' ? track.artistAr : track.artistEn,
        };
      } else if (audioMode === 'url' && audioUrlInput.trim()) {
        audioData = {
          audioUrl: audioUrlInput.trim(),
          audioTitle: audioTitleInput.trim() || t('مقطع صوتي', 'Audio Clip'),
          audioArtist: activeProfile.name,
        };
      }

      const finalBgColor = useCustomColor ? customBgColor : bgPreset;
      const uid = auth.currentUser?.uid || activeProfile.id || 'guest_user';
      const authorName = (auth.currentUser && activeProfile.id === uid ? activeProfile.name : '') || auth.currentUser?.displayName || activeProfile.name || 'طالب';

      const created = await PostService.createPost({
        userId: uid,
        authorName,
        authorPhoto: activeProfile.photoURL || auth.currentUser?.photoURL || '',
        authorRole: activeProfile.role || 'student',
        content: text.trim(),
        bgStyle: finalBgColor || 'default',
        bgImageUrl: bgImageUrl || '',
        imageDataUrl: attachedImageUrl || '',
        ...audioData,
      });

      text = '';
      bgPreset = '';
      useCustomColor = false;
      bgImageUrl = '';
      attachedImageUrl = '';
      audioMode = 'none';
      audioFile = null;
      if (audioPreviewUrl) { try { URL.revokeObjectURL(audioPreviewUrl); } catch {} audioPreviewUrl = ''; }
      isPosting = false;
      render();
      onPostCreated?.(created);
    } catch {
      errorMsg = t('تعذر نشر المنشور الآن', 'Could not publish post');
      isPosting = false;
      render();
    }
  }

  function render() {
    clearEl(root);
    const lang = getLanguage();

    const imgInput = el('input', {
      type: 'file',
      accept: 'image/*',
      style: { display: 'none' },
      onChange: async (e) => {
        const f = e.target.files?.[0];
        if (f) { attachedImageUrl = await readAndCompressImage(f, 900); render(); }
        e.target.value = '';
      },
    });

    const bgImgInput = el('input', {
      type: 'file',
      accept: 'image/*',
      style: { display: 'none' },
      onChange: async (e) => {
        const f = e.target.files?.[0];
        if (f) { bgImageUrl = await readAndCompressImage(f, 800); bgPreset = ''; useCustomColor = false; render(); }
        e.target.value = '';
      },
    });

    const audioInput = el('input', {
      type: 'file',
      accept: 'audio/*',
      style: { display: 'none' },
      onChange: (e) => {
        const f = e.target.files?.[0];
        if (f) {
          audioFile = f;
          if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
          audioPreviewUrl = URL.createObjectURL(f);
          audioMode = 'upload';
          if (!audioTitleInput) audioTitleInput = f.name.replace(/\.[^/.]+$/, '');
          render();
        }
        e.target.value = '';
      },
    });

    const activeBgStyle = bgImageUrl
      ? { backgroundImage: `url("${bgImageUrl}")`, backgroundSize: 'cover', backgroundPosition: 'center', color: '#ffffff' }
      : useCustomColor
      ? { background: customBgColor, color: '#ffffff' }
      : bgPreset
      ? { background: bgPreset, color: '#ffffff' }
      : {};

    const cardBox = el('div', {
      className: 'rounded-2xl border p-3 flex flex-col gap-2',
      style: { ...activeBgStyle, transition: 'background 0.2s' },
    }, [
      el('textarea', {
        className: 'q-textarea',
        rows: '3',
        value: text,
        placeholder: t('شارك فكرة، ملخص، أو سؤال مع أصدقائك على صفحتك... ✍️', 'Share a thought, summary, or question on your profile... ✍️'),
        style: activeBgStyle.background || activeBgStyle.backgroundImage
          ? { background: 'rgba(2, 6, 23, 0.38)', color: '#ffffff', borderColor: 'rgba(255,255,255,0.28)' }
          : undefined,
        onInput: (e) => { text = e.target.value; },
      }),
      isRealImageUrl(attachedImageUrl) ? el('div', { style: { position: 'relative' } }, [
        (() => {
          const im = el('img', { alt: 'Post Image', style: { maxHeight: '13rem', width: '100%', objectFit: 'cover', borderRadius: '0.85rem' } });
          setSafeImageSrc(im, attachedImageUrl);
          return im;
        })(),
        el('button', {
          type: 'button',
          className: 'btn btn-rose btn-icon',
          style: { position: 'absolute', top: '0.4rem', insetInlineEnd: '0.4rem' },
          onClick: () => { attachedImageUrl = ''; render(); },
        }, icon('X', 14)),
      ]) : null,
    ]);

    root.appendChild(imgInput);
    root.appendChild(bgImgInput);
    root.appendChild(audioInput);
    if (errorMsg) root.appendChild(el('div', { className: 'btn-soft-rose p-2 rounded-xl text-xs font-black' }, errorMsg));
    root.appendChild(cardBox);

    const bgRow = el('div', { className: 'flex flex-wrap items-center gap-1-5' }, [
      el('span', { className: 'text-xs font-black text-muted flex items-center gap-1' }, [icon('Palette', 14), el('span', null, t('خلفية:', 'BG:'))]),
      ...BG_PRESETS.map((p) =>
        el('button', {
          type: 'button',
          className: `btn btn-sm ${!useCustomColor && !bgImageUrl && bgPreset === p.css ? 'btn-primary' : 'btn-outline'}`,
          style: p.css ? { background: p.css, color: '#fff', border: 'none' } : undefined,
          onClick: () => { bgPreset = p.css; useCustomColor = false; bgImageUrl = ''; render(); },
        }, lang === 'ar' ? p.nameAr : p.nameEn)
      ),
      el('label', { className: 'btn btn-outline btn-sm', style: { cursor: 'pointer' } }, [
        el('input', {
          type: 'color',
          value: customBgColor,
          style: { width: '1.1rem', height: '1.1rem', border: 'none', padding: 0, background: 'transparent' },
          onInput: (e) => { customBgColor = e.target.value; useCustomColor = true; bgImageUrl = ''; render(); },
        }),
        el('span', null, t('لون مخصص', 'Color')),
      ]),
      el('button', {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        onClick: () => bgImgInput.click(),
      }, [icon('Image', 14), el('span', null, t('صورة خلفية', 'BG Photo'))]),
    ]);
    root.appendChild(bgRow);

    root.appendChild(el('div', { className: 'flex flex-wrap items-center gap-2' }, [
      el('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => imgInput.click() }, [
        icon('ImagePlus', 15), el('span', null, t('إرفاق صورة', 'Photo')),
      ]),
      el('button', {
        type: 'button',
        className: `btn btn-sm ${audioMode === 'builtin' ? 'btn-indigo' : 'btn-outline'}`,
        onClick: () => { audioMode = audioMode === 'builtin' ? 'none' : 'builtin'; render(); },
      }, [icon('Disc3', 15), el('span', null, t('ألحان هادئة 🎵', 'Study Music 🎵'))]),
      el('button', {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        onClick: () => audioInput.click(),
      }, [icon('Music', 15), el('span', null, t('رفع صوت/أغنية', 'Upload Audio'))]),
      el('button', {
        type: 'button',
        className: `btn btn-sm ${audioMode === 'url' ? 'btn-indigo' : 'btn-outline'}`,
        onClick: () => { audioMode = audioMode === 'url' ? 'none' : 'url'; render(); },
      }, [icon('Link', 15), el('span', null, t('رابط صوت', 'Audio URL'))]),
    ]));

    if (audioMode === 'builtin') {
      const builtinUrl = getBuiltInTrackPlayableUrl(selectedBuiltinId);
      root.appendChild(el('div', { className: 'q-panel p-3 flex flex-col gap-2', style: { background: 'var(--bg-surface)' } }, [
        el('div', { className: 'flex flex-wrap gap-1-5' }, BUILTIN_MUSIC_TRACKS.map((tr) =>
          el('button', {
            type: 'button',
            className: `btn btn-sm ${selectedBuiltinId === tr.id ? 'btn-indigo' : 'btn-outline'}`,
            onClick: () => { selectedBuiltinId = tr.id; render(); },
          }, lang === 'ar' ? tr.titleAr : tr.titleEn)
        )),
        builtinUrl ? el('audio', { src: builtinUrl, controls: true, style: { width: '100%', height: '2.2rem' } }) : null,
      ]));
    } else if (audioMode === 'upload' && audioPreviewUrl) {
      root.appendChild(el('div', { className: 'q-panel p-3 flex flex-col gap-2', style: { background: 'var(--bg-surface)' } }, [
        el('input', {
          type: 'text',
          className: 'q-input',
          value: audioTitleInput,
          placeholder: t('اسم المقطع الصوتي...', 'Track title...'),
          onInput: (e) => { audioTitleInput = e.target.value; },
        }),
        el('audio', { src: audioPreviewUrl, controls: true, style: { width: '100%', height: '2.2rem' } }),
      ]));
    } else if (audioMode === 'url') {
      root.appendChild(el('div', { className: 'grid-2' }, [
        el('input', {
          type: 'url',
          className: 'q-input',
          dir: 'ltr',
          value: audioUrlInput,
          placeholder: 'https://example.com/audio.mp3',
          onInput: (e) => { audioUrlInput = e.target.value; },
        }),
        el('input', {
          type: 'text',
          className: 'q-input',
          value: audioTitleInput,
          placeholder: t('اسم المقطع الصوتي', 'Track title'),
          onInput: (e) => { audioTitleInput = e.target.value; },
        }),
      ]));
    }

    root.appendChild(el('div', { className: 'flex items-center justify-between gap-2' }, [
      onCancel ? el('button', { type: 'button', className: 'btn btn-outline', onClick: onCancel }, t('إلغاء', 'Cancel')) : el('span'),
      el('button', {
        type: 'button',
        className: 'btn btn-indigo',
        disabled: isPosting,
        onClick: handleSubmit,
      }, [icon('Send', 15), el('span', null, isPosting ? t('جاري النشر...', 'Posting...') : t('نشر المنشور ✨', 'Publish Post ✨'))]),
    ]));
  }

  render();

  return {
    el: root,
    destroy() {
      if (audioPreviewUrl) { try { URL.revokeObjectURL(audioPreviewUrl); } catch {} }
      clearEl(root);
    },
  };
}

export function createPublishPostModal({ onClose, onPublished } = {}) {
  const backdrop = el('div', {
    className: 'q-modal-backdrop anim-fade-in',
    onClick: (e) => { if (e.target === backdrop) onClose?.(); },
  });

  const composer = createPostComposerCard({
    compact: true,
    onCancel: () => onClose?.(),
    onPostCreated: (post) => {
      onPublished?.(post);
      onClose?.();
    },
  });

  backdrop.appendChild(
    el('div', { className: 'q-modal-dialog modal-lg' }, [
      el('div', { className: 'q-modal-header' }, [
        el('div', { className: 'flex items-center gap-2' }, [
          el('div', { className: 'q-brand-logo', style: { background: 'linear-gradient(135deg, #6366f1, #7c3aed)', color: '#fff' } }, icon('MessageSquarePlus', 18)),
          el('h2', { className: 'text-base font-black', style: { margin: 0 } }, t('نشر منشور جديد على صفحتي ✍️', 'Publish New Profile Post ✍️')),
        ]),
        el('button', { type: 'button', className: 'btn btn-outline btn-icon', onClick: () => onClose?.() }, icon('X', 18)),
      ]),
      el('div', { className: 'q-modal-body' }, composer.el),
    ])
  );

  return {
    el: backdrop,
    destroy() {
      composer.destroy?.();
      clearEl(backdrop);
    },
  };
}
