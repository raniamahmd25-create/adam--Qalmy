import confetti from 'canvas-confetti';
import { el, clearEl, setSafeImageSrc, getLanguage, t, getGradeLabel, getSubjectInfo } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { StorageService } from '../services/storage.js';
import { saveDocumentToFirestore, isRealImageUrl } from '../services/firebase.js';
import { createInteractiveCommentsSection } from './interactiveCommentsSection.js';

export function createDocumentCommentsModal({ document: initialDoc, currentUser, onClose, onDocumentUpdated } = {}) {
  let doc = initialDoc;
  let rating = 5;
  let commentText = '';
  let authorName = '';
  let isSubmitting = false;
  let successMsg = null;
  let errorMsg = null;

  const latest = StorageService.getActiveProfile();
  const isMatching = Boolean(currentUser?.uid && latest.id === currentUser.uid);
  authorName =
    (isMatching ? latest.name : '') ||
    currentUser?.displayName ||
    (!currentUser ? latest.name : '') ||
    t('طالب متميز', 'Outstanding Student');

  const backdrop = el('div', { className: 'q-modal-backdrop' });
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) onClose?.();
  });

  let interactiveInst = null;

  const unsubscribe = StorageService.subscribe((updatedDocs) => {
    const fresh = updatedDocs.find((d) => d.id === doc?.id);
    if (fresh) {
      doc = fresh;
      render();
    }
  });

  const handleCommentsUpdated = (ev) => {
    if (!ev?.detail?.targetId || ev.detail.targetId === doc?.id) {
      render();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('qalami_comments_updated', handleCommentsUpdated);
  }

  function render() {
    if (interactiveInst) { interactiveInst.destroy?.(); interactiveInst = null; }
    clearEl(backdrop);
    if (!doc) return;
    const lang = getLanguage();
    const subjectInfo = getSubjectInfo(doc.subject);
    const commentsList = doc.comments || [];
    const avgRating = doc.averageRating || 5;
    const reviewsCount = doc.ratingsCount || commentsList.length;

    const dialog = el('div', { className: 'q-modal-dialog' });

    const header = el('div', {
      style: {
        padding: '1.15rem 1.35rem',
        background: 'linear-gradient(135deg, #f59e0b, #ea580c)',
        color: '#020617',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '0.75rem',
      },
    }, [
      el('div', { className: 'flex items-center gap-3', style: { minWidth: '0' } }, [
        el('div', {
          style: {
            width: '2.5rem',
            height: '2.5rem',
            borderRadius: '0.9rem',
            background: 'rgba(255,255,255,0.25)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          },
        }, icon('MessageCircle', 20)),
        el('div', { style: { minWidth: '0' } }, [
          el('div', { className: 'flex items-center gap-2' }, [
            el('h3', { className: 'text-base font-black', style: { margin: 0 } }, t('التقييمات والتعليقات', 'Ratings & Comments')),
            el('span', { className: 'q-badge', style: { background: 'rgba(2,6,23,0.15)', color: '#020617' } }, getGradeLabel(doc.grade, lang)),
          ]),
          el('div', { className: 'text-xs font-bold truncate', style: { opacity: '0.85' } }, doc.title),
        ]),
      ]),
      el('button', {
        type: 'button',
        className: 'btn btn-icon',
        style: { background: 'rgba(0,0,0,0.12)', color: '#020617' },
        onClick: () => onClose?.(),
      }, icon('X', 18)),
    ]);

    const body = el('div', { className: 'q-modal-body flex flex-col gap-4' });

    // Summary row
    body.appendChild(el('div', {
      className: 'p-3 rounded-2xl border flex items-center justify-between gap-2',
      style: { background: 'var(--bg-surface)' },
    }, [
      el('div', { className: 'flex items-center gap-2' }, [
        el('span', { className: `q-badge ${subjectInfo.badgeClass || 'badge-amber'}` }, lang === 'ar' ? subjectInfo.nameAr : subjectInfo.nameEn),
        el('span', { className: 'text-xs font-bold text-muted' }, `${reviewsCount} ${t('تقييم', 'reviews')}`),
      ]),
      el('div', { className: 'flex items-center gap-1 font-black text-sm', style: { color: '#f59e0b' } }, [
        icon('Star', 16, { fill: '#f59e0b' }),
        el('span', null, String(avgRating)),
      ]),
    ]));

    // Comment form
    const form = el('form', {
      className: 'p-4 rounded-2xl border flex flex-col gap-3',
      style: { background: 'var(--bg-surface)' },
      onSubmit: (e) => {
        e.preventDefault();
        if (!commentText.trim() || isSubmitting) {
          errorMsg = t('يرجى كتابة نص التعليق أولاً.', 'Please write your comment first.');
          render();
          return;
        }
        isSubmitting = true;
        errorMsg = null;
        successMsg = null;
        try {
          const freshProfile = StorageService.getActiveProfile();
          const matching = Boolean(currentUser?.uid && freshProfile.id === currentUser.uid);
          const updated = StorageService.addComment(doc.id, {
            userId: currentUser?.uid || freshProfile.id || 'guest',
            userName: authorName.trim() || t('طالب متميز', 'Outstanding Student'),
            userRole: (matching ? freshProfile.role : 'student') || 'student',
            userPhoto: (matching ? freshProfile.photoURL : '') || currentUser?.photoURL || (!currentUser ? freshProfile.photoURL : undefined) || undefined,
            rating,
            comment: commentText.trim(),
          });
          if (updated) {
            doc = updated;
            onDocumentUpdated?.(updated);
            saveDocumentToFirestore(updated).catch(() => {});
          }
          commentText = '';
          successMsg = t('تم إضافة تقييمك وتعليقك بنجاح! 🌟', 'Rating & comment added successfully! 🌟');
          confetti({ particleCount: 40, spread: 50, origin: { y: 0.7 } });
        } catch {
          errorMsg = t('حدث خطأ أثناء حفظ التعليق.', 'Error saving comment.');
        } finally {
          isSubmitting = false;
          render();
        }
      },
    });

    const starsRow = el('div', { className: 'flex items-center gap-1' }, [
      el('span', { className: 'text-xs font-black', style: { marginInlineEnd: '0.5rem' } }, t('تقييمك:', 'Your rating:')),
      ...[1, 2, 3, 4, 5].map((s) =>
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-icon',
          style: { color: s <= rating ? '#f59e0b' : 'var(--text-muted)', padding: '0.25rem', width: '2rem', height: '2rem' },
          onClick: () => { rating = s; render(); },
        }, icon('Star', 18, { fill: s <= rating ? '#f59e0b' : 'none' }))
      ),
    ]);
    form.appendChild(starsRow);

    form.appendChild(el('textarea', {
      rows: '3',
      className: 'q-textarea',
      value: commentText,
      placeholder: t('اكتب رأيك أو سؤالك حول هذه المذكرة...', 'Write your review or question about this note...'),
      onInput: (e) => { commentText = e.target.value; },
    }));

    if (errorMsg) {
      form.appendChild(el('div', { className: 'text-xs font-bold', style: { color: '#e11d48' } }, errorMsg));
    }
    if (successMsg) {
      form.appendChild(el('div', { className: 'text-xs font-bold', style: { color: '#059669' } }, successMsg));
    }

    form.appendChild(el('button', {
      type: 'submit',
      className: 'btn btn-primary w-full',
      disabled: isSubmitting,
    }, [icon('Send', 15), el('span', null, t('نشر التقييم والتعليق', 'Post Rating & Comment'))]));

    body.appendChild(form);

    // Comments feed
    if (commentsList.length === 0) {
      body.appendChild(el('div', { className: 'text-center text-xs text-muted p-4' }, t('لا توجد تعليقات حتى الآن. كن أول من يشارك برأيه!', 'No comments yet. Be the first to review!')));
    } else {
      const list = el('div', { className: 'flex flex-col gap-3' });
      for (const c of commentsList) {
        const avatar = isRealImageUrl(c.userPhoto)
          ? setSafeImageSrc(el('img', { alt: c.userName, className: 'q-avatar', style: { width: '2rem', height: '2rem' } }), c.userPhoto)
          : el('span', { className: 'q-avatar', style: { width: '2rem', height: '2rem', fontSize: '0.75rem' } }, (c.userName || '؟')[0]);
        const isCommentLiked = StorageService.isDocumentCommentLiked(c.id);
        const commentLikesCount = Math.max(0, Number(c.likesCount) || 0);

        list.appendChild(el('div', {
          className: 'p-3 rounded-2xl border flex flex-col gap-2',
          style: { background: 'var(--bg-surface)' },
        }, [
          el('div', { className: 'flex items-center justify-between gap-2' }, [
            el('div', { className: 'flex items-center gap-2' }, [
              avatar,
              el('span', { className: 'text-xs font-black' }, c.userName || t('طالب', 'Student')),
            ]),
            el('div', { className: 'flex items-center gap-2' }, [
              el('button', {
                type: 'button',
                className: `btn btn-sm ${isCommentLiked ? 'btn-soft-rose' : 'btn-outline'}`,
                style: { padding: '0.2rem 0.5rem' },
                onClick: () => {
                  const nowLiked = StorageService.toggleDocumentRatingCommentLike(doc.id, c.id);
                  if (nowLiked) confetti({ particleCount: 16, spread: 40, origin: { y: 0.7 } });
                  const freshDoc = StorageService.getDocumentById(doc.id);
                  if (freshDoc) {
                    doc = freshDoc;
                    onDocumentUpdated?.(freshDoc);
                  }
                },
              }, [
                icon('Heart', 12, { fill: isCommentLiked ? 'currentColor' : 'none' }),
                el('span', null, String(commentLikesCount)),
              ]),
              el('div', { className: 'flex items-center gap-1 text-xs font-black', style: { color: '#f59e0b' } }, [
                icon('Star', 13, { fill: '#f59e0b' }),
                el('span', null, String(c.rating || 5)),
              ]),
            ]),
          ]),
          el('p', { className: 'text-xs', style: { margin: 0, lineHeight: '1.6' } }, c.comment),
        ]));
      }
      body.appendChild(list);
    }

    // Interactive Q&A Comments section synced across devices
    interactiveInst = createInteractiveCommentsSection({
      targetId: doc.id,
      targetType: 'document',
      isModal: false,
    });
    body.appendChild(el('div', {
      className: 'p-3 rounded-2xl border',
      style: { background: 'var(--bg-surface)' },
    }, [
      interactiveInst.el,
    ]));

    dialog.appendChild(header);
    dialog.appendChild(body);
    backdrop.appendChild(dialog);
  }

  render();

  return {
    el: backdrop,
    destroy() {
      unsubscribe?.();
      if (typeof window !== 'undefined') {
        window.removeEventListener('qalami_comments_updated', handleCommentsUpdated);
      }
      if (interactiveInst) { interactiveInst.destroy?.(); interactiveInst = null; }
      clearEl(backdrop);
    },
  };
}
