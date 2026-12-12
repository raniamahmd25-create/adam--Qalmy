import confetti from 'canvas-confetti';
import { el, clearEl, setSafeImageSrc, getLanguage, t, SUBJECTS, DOC_TYPES, EDUCATIONAL_GRADES, getDocTypeInfo, getSubjectInfo, getGradeLabel } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { StorageService } from '../services/storage.js';
import { CommentService } from '../services/commentService.js';
import { isRealImageUrl } from '../services/firebase.js';
import { createDocumentCommentsModal } from './documentCommentsModal.js';

export function createLibraryView({
  documents = [],
  initialSubject = 'all',
  initialFilter = 'all',
  currentUser = null,
  onOpenDocument,
  onOpenPublishModal,
  onToggleFavorite,
  onLoadSampleExam,
  onDocumentUpdated,
  onOpenPublisherProfile,
} = {}) {
  let state = {
    documents: Array.isArray(documents) ? documents : [],
    currentUser,
  };

  let searchQuery = '';
  let selectedGrade = 'all';
  let selectedSubject = initialSubject || 'all';
  let selectedDocType = 'all';
  let selectedFormat = 'all';
  let selectedDateFilter = 'all';
  let sortBy = 'latest';
  let filterBySubscriptions = initialFilter === 'subscriptions';
  let filterFavorites = initialFilter === 'favorites';
  let copiedDocId = null;

  let commentsModal = null;

  const container = el('div', { className: 'container-max py-6 flex flex-col gap-6 anim-fade-in' });

  const handleCommentsUpdated = () => {
    render();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('qalami_comments_updated', handleCommentsUpdated);
  }

  function getFilteredDocuments() {
    const q = searchQuery.trim().toLowerCase();
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;

    return state.documents
      .filter((doc) => {
        if (filterBySubscriptions && !StorageService.isSubscribed(StorageService.resolvePublisherKey(doc.userId || doc.author))) return false;
        if (filterFavorites && !doc.isFavorite) return false;
        if (selectedGrade !== 'all' && doc.grade !== selectedGrade) return false;
        if (selectedSubject !== 'all' && doc.subject !== selectedSubject) return false;
        if (selectedDocType !== 'all' && doc.docType !== selectedDocType) return false;
        if (selectedFormat !== 'all' && doc.format !== selectedFormat) return false;
        if (selectedDateFilter !== 'all') {
          const docDate = new Date(doc.createdAt).getTime();
          if (selectedDateFilter === 'today' && now - docDate > dayMs) return false;
          if (selectedDateFilter === 'week' && now - docDate > 7 * dayMs) return false;
          if (selectedDateFilter === 'month' && now - docDate > 30 * dayMs) return false;
        }
        if (q) {
          const hay = `${doc.title || ''} ${doc.description || ''} ${doc.author || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'latest') return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        if (sortBy === 'oldest') return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        if (sortBy === 'title') return (a.title || '').localeCompare(b.title || '', 'ar');
        return 0;
      });
  }

  async function handleShare(e, doc) {
    e.stopPropagation();
    const url = `${window.location.origin}?doc=${doc.id}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: doc.title, text: doc.title, url });
        return;
      } catch {}
    }
    try {
      await navigator.clipboard.writeText(url);
      copiedDocId = doc.id;
      render();
      setTimeout(() => {
        if (copiedDocId === doc.id) {
          copiedDocId = null;
          render();
        }
      }, 2200);
    } catch {}
  }

  function openCommentsFor(doc) {
    closeComments();
    commentsModal = createDocumentCommentsModal({
      document: doc,
      currentUser: state.currentUser,
      onClose: closeComments,
      onDocumentUpdated: (updated) => {
        onDocumentUpdated?.(updated);
      },
    });
    document.body.appendChild(commentsModal.el);
  }

  function closeComments() {
    if (commentsModal) {
      commentsModal.el.remove();
      commentsModal.destroy?.();
      commentsModal = null;
    }
  }

  function render() {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    const wasSearchFocused = Boolean(activeEl && activeEl.dataset?.librarySearch === '1' && container.contains(activeEl));
    const selStart = wasSearchFocused ? activeEl.selectionStart : null;
    const selEnd = wasSearchFocused ? activeEl.selectionEnd : null;

    clearEl(container);
    const lang = getLanguage();
    const filtered = getFilteredDocuments();

    // Filter Bar
    const filterPanel = el('form', {
      role: 'search',
      className: 'q-panel p-4 flex flex-col gap-3',
      onSubmit: (e) => e.preventDefault(),
    });

    // Search row (Publish, Favorites, and Subscriptions moved to Menu)
    const searchInputEl = el('input', {
      type: 'search',
      className: 'q-input',
      dataset: { librarySearch: '1' },
      value: searchQuery,
      placeholder: t('ابحث في المذكرات بالعنوان أو المعلم...', 'Search notes by title or author...'),
      onInput: (e) => { searchQuery = e.target.value; render(); },
    });
    const topSearchRow = el('div', { className: 'flex flex-wrap items-center gap-2' }, [
      el('div', { className: 'flex-1', style: { minWidth: '14rem', position: 'relative' } }, [
        searchInputEl,
      ]),
    ]);

    // Subject chips
    const subjRow = el('div', { className: 'flex items-center gap-2', style: { overflowX: 'auto', paddingBottom: '0.25rem' } }, [
      el('button', {
        type: 'button',
        className: `btn btn-sm ${selectedSubject === 'all' ? 'btn-primary' : 'btn-outline'}`,
        onClick: () => { selectedSubject = 'all'; render(); },
      }, t('كل المواد', 'All Subjects')),
      ...SUBJECTS.filter((s) => s.id !== 'custom').map((s) =>
        el('button', {
          type: 'button',
          className: `btn btn-sm ${selectedSubject === s.id ? 'btn-primary' : 'btn-outline'}`,
          onClick: () => { selectedSubject = s.id; render(); },
        }, lang === 'ar' ? s.nameAr : s.nameEn)
      ),
    ]);

    // Dropdown filters row
    const selectsRow = el('div', {
      className: 'grid-docs',
      style: { gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.6rem' },
    }, [
      el('select', {
        className: 'q-select',
        onChange: (e) => { selectedGrade = e.target.value; render(); },
      }, [
        el('option', { value: 'all', selected: selectedGrade === 'all' }, t('جميع المراحل والسنوات', 'All Grades')),
        ...EDUCATIONAL_GRADES.map((g) => el('option', { value: g.nameAr, selected: selectedGrade === g.nameAr }, lang === 'ar' ? g.nameAr : g.nameEn)),
      ]),
      el('select', {
        className: 'q-select',
        onChange: (e) => { selectedDocType = e.target.value; render(); },
      }, [
        el('option', { value: 'all', selected: selectedDocType === 'all' }, t('كل الأنواع (حل، مراجعة، كتاب)', 'All Types')),
        ...DOC_TYPES.map((dt) => el('option', { value: dt.id, selected: selectedDocType === dt.id }, lang === 'ar' ? dt.label : dt.labelEn)),
      ]),
      el('select', {
        className: 'q-select',
        onChange: (e) => { selectedFormat = e.target.value; render(); },
      }, [
        el('option', { value: 'all', selected: selectedFormat === 'all' }, t('جميع الصيغ', 'All Formats')),
        el('option', { value: 'files', selected: selectedFormat === 'files' }, t('ملفات PDF فقط', 'PDF Only')),
        el('option', { value: 'images', selected: selectedFormat === 'images' }, t('صور ومسح ضوئي فقط', 'Images Only')),
      ]),
      el('select', {
        className: 'q-select',
        onChange: (e) => { selectedDateFilter = e.target.value; render(); },
      }, [
        el('option', { value: 'all', selected: selectedDateFilter === 'all' }, t('جميع التواريخ', 'All Dates')),
        el('option', { value: 'today', selected: selectedDateFilter === 'today' }, t('المضافة اليوم', 'Today')),
        el('option', { value: 'week', selected: selectedDateFilter === 'week' }, t('هذا الأسبوع', 'This Week')),
        el('option', { value: 'month', selected: selectedDateFilter === 'month' }, t('هذا الشهر', 'This Month')),
      ]),
      el('select', {
        className: 'q-select',
        onChange: (e) => { sortBy = e.target.value; render(); },
      }, [
        el('option', { value: 'latest', selected: sortBy === 'latest' }, t('الأحدث أولاً', 'Newest First')),
        el('option', { value: 'oldest', selected: sortBy === 'oldest' }, t('الأقدم أولاً', 'Oldest First')),
        el('option', { value: 'title', selected: sortBy === 'title' }, t('أبجدياً حسب العنوان', 'By Title')),
      ]),
    ]);

    filterPanel.appendChild(topSearchRow);
    if (filterFavorites || filterBySubscriptions) {
      filterPanel.appendChild(el('div', { className: 'flex items-center justify-between gap-2 pt-1' }, [
        el('span', { className: `q-badge ${filterFavorites ? 'badge-amber' : 'badge-emerald'}` },
          filterFavorites ? t('المعروض: مفضلاتي ⭐', 'Showing: My Favorites ⭐') : t('المعروض: اشتراكاتي ❤️', 'Showing: My Subscriptions ❤️')
        ),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          onClick: () => { filterFavorites = false; filterBySubscriptions = false; render(); },
        }, [icon('X', 14), el('span', null, t('عرض كل المذكرات', 'Show All Notes'))]),
      ]));
    }
    filterPanel.appendChild(subjRow);
    filterPanel.appendChild(selectsRow);
    container.appendChild(filterPanel);
    if (wasSearchFocused) {
      searchInputEl.focus({ preventScroll: true });
      if (typeof selStart === 'number' && typeof selEnd === 'number') {
        try { searchInputEl.setSelectionRange(selStart, selEnd); } catch {}
      }
    }

    // Empty state or grid
    if (filtered.length === 0) {
      const emptyBox = el('div', { className: 'q-panel p-6 text-center', style: { maxWidth: '36rem', marginInline: 'auto' } }, [
        el('div', {
          style: {
            width: '4.5rem',
            height: '4.5rem',
            borderRadius: '9999px',
            background: 'rgba(245,158,11,0.14)',
            color: '#d97706',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 1rem',
          },
        }, icon(filterFavorites ? 'Star' : 'BookOpen', 32)),
        el('h3', { className: 'text-lg font-black mb-2' }, filterFavorites
          ? t('لا توجد مذكرات في مفضلاتي حتى الآن', 'No notes in Favorites yet')
          : filterBySubscriptions
            ? t('لم تشترك في أي صفحات حتى الآن', 'No subscriptions yet')
            : t('مكتبة الصف الخامس جاهزة لبدء مذاكرتك', 'Grade 5 Library is Ready')),
        el('p', { className: 'text-xs text-muted mb-4', style: { lineHeight: '1.7' } }, filterFavorites
          ? t('اضغط على علامة النجمة ⭐ على أي مذكرة لحفظها في مفضلاتك والوصول إليها بسهولة.', 'Tap the star ⭐ on any note to save it to your favorites.')
          : filterBySubscriptions
            ? t('تصفح المذكرات واضغط «زيارة الصفحة 👤» للاشتراك ومتابعة معلميك المفضلين.', 'Browse notes and click "Visit Page" to follow your favorite teachers.')
            : t('لا توجد مذكرات مطابقة للبحث الحالي. يمكنك النشر من القائمة الرئيسية أو تجربة النموذج الجاهز.', 'No matching notes found. You can publish from the main menu or try the sample exam.')),
        el('div', { className: 'flex flex-wrap justify-center gap-2' }, [
          (filterFavorites || filterBySubscriptions)
            ? el('button', {
                type: 'button',
                className: 'btn btn-primary',
                onClick: () => { filterFavorites = false; filterBySubscriptions = false; render(); },
              }, t(`عرض كل المذكرات (${state.documents.length})`, `View All Notes (${state.documents.length})`))
            : el('button', {
                type: 'button',
                className: 'btn btn-primary',
                onClick: () => onOpenPublishModal?.(),
              }, [icon('Plus', 16), el('span', null, t('نشر من القائمة', 'Publish'))]),
          el('button', {
            type: 'button',
            className: 'btn btn-outline',
            onClick: () => onLoadSampleExam?.(),
          }, [icon('Sparkles', 15), el('span', null, t('تجربة نموذج (كتاب الامتحان)', 'Try Sample Exam'))]),
        ]),
      ]);
      container.appendChild(emptyBox);
      return;
    }

    const grid = el('div', { className: 'grid-docs-compact' });
    for (const doc of filtered) {
      const subject = getSubjectInfo(doc.subject);
      const docTypeInfo = getDocTypeInfo(doc.docType);
      const firstPage = doc.pages?.[0];
      const rawAuthorKey = doc.userId || doc.author || 'ناشر';
      const authorKey = StorageService.resolvePublisherKey(rawAuthorKey) || rawAuthorKey;
      const pubProfile = StorageService.getPublisherProfile(authorKey);
      const canonicalPubKey = StorageService.resolvePublisherKey(pubProfile.id || pubProfile.name) || pubProfile.id || pubProfile.name;
      const isSubscribed = StorageService.isSubscribed(canonicalPubKey);
      const subCount = StorageService.getSubscribersCount(canonicalPubKey);

      const pubAvatar = isRealImageUrl(pubProfile.photoURL)
        ? setSafeImageSrc(el('img', { alt: pubProfile.name, className: 'q-avatar', style: { width: '1.55rem', height: '1.55rem', border: '1.5px solid #f59e0b' } }), pubProfile.photoURL)
        : el('span', { className: 'q-avatar', style: { width: '1.55rem', height: '1.55rem', fontSize: '0.65rem' } }, (pubProfile.name || 'S')[0]);

      const pubBar = el('div', {
        className: 'flex items-center justify-between gap-1-5',
        style: {
          padding: '0.4rem 0.55rem',
          background: 'var(--bg-surface)',
          borderBottom: '1px solid var(--border-color)',
          cursor: 'pointer',
        },
        onClick: (e) => {
          e.stopPropagation();
          onOpenPublisherProfile?.(canonicalPubKey || authorKey);
        },
      }, [
        el('div', { className: 'flex items-center gap-1-5', style: { minWidth: '0', flex: '1' } }, [
          pubAvatar,
          el('div', { style: { minWidth: '0' } }, [
            el('div', { className: 'flex items-center gap-1' }, [
              el('span', { className: 'font-black truncate', style: { fontSize: '0.7rem' } }, pubProfile.name),
              isSubscribed ? el('span', { className: 'q-badge badge-emerald', style: { fontSize: '0.55rem', padding: '0.08rem 0.3rem' } }, t('✓', '✓')) : null,
            ]),
            el('div', { className: 'text-muted truncate', style: { fontSize: '0.6rem', fontWeight: '700' } }, t(`${subCount} مشترك`, `${subCount} subs`)),
          ]),
        ]),
        el('span', {
          className: 'btn btn-outline btn-xs',
          style: { fontSize: '0.6rem', padding: '0.16rem 0.38rem', flexShrink: '0' },
        }, t('زيارة 👤', 'Visit 👤')),
      ]);

      // Thumbnail (Compact full portrait booklet cover)
      const thumb = el('figure', {
        className: 'semantic-figure doc-thumb-compact',
        onClick: () => onOpenDocument?.(doc),
      });

      if (isRealImageUrl(firstPage?.imageUrl)) {
        const img = el('img', { alt: doc.title });
        setSafeImageSrc(img, firstPage.imageUrl);
        thumb.appendChild(img);
      } else {
        thumb.appendChild(el('div', {
          className: 'flex items-center justify-center text-muted',
          style: { width: '100%', height: '100%' },
        }, icon('BookOpen', 32)));
      }

      thumb.appendChild(el('span', {
        className: `q-badge ${subject.badgeClass || 'badge-amber'} truncate`,
        style: {
          position: 'absolute',
          top: '0.35rem',
          insetInlineStart: '0.35rem',
          fontSize: '0.6rem',
          padding: '0.12rem 0.38rem',
          maxWidth: 'calc(100% - 2.35rem)',
        },
      }, doc.customSubjectName || (lang === 'ar' ? subject.nameAr : subject.nameEn)));

      thumb.appendChild(el('button', {
        type: 'button',
        className: 'btn btn-icon',
        title: t('المفضلة', 'Favorite'),
        style: {
          position: 'absolute',
          top: '0.35rem',
          insetInlineEnd: '0.35rem',
          background: 'rgba(255,255,255,0.9)',
          color: '#f59e0b',
          borderRadius: '9999px',
          width: '1.55rem',
          height: '1.55rem',
          padding: '0',
        },
        onClick: (e) => {
          e.stopPropagation();
          onToggleFavorite?.(doc.id);
        },
      }, icon('Star', 12, { fill: doc.isFavorite ? '#f59e0b' : 'none' })));

      thumb.appendChild(el('div', {
        className: 'flex items-center justify-between',
        style: {
          position: 'absolute',
          bottom: '0.35rem',
          left: '0.35rem',
          right: '0.35rem',
          pointerEvents: 'none',
        },
      }, [
        el('span', {
          style: {
            background: 'rgba(2,6,23,0.72)',
            color: '#fff',
            fontSize: '0.58rem',
            fontWeight: '800',
            padding: '0.12rem 0.35rem',
            borderRadius: '0.38rem',
          },
        }, t(`${doc.pages?.length || 1} صفحات`, `${doc.pages?.length || 1} pages`)),
        el('span', {
          style: {
            background: 'rgba(2,6,23,0.72)',
            color: '#fff',
            fontSize: '0.58rem',
            fontWeight: '800',
            padding: '0.12rem 0.35rem',
            borderRadius: '0.38rem',
          },
        }, doc.format === 'files' ? t('PDF', 'PDF') : t('صور', 'Img')),
      ]));

      // Body
      const body = el('div', { className: 'p-2-5 flex flex-col justify-between gap-2 flex-1' }, [
        el('div', null, [
          el('div', { className: 'flex items-center gap-1 text-muted mb-1', style: { minWidth: '0' } }, [
            el('span', {
              className: `q-badge ${docTypeInfo.badgeClass || 'badge-purple'}`,
              style: { fontSize: '0.58rem', padding: '0.1rem 0.35rem', flexShrink: '0' },
            }, lang === 'ar' ? docTypeInfo.label : docTypeInfo.labelEn),
            el('span', { style: { fontSize: '0.64rem' } }, '•'),
            el('span', { className: 'font-bold truncate', style: { fontSize: '0.64rem' } }, getGradeLabel(doc.grade, lang)),
          ]),
          el('h3', {
            className: 'doc-card-title-compact',
            style: { cursor: 'pointer' },
            onClick: () => onOpenDocument?.(doc),
          }, doc.title),
          doc.description
            ? el('p', { className: 'doc-card-desc-compact' }, doc.description)
            : null,
          el('div', {
            className: 'flex items-center justify-between gap-1 pt-1 mt-1',
            style: { borderTop: '1px solid var(--border-subtle)' },
          }, [
            el('div', { className: 'flex items-center gap-1', style: { minWidth: '0' } }, [
              el('button', {
                type: 'button',
                className: `btn btn-xs ${doc.likedByUser ? 'btn-soft-rose' : 'btn-ghost'}`,
                style: { padding: '0.16rem 0.32rem', fontSize: '0.66rem', color: doc.likedByUser ? '#e11d48' : 'var(--text-muted)' },
                title: t('إعجاب بالمذكرة', 'Like note'),
                onClick: (e) => {
                  e.stopPropagation();
                  const liked = StorageService.toggleDocumentLike(doc.id);
                  if (liked) confetti({ particleCount: 20, spread: 45, origin: { y: 0.7 } });
                  onDocumentUpdated?.(StorageService.getDocumentById(doc.id) || doc);
                },
              }, [
                icon('Heart', 12, { fill: doc.likedByUser ? 'currentColor' : 'none' }),
                el('span', null, String(doc.likesCount || 0)),
              ]),
              el('button', {
                type: 'button',
                className: 'btn btn-ghost btn-xs',
                style: { color: '#d97706', padding: '0.16rem 0.28rem', fontSize: '0.66rem' },
                onClick: (e) => {
                  e.stopPropagation();
                  openCommentsFor(doc);
                },
              }, [
                icon('Star', 11, { fill: '#f59e0b' }),
                el('span', null, String(doc.averageRating ?? 5)),
                el('span', { className: 'text-muted' }, `• ${(doc.comments?.length || 0) + CommentService.getCommentsCount(doc.id)}`),
                el('span', { className: 'text-muted hide-xs' }, t('تعليق', 'cmts')),
              ]),
            ]),
            el('button', {
              type: 'button',
              className: 'btn btn-ghost btn-icon',
              style: { width: '1.5rem', height: '1.5rem', padding: '0', flexShrink: '0' },
              title: t('طباعة هذه المذكرة', 'Print this note'),
              onClick: (e) => {
                e.stopPropagation();
                onOpenDocument?.(doc);
                setTimeout(() => window.print(), 600);
              },
            }, icon('Printer', 12)),
          ]),
        ]),
        el('div', {
          className: 'flex items-center gap-1-5 pt-2',
          style: { borderTop: '1px solid var(--border-subtle)' },
        }, [
          el('button', {
            type: 'button',
            className: 'btn btn-primary btn-xs flex-1',
            style: { padding: '0.32rem 0.45rem', fontSize: '0.68rem' },
            onClick: () => onOpenDocument?.(doc),
          }, [icon('BookOpen', 13), el('span', null, t('فتح المذكرة', 'Open'))]),
          el('button', {
            type: 'button',
            className: `btn btn-xs ${copiedDocId === doc.id ? 'btn-soft-emerald' : 'btn-outline'}`,
            style: { padding: '0.32rem 0.45rem', fontSize: '0.68rem' },
            title: t('مشاركة', 'Share'),
            onClick: (e) => handleShare(e, doc),
          }, [icon(copiedDocId === doc.id ? 'Check' : 'Share2', 12), el('span', { className: 'hide-xs' }, copiedDocId === doc.id ? t('تم!', 'Copied!') : t('مشاركة', 'Share'))]),
        ]),
      ]);

      grid.appendChild(el('article', { className: 'doc-card doc-card-compact' }, [pubBar, thumb, body]));
    }

    container.appendChild(grid);
  }

  render();

  return {
    el: container,
    setSubject(subj) {
      selectedSubject = subj || 'all';
      render();
    },
    setFilterMode(mode) {
      filterFavorites = mode === 'favorites';
      filterBySubscriptions = mode === 'subscriptions';
      render();
    },
    update(nextState) {
      state = { ...state, ...nextState };
      render();
    },
    destroy() {
      if (typeof window !== 'undefined') {
        window.removeEventListener('qalami_comments_updated', handleCommentsUpdated);
      }
      closeComments();
      clearEl(container);
    },
  };
}
