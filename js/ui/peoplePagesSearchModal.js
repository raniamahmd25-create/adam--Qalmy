import { el, clearEl, createAvatarEl, getLanguage, t, getGradeLabel } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { StorageService } from '../services/storage.js';
import { VideoService } from '../services/videoService.js';
import { QuizService } from '../services/quizService.js';
import { PostService } from '../services/postService.js';

function createPeoplePagesController({
  embedded = false,
  onClose,
  onSelectProfile,
  initialRoleFilter = 'all',
} = {}) {
  let queryText = '';
  let roleFilter = initialRoleFilter || 'all'; // 'all' | 'teacher' | 'student' | 'publisher' | 'subscribed'
  let sortBy = 'all'; // 'all' | 'docs' | 'subscribers'

  const root = embedded
    ? el('div', { className: 'container-max py-6 flex flex-col gap-4 anim-fade-in' })
    : el('div', {
        className: 'q-modal-backdrop anim-fade-in',
        onClick: (e) => { if (e.target === root) onClose?.(); },
      });

  let isDestroyed = false;
  const safeRender = () => { if (!isDestroyed) render(); };
  const unsub = StorageService.subscribe(safeRender);
  const unsubVideos = VideoService.subscribe(safeRender);
  const unsubQuizzes = QuizService.subscribe(safeRender);
  const unsubPosts = PostService.subscribe(safeRender);

  function getFilteredPeople() {
    const people = StorageService.getAllPeoplePages();
    const q = queryText.trim().toLowerCase();
    return people
      .filter((p) => {
        if (roleFilter === 'teacher' && p.role !== 'teacher') return false;
        if (roleFilter === 'student' && p.role !== 'student') return false;
        const totalPublished = (p.documentsCount || 0) + (p.videosCount || 0) + (p.quizzesCount || 0);
        if (roleFilter === 'publisher' && totalPublished < 1) return false;
        if (roleFilter === 'subscribed' && !p.isSubscribed) return false;
        if (q) {
          const match =
            (p.name || '').toLowerCase().includes(q) ||
            (p.bio || '').toLowerCase().includes(q) ||
            (p.grade || '').toLowerCase().includes(q);
          if (!match) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.isMyPage && !b.isMyPage) return -1;
        if (!a.isMyPage && b.isMyPage) return 1;
        if (sortBy === 'docs') {
          const aTotal = (a.documentsCount || 0) + (a.videosCount || 0) + (a.quizzesCount || 0);
          const bTotal = (b.documentsCount || 0) + (b.videosCount || 0) + (b.quizzesCount || 0);
          return bTotal - aTotal;
        }
        if (sortBy === 'subscribers') return (b.subscribersCount || 0) - (a.subscribersCount || 0);
        return 0;
      });
  }

  function render() {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    const wasSearchFocused = Boolean(activeEl && activeEl.dataset?.peopleSearch === '1' && root.contains(activeEl));
    const selStart = wasSearchFocused ? activeEl.selectionStart : null;
    const selEnd = wasSearchFocused ? activeEl.selectionEnd : null;

    const prevBody = !embedded ? root.querySelector('.q-modal-body') : null;
    const prevScrollTop = prevBody ? prevBody.scrollTop : 0;
    const prevWindowY = embedded && typeof window !== 'undefined' ? window.scrollY : 0;
    const prevHeight = embedded ? root.offsetHeight : 0;
    if (embedded && prevHeight > 0) {
      root.style.minHeight = `${prevHeight}px`;
    }

    clearEl(root);
    const lang = getLanguage();
    const filtered = getFilteredPeople();
    const isSubMode = roleFilter === 'subscribed';

    const roles = [
      { id: 'all', label: t('الكل', 'All') },
      { id: 'subscribed', label: t('اشتراكاتي ❤️', 'My Subscriptions ❤️') },
      { id: 'teacher', label: t('المعلمون 👨‍🏫', 'Teachers 👨‍🏫') },
      { id: 'student', label: t('الطلاب 🎓', 'Students 🎓') },
      { id: 'publisher', label: t('الناشرون 📚', 'Publishers 📚') },
    ];

    const listEl = el('div', { className: 'grid-2' });

    if (queryText.trim()) {
      listEl.appendChild(el('div', {
        className: 'q-panel p-3 flex items-center justify-between gap-2',
        style: { gridColumn: '1 / -1', background: 'rgba(245, 158, 11, 0.1)', borderColor: '#f59e0b' },
      }, [
        el('span', { className: 'text-xs font-black' }, t(`زيارة صفحة "${queryText.trim()}" مباشرة`, `Visit "${queryText.trim()}" page directly`)),
        el('button', {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          onClick: () => {
            if (!embedded) onClose?.();
            onSelectProfile?.(queryText.trim());
          },
        }, t('فتح الصفحة ↗', 'Open Page ↗')),
      ]));
    }

    if (filtered.length === 0) {
      listEl.appendChild(el('div', {
        className: 'q-panel text-center p-6 text-muted text-sm font-bold flex flex-col items-center gap-3',
        style: { gridColumn: '1 / -1' },
      }, [
        el('span', null, isSubMode
          ? t('لم تشترك في أي صفحة بعد. اضغط على تصفح الكل لمتابعة المعلمين والناشرين!', 'You have no subscriptions yet. Browse all pages to follow teachers & publishers!')
          : t('لا توجد صفحات مطابقة لبحثك حالياً.', 'No matching pages found.')),
        isSubMode ? el('button', {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          onClick: () => { roleFilter = 'all'; render(); },
        }, t('تصفح كل الصفحات 👥', 'Browse All Pages 👥')) : null,
      ]));
    } else {
      filtered.forEach((p) => {
        const canonicalKey = StorageService.resolvePublisherKey(p.id || p.name) || p.id || p.name;
        const isSub = StorageService.isSubscribed(canonicalKey);
        listEl.appendChild(el('div', {
          className: 'q-panel semantic-card p-4 flex flex-col justify-between gap-3',
          style: { cursor: 'pointer' },
          onClick: () => {
            if (!embedded) onClose?.();
            onSelectProfile?.(canonicalKey);
          },
        }, [
          el('div', { className: 'flex items-start gap-3' }, [
            createAvatarEl({ photoURL: p.photoURL, name: p.name, sizePx: 46 }),
            el('div', { className: 'flex-1' }, [
              el('div', { className: 'flex flex-wrap items-center gap-1-5' }, [
                el('span', { className: 'text-sm font-black truncate' }, p.name),
                p.isMyPage ? el('span', { className: 'q-badge badge-amber' }, t('صفحتي', 'My Page')) : null,
                el('span', { className: `q-badge ${p.role === 'teacher' ? 'badge-indigo' : 'badge-emerald'}` }, p.role === 'teacher' ? t('معلم', 'Teacher') : t('طالب', 'Student')),
              ]),
              el('div', { className: 'text-xs text-muted font-bold mt-1' }, getGradeLabel(p.grade, lang)),
              p.bio ? el('p', { className: 'text-xs text-secondary mt-1', style: { margin: '0.25rem 0 0', lineHeight: '1.5' } }, p.bio) : null,
            ]),
          ]),
          el('div', {
            className: 'flex items-center justify-between gap-2 text-xs font-bold flex-wrap',
            style: { borderTop: '1px solid var(--border-subtle)', paddingTop: '0.6rem' },
          }, [
            el('div', { className: 'flex flex-wrap items-center gap-2 text-muted' }, [
              el('span', null, t(`📚 ${p.documentsCount || 0}`, `📚 ${p.documentsCount || 0}`)),
              el('span', null, t(`🎬 ${p.videosCount || 0}`, `🎬 ${p.videosCount || 0}`)),
              el('span', null, t(`📝 ${p.quizzesCount || 0}`, `📝 ${p.quizzesCount || 0}`)),
              el('span', null, t(`👥 ${p.subscribersCount || 0}`, `👥 ${p.subscribersCount || 0}`)),
              el('span', null, t(`يتابع ${p.followingCount || 0}`, `Following ${p.followingCount || 0}`)),
            ]),
            !p.isMyPage ? el('button', {
              type: 'button',
              className: `btn btn-sm ${isSub ? 'btn-soft-amber' : 'btn-primary'}`,
              'aria-pressed': isSub ? 'true' : 'false',
              onClick: (e) => {
                e.preventDefault();
                e.stopPropagation();
                StorageService.toggleSubscription(canonicalKey);
              },
            }, isSub ? t('متابَع ✓', 'Following ✓') : t('متابعة +', 'Follow +')) : null,
          ]),
        ]));
      });
    }

    const controlsAndList = [
      el('div', { className: 'flex flex-wrap gap-2' }, [
        el('input', {
          type: 'search',
          className: 'q-input flex-1',
          dataset: { peopleSearch: '1' },
          value: queryText,
          placeholder: t('ابحث باسم المعلم، الطالب، أو الدار التعليمية...', 'Search by teacher, student, or publisher...'),
          onInput: (e) => { queryText = e.target.value; render(); },
        }),
        el('select', {
          className: 'q-select',
          style: { width: 'auto', minWidth: '10rem' },
          value: sortBy,
          onChange: (e) => { sortBy = e.target.value; render(); },
        }, [
          el('option', { value: 'all', selected: sortBy === 'all' }, t('الترتيب الافتراضي', 'Default Sort')),
          el('option', { value: 'docs', selected: sortBy === 'docs' }, t('الأكثر محتوى', 'Most Content')),
          el('option', { value: 'subscribers', selected: sortBy === 'subscribers' }, t('الأكثر متابعة', 'Most Followers')),
        ]),
      ]),
      el('div', { className: 'flex flex-wrap gap-1-5' }, roles.map((r) =>
        el('button', {
          type: 'button',
          className: `btn btn-sm ${roleFilter === r.id ? 'btn-primary' : 'btn-outline'}`,
          onClick: () => { roleFilter = r.id; render(); },
        }, r.label)
      )),
      listEl,
    ];

    if (embedded) {
      root.appendChild(
        el('div', { className: 'q-panel p-4 flex items-center justify-between flex-wrap gap-3' }, [
          el('div', { className: 'flex items-center gap-3' }, [
            el('div', { className: 'q-brand-logo' }, icon(isSubMode ? 'Heart' : 'Users', 20)),
            el('div', null, [
              el('h1', { className: 'text-lg font-black', style: { margin: 0 } }, isSubMode ? t('اشتراكاتي والمتابَعون ❤️', 'My Subscriptions ❤️') : t('صفحات الناس والمعلمين 👥', 'People & Teachers Pages 👥')),
              el('p', { className: 'text-xs text-muted font-bold', style: { margin: 0 } }, isSubMode ? t('جميع الناشرين والمعلمين والصفحات التي تتابعها', 'All publishers, teachers, and pages you follow') : t('تصفح صفحات الناشرين، المعلمين، والطلاب وتابع جديدهم', 'Browse publishers, teachers, and students and follow them')),
            ]),
          ]),
          el('span', { className: 'q-badge badge-amber' }, t(`${filtered.length} صفحة`, `${filtered.length} pages`)),
        ])
      );
      for (const node of controlsAndList) root.appendChild(node);
      root.style.minHeight = '';
      if (prevWindowY > 0 && typeof window !== 'undefined') {
        window.scrollTo({ top: prevWindowY, behavior: 'auto' });
      }
    } else {
      root.appendChild(
        el('div', { className: 'q-modal-dialog modal-xl' }, [
          el('div', { className: 'q-modal-header' }, [
            el('div', { className: 'flex items-center gap-2' }, [
              el('div', { className: 'q-brand-logo' }, icon(isSubMode ? 'Heart' : 'Users', 18)),
              el('div', null, [
                el('h2', { className: 'text-base font-black', style: { margin: 0 } }, isSubMode ? t('اشتراكاتي والمتابَعون ❤️', 'My Subscriptions ❤️') : t('دليل صفحات الناس والمعلمين 👥', 'People & Teachers Directory 👥')),
                el('p', { className: 'text-xs text-muted', style: { margin: 0 } }, isSubMode ? t('جميع الناشرين والمعلمين والصفحات التي تتابعها', 'All publishers, teachers, and pages you follow') : t('تصفح صفحات الناشرين، المعلمين، والطلاب وتابع جديدهم', 'Browse publishers, teachers, and students')),
              ]),
            ]),
            el('button', { type: 'button', className: 'btn btn-outline btn-icon', onClick: () => onClose?.() }, icon('X', 18)),
          ]),
          el('div', { className: 'q-modal-body flex flex-col gap-4' }, controlsAndList),
        ])
      );
      const nextBody = root.querySelector('.q-modal-body');
      if (nextBody && prevScrollTop > 0) {
        nextBody.scrollTop = prevScrollTop;
      }
    }

    if (wasSearchFocused) {
      const targetInput = root.querySelector('[data-people-search="1"]');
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
    el: root,
    setRoleFilter(nextFilter) {
      roleFilter = nextFilter || 'all';
      render();
    },
    destroy() {
      isDestroyed = true;
      unsub();
      unsubVideos();
      unsubQuizzes();
      unsubPosts();
    },
  };
}

export function createPeoplePagesView({ onSelectProfile, initialRoleFilter = 'all' } = {}) {
  return createPeoplePagesController({ embedded: true, onSelectProfile, initialRoleFilter });
}

export function createPeoplePagesSearchModal({ onClose, onSelectProfile, initialRoleFilter = 'all' } = {}) {
  return createPeoplePagesController({ embedded: false, onClose, onSelectProfile, initialRoleFilter });
}
