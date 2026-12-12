import confetti from 'canvas-confetti';
import { el, clearEl, setSafeImageSrc, getLanguage, t } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { CommentService } from '../services/commentService.js';
import { StorageService } from '../services/storage.js';
import { auth, isRealImageUrl } from '../services/firebase.js';

const QUICK_EMOJIS_AR = ['❓ سؤال', '💡 فكرة', '👍 فهمت', '👏 شكراً', '🌟 ممتاز', '✏️ ملاحظة'];
const QUICK_EMOJIS_EN = ['❓ Question', '💡 Idea', '👍 Got it', '👏 Thanks', '🌟 Great', '✏️ Note'];

function formatTimeAgo(isoDate, lang) {
  try {
    const diffMs = Date.now() - new Date(isoDate).getTime();
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return lang === 'en' ? 'Just now' : 'الآن';
    if (mins < 60) return lang === 'en' ? `${mins}m ago` : `منذ ${mins} د`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return lang === 'en' ? `${hrs}h ago` : `منذ ${hrs} س`;
    const days = Math.floor(hrs / 24);
    return lang === 'en' ? `${days}d ago` : `منذ ${days} ي`;
  } catch {
    return '';
  }
}

export function createInteractiveCommentsSection({ targetId, targetType = 'video', isModal = false, onClose } = {}) {
  let comments = [];
  let newText = '';
  let isSubmitting = false;
  let isDestroyed = false;

  const container = el('div', {
    className: 'flex flex-col h-full',
    style: { height: '100%', minHeight: '0' },
  });

  const unsubscribe = targetId
    ? CommentService.subscribeToComments(targetId, (items) => {
        if (isDestroyed) return;
        comments = Array.isArray(items) ? items : [];
        render();
      })
    : () => {};

  function render() {
    clearEl(container);
    const lang = getLanguage();
    const activeProfile = StorageService.getActiveProfile();
    const currentUid = auth.currentUser?.uid || activeProfile.id;
    const quickEmojis = lang === 'en' ? QUICK_EMOJIS_EN : QUICK_EMOJIS_AR;

    // Header
    const header = el('div', {
      className: 'flex items-center justify-between pb-3 mb-3',
      style: { borderBottom: '1px solid var(--border-color)', flexShrink: '0' },
    }, [
      el('div', { className: 'flex items-center gap-2' }, [
        el('div', {
          style: {
            width: '2rem',
            height: '2rem',
            borderRadius: '0.65rem',
            background: 'rgba(245,158,11,0.16)',
            color: '#d97706',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          },
        }, icon('MessageCircle', 16)),
        el('div', null, [
          el('div', { className: 'flex items-center gap-2 font-black text-sm' }, [
            el('span', null, t('استفسارات وأسئلة الطلاب', 'Student Questions & Comments')),
            el('span', { className: 'q-badge badge-amber' }, String(comments.length)),
          ]),
          el('div', { className: 'text-xs text-muted' }, targetType === 'video'
            ? t('اطرح سؤالك أو استفسارك حول هذا الدرس', 'Ask a question or comment about this lesson')
            : t('استفسارات وملاحظات الطلاب', 'Student questions and notes')),
        ]),
      ]),
      isModal && onClose
        ? el('button', { type: 'button', className: 'btn btn-ghost btn-icon', onClick: () => onClose() }, icon('X', 18))
        : null,
    ]);
    container.appendChild(header);

    // List
    const listWrap = el('div', {
      className: 'flex flex-col gap-3 flex-1',
      style: { overflowY: 'auto', minHeight: '10rem', maxHeight: '22rem', paddingInlineEnd: '0.25rem' },
    });

    if (comments.length === 0) {
      listWrap.appendChild(el('div', { className: 'text-center text-xs text-muted py-6' }, t(
        'لا توجد تعليقات حتى الآن. كن أول من يكتب استفساراً أو فكرة مفيدة!',
        'No comments yet. Be the first to ask a question or share a helpful note!'
      )));
    } else {
      for (const c of comments) {
        const isMine = c.userId === currentUid || c.userId === auth.currentUser?.uid;
        const avatar = isRealImageUrl(c.userPhotoURL)
          ? setSafeImageSrc(el('img', { alt: c.userName, className: 'q-avatar', style: { width: '1.85rem', height: '1.85rem' } }), c.userPhotoURL)
          : el('span', { className: 'q-avatar', style: { width: '1.85rem', height: '1.85rem', fontSize: '0.72rem' } }, (c.userName || 'ط')[0]);

        const card = el('div', {
          className: 'p-3 rounded-2xl border flex flex-col gap-2',
          style: { background: 'var(--bg-surface)' },
        }, [
          el('div', { className: 'flex items-center justify-between gap-2' }, [
            el('div', { className: 'flex items-center gap-2' }, [
              avatar,
              el('div', null, [
                el('div', { className: 'flex items-center gap-1' }, [
                  el('span', { className: 'text-xs font-black' }, c.userName),
                  c.role === 'teacher' ? el('span', { className: 'q-badge badge-blue', style: { fontSize: '0.62rem' } }, t('👨‍🏫 معلم', '👨‍🏫 Teacher')) : null,
                  isMine ? el('span', { className: 'q-badge badge-amber', style: { fontSize: '0.62rem' } }, t('أنت', 'You')) : null,
                ]),
                el('div', { className: 'flex items-center gap-1 text-muted', style: { fontSize: '0.65rem' } }, [
                  icon('Clock', 10),
                  el('span', null, formatTimeAgo(c.createdAt, lang)),
                ]),
              ]),
            ]),
            el('div', { className: 'flex items-center gap-1' }, [
              el('button', {
                type: 'button',
                className: `btn btn-sm ${c.likedByUser ? 'btn-soft-rose' : 'btn-outline'}`,
                style: { padding: '0.25rem 0.55rem' },
                onClick: async () => {
                  const liked = await CommentService.toggleLikeComment(c.id, targetId);
                  if (liked) confetti({ particleCount: 18, spread: 40, origin: { y: 0.7 } });
                },
              }, [
                icon('Heart', 13, { fill: c.likedByUser ? 'currentColor' : 'none' }),
                el('span', null, String(c.likesCount || 0)),
              ]),
            ]),
          ]),
          el('p', { className: 'text-xs', style: { margin: 0, lineHeight: '1.6', whiteSpace: 'pre-wrap' } }, c.content),
        ]);
        listWrap.appendChild(card);
      }
    }
    container.appendChild(listWrap);

    // Input form
    const inputEl = el('input', {
      type: 'text',
      className: 'q-input flex-1',
      value: newText,
      placeholder: t('اكتب استفسارك أو سؤالك هنا...', 'Write your question or comment here...'),
      onInput: (e) => { newText = e.target.value; },
    });

    const form = el('form', {
      className: 'flex flex-col gap-2 pt-3 mt-2',
      style: { borderTop: '1px solid var(--border-color)', flexShrink: '0' },
      onSubmit: async (e) => {
        e.preventDefault();
        if (!newText.trim() || isSubmitting) return;
        isSubmitting = true;
        render();
        try {
          const freshProfile = StorageService.getActiveProfile();
          const freshUser = auth.currentUser;
          const isMatching = Boolean(freshUser?.uid && freshProfile.id === freshUser.uid);
          await CommentService.addComment({
            targetId,
            targetType,
            content: newText.trim(),
            role: (isMatching ? freshProfile.role : activeProfile.role) || 'student',
            userName: (isMatching ? freshProfile.name : '') || freshUser?.displayName || activeProfile.name || t('طالب مجتهد', 'Student'),
            userPhotoURL: (isMatching ? freshProfile.photoURL : '') || freshUser?.photoURL || activeProfile.photoURL || undefined,
          });
          newText = '';
          confetti({ particleCount: 25, spread: 50, origin: { y: 0.8 } });
        } finally {
          isSubmitting = false;
          if (!isDestroyed) render();
        }
      },
    }, [
      el('div', { className: 'flex flex-wrap gap-1' }, quickEmojis.map((em) =>
        el('button', {
          type: 'button',
          className: 'btn btn-outline btn-sm',
          style: { fontSize: '0.68rem', padding: '0.2rem 0.5rem' },
          onClick: () => {
            newText = newText ? `${newText} ${em}` : em;
            inputEl.value = newText;
            inputEl.focus();
          },
        }, em)
      )),
      el('div', { className: 'flex items-center gap-2' }, [
        inputEl,
        el('button', {
          type: 'submit',
          className: 'btn btn-primary',
          disabled: isSubmitting,
        }, [icon('Send', 16), el('span', null, t('إرسال', 'Send'))]),
      ]),
    ]);

    container.appendChild(form);
  }

  render();

  return {
    el: container,
    destroy() {
      isDestroyed = true;
      unsubscribe?.();
      clearEl(container);
    },
  };
}
