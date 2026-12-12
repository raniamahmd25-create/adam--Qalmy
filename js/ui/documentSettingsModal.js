import { el, clearEl, setSafeImageSrc, getLanguage, t, getGradeLabel, getSubjectInfo } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { ensurePdfPageRendered } from '../services/fileProcessor.js';
import {
  saveQuickNoteToFirestore,
  deleteQuickNoteFromFirestore,
  subscribeToDocumentQuickNotes,
  auth,
} from '../services/firebase.js';

export function createDocumentSettingsModal({
  document: doc,
  currentPageIndex = 0,
  showAiTutor = false,
  isVoiceAiOpen = false,
  showQuickNotes = false,
  zoom = 1,
  showThumbnails = true,
  darkMode = false,
  isSepiaMode = false,
  isBookmarked = false,
  isExporting = false,
  onClose,
  onToggleAiTutor,
  onToggleVoiceAi,
  onToggleQuickNotes,
  onToggleTranslator,
  onSetZoom,
  onToggleThumbnails,
  onToggleDarkMode,
  onToggleSepiaMode,
  onAddBlankPage,
  onToggleBookmark,
  onExportPdf,
  onExportCurrentPage,
  onPrint,
  onOpenReminder,
  showPomodoro = false,
  onTogglePomodoro,
} = {}) {
  const backdrop = el('div', { className: 'q-modal-backdrop no-print' });
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) onClose?.();
  });

  function render() {
    clearEl(backdrop);
    const dialog = el('div', { className: 'q-modal-dialog modal-lg' });

    dialog.appendChild(el('div', { className: 'q-modal-header' }, [
      el('div', { className: 'flex items-center gap-2' }, [
        el('div', { className: 'q-brand-logo' }, icon('Settings', 18)),
        el('div', null, [
          el('div', { className: 'font-black text-base' }, t('إعدادات وخيارات المذكرة', 'Note Settings & Options')),
          el('div', { className: 'text-xs text-muted truncate' }, doc?.title || ''),
        ]),
      ]),
      el('button', { type: 'button', className: 'btn btn-ghost btn-icon', onClick: () => onClose?.() }, icon('X', 18)),
    ]));

    const body = el('div', { className: 'q-modal-body flex flex-col gap-3' });

    const actions = [
      { label: t('المعلم الذكي AI • OpenAI Gemini', 'Smart AI Tutor • OpenAI Gemini'), icon: 'Brain', active: showAiTutor, fn: () => { onClose?.(); onToggleAiTutor?.(); } },
      { label: t('المعلم الصوتي المباشر • OpenAI Gemini', 'Voice AI Companion • OpenAI Gemini'), icon: 'Mic', active: isVoiceAiOpen, fn: () => { onClose?.(); onToggleVoiceAi?.(); } },
      onTogglePomodoro ? { label: t('مؤقت التركيز بومودورو ⏱️', 'Pomodoro Focus Timer ⏱️'), icon: 'Timer', active: showPomodoro, fn: () => { onClose?.(); onTogglePomodoro(); } } : null,
      { label: t('مترجم المذكرة 🌐 • OpenAI Gemini', 'Booklet Translator 🌐 • OpenAI Gemini'), icon: 'Languages', active: false, fn: () => { onClose?.(); onToggleTranslator?.(); } },
      { label: t('الملاحظات السريعة', 'Quick Notes'), icon: 'StickyNote', active: showQuickNotes, fn: () => { onClose?.(); onToggleQuickNotes?.(); } },
      { label: darkMode ? t('الوضع النهاري ☀️', 'Light Mode ☀️') : t('الوضع الليلي 🌙', 'Dark Mode 🌙'), icon: darkMode ? 'Sun' : 'Moon', active: darkMode, fn: () => onToggleDarkMode?.() },
      { label: t('وضع القراءة الدافئ Sepia', 'Warm Sepia Mode'), icon: 'BookOpen', active: isSepiaMode, fn: () => onToggleSepiaMode?.() },
      { label: showThumbnails ? t('إخفاء مصغرات الصفحات', 'Hide Thumbnails') : t('عرض مصغرات الصفحات', 'Show Thumbnails'), icon: 'Folder', active: showThumbnails, fn: () => { onToggleThumbnails?.(); onClose?.(); } },
      { label: isBookmarked ? t('إزالة الإشارة المرجعية', 'Remove Bookmark') : t(`حفظ صفحة ${currentPageIndex + 1}`, `Bookmark Page ${currentPageIndex + 1}`), icon: 'Bookmark', active: isBookmarked, fn: () => onToggleBookmark?.() },
      { label: t('إضافة صفحة بيضاء للحل', 'Add Blank Page'), icon: 'Plus', active: false, fn: () => { onAddBlankPage?.(); onClose?.(); } },
      { label: t('تصدير PDF بالكتابة', 'Export Annotated PDF'), icon: 'Download', active: false, disabled: isExporting, fn: () => { onClose?.(); onExportPdf?.(); } },
      { label: t('حفظ الصفحة الحالية صورة/PDF', 'Export Current Page'), icon: 'Image', active: false, disabled: isExporting, fn: () => { onClose?.(); onExportCurrentPage?.(); } },
      { label: t('طباعة المذكرة A4', 'Print A4'), icon: 'Printer', active: false, fn: () => { onClose?.(); onPrint?.(); } },
    ];

    if (onOpenReminder) {
      actions.push({ label: t('تذكير لمذاكرة هذه المذكرة', 'Set Study Reminder'), icon: 'Bell', active: false, fn: () => { onClose?.(); onOpenReminder(); } });
    }

    // Zoom control
    body.appendChild(el('div', {
      className: 'p-3 rounded-2xl border flex items-center justify-between',
      style: { background: 'var(--bg-surface)' },
    }, [
      el('span', { className: 'text-xs font-black' }, t('حجم العرض (Zoom):', 'Display Zoom:')),
      el('div', { className: 'flex items-center gap-2' }, [
        el('button', { type: 'button', className: 'btn btn-outline btn-icon btn-sm', onClick: () => onSetZoom?.((z) => Math.max(0.5, +(z - 0.15).toFixed(2))) }, icon('ZoomOut', 14)),
        el('span', { className: 'text-xs font-black', style: { minWidth: '3rem', textAlign: 'center' } }, `${Math.round(zoom * 100)}%`),
        el('button', { type: 'button', className: 'btn btn-outline btn-icon btn-sm', onClick: () => onSetZoom?.((z) => Math.min(2.2, +(z + 0.15).toFixed(2))) }, icon('ZoomIn', 14)),
      ]),
    ]));

    const grid = el('div', { className: 'grid-2' }, actions.filter(Boolean).map((a) =>
      el('button', {
        type: 'button',
        disabled: Boolean(a.disabled),
        className: `btn ${a.active ? 'btn-primary' : 'btn-outline'} justify-between w-full`,
        style: { padding: '0.7rem 0.9rem' },
        onClick: a.fn,
      }, [
        el('span', { className: 'flex items-center gap-2 text-xs font-black' }, [icon(a.icon, 16), el('span', null, a.label)]),
      ])
    ));
    body.appendChild(grid);

    dialog.appendChild(body);
    backdrop.appendChild(dialog);
  }

  render();

  return {
    el: backdrop,
    destroy() {
      clearEl(backdrop);
    },
  };
}

const PEN_COLORS = ['#dc2626', '#2563eb', '#16a34a', '#0f172a', '#d97706', '#9333ea'];

export function createMovablePenToolbar({
  currentTool = 'pen',
  currentColor = '#dc2626',
  strokeWidth = 3,
  canUndo = false,
  canRedo = false,
  onToolChange,
  onColorChange,
  onStrokeChange,
  onUndo,
  onRedo,
  onClearPage,
} = {}) {
  let state = { currentTool, currentColor, strokeWidth, canUndo, canRedo, isMinimized: false };
  let pos = { x: 16, y: typeof window !== 'undefined' ? Math.max(88, window.innerHeight - 230) : 420 };
  let dragging = false;
  let dragOffset = { x: 0, y: 0 };

  const root = el('div', {
    className: 'pen-toolbar no-print',
    style: { left: `${pos.x}px`, top: `${pos.y}px` },
  });

  function render() {
    clearEl(root);
    const tools = [
      { id: 'hand', iconName: 'Hand', title: t('تصفح وسحب الصفحة', 'Hand / Scroll') },
      { id: 'pen', iconName: 'PenTool', title: t('قلم الكتابة', 'Pen') },
      { id: 'highlighter', iconName: 'Highlighter', title: t('تحديد فوسفوري', 'Highlighter') },
      { id: 'text', iconName: 'Type', title: t('إضافة نص', 'Text Box') },
      { id: 'line', iconName: 'Minus', title: t('خط مستقيم', 'Line') },
      { id: 'arrow', iconName: 'ArrowLeft', title: t('سهم', 'Arrow') },
      { id: 'rect', iconName: 'Square', title: t('مربع / مستطيل', 'Rectangle') },
      { id: 'circle', iconName: 'Circle', title: t('دائرة', 'Circle') },
      { id: 'eraser', iconName: 'Eraser', title: t('ممحاة', 'Eraser') },
    ];

    const dragBar = el('div', {
      className: 'flex items-center justify-between gap-2',
      style: { cursor: 'grab', paddingBottom: state.isMinimized ? '0' : '0.35rem', borderBottom: state.isMinimized ? 'none' : '1px solid var(--border-color)' },
    }, [
      el('div', { className: 'flex items-center gap-1 text-xs font-black text-muted' }, [
        icon('GripHorizontal', 16),
        el('span', null, t('أدوات القلم', 'Pen Tools')),
      ]),
      el('button', {
        type: 'button',
        className: 'btn btn-ghost btn-icon',
        style: { width: '1.65rem', height: '1.65rem' },
        onClick: () => { state.isMinimized = !state.isMinimized; render(); },
      }, icon(state.isMinimized ? 'Maximize2' : 'Minimize2', 14)),
    ]);

    dragBar.addEventListener('mousedown', (e) => {
      dragging = true;
      dragOffset = { x: e.clientX - pos.x, y: e.clientY - pos.y };
    });
    dragBar.addEventListener('touchstart', (e) => {
      if (e.touches.length === 0) return;
      dragging = true;
      dragOffset = { x: e.touches[0].clientX - pos.x, y: e.touches[0].clientY - pos.y };
    }, { passive: true });

    root.appendChild(dragBar);
    if (state.isMinimized) return;

    const toolRow = el('div', { className: 'flex flex-wrap items-center gap-1' });
    for (const tl of tools) {
      toolRow.appendChild(el('button', {
        type: 'button',
        title: tl.title,
        className: `btn btn-icon btn-sm ${state.currentTool === tl.id ? 'btn-primary' : 'btn-outline'}`,
        style: { width: '2.1rem', height: '2.1rem' },
        onClick: () => {
          state.currentTool = tl.id;
          onToolChange?.(tl.id);
          render();
        },
      }, icon(tl.iconName, 15)));
    }
    root.appendChild(toolRow);

    const colorAndSize = el('div', { className: 'flex flex-wrap items-center justify-between gap-2' }, [
      el('div', { className: 'flex items-center gap-1' }, PEN_COLORS.map((c) =>
        el('button', {
          type: 'button',
          style: {
            width: '1.35rem',
            height: '1.35rem',
            borderRadius: '9999px',
            background: c,
            border: state.currentColor === c ? '2.5px solid #f59e0b' : '1.5px solid rgba(148,163,184,0.5)',
            transform: state.currentColor === c ? 'scale(1.15)' : 'scale(1)',
          },
          onClick: () => {
            state.currentColor = c;
            onColorChange?.(c);
            render();
          },
        })
      )),
      el('div', { className: 'flex items-center gap-1' }, [
        el('input', {
          type: 'range',
          min: '1',
          max: '12',
          value: String(state.strokeWidth),
          style: { width: '4.5rem' },
          onInput: (e) => {
            state.strokeWidth = Number(e.target.value) || 3;
            onStrokeChange?.(state.strokeWidth);
          },
        }),
      ]),
    ]);
    root.appendChild(colorAndSize);

    const actionRow = el('div', { className: 'flex items-center justify-between gap-1' }, [
      el('div', { className: 'flex items-center gap-1' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-outline btn-sm',
          disabled: !state.canUndo,
          onClick: () => onUndo?.(),
        }, icon('Undo2', 14)),
        el('button', {
          type: 'button',
          className: 'btn btn-outline btn-sm',
          disabled: !state.canRedo,
          onClick: () => onRedo?.(),
        }, icon('Redo2', 14)),
      ]),
      el('button', {
        type: 'button',
        className: 'btn btn-soft-rose btn-sm',
        onClick: () => onClearPage?.(),
      }, [icon('Trash2', 13), el('span', null, t('مسح الصفحة', 'Clear'))]),
    ]);
    root.appendChild(actionRow);
  }

  const onMove = (e) => {
    if (!dragging) return;
    const cx = e.touches ? e.touches[0].clientX : e.clientX;
    const cy = e.touches ? e.touches[0].clientY : e.clientY;
    pos.x = Math.max(8, Math.min(window.innerWidth - 260, cx - dragOffset.x));
    pos.y = Math.max(56, Math.min(window.innerHeight - 80, cy - dragOffset.y));
    root.style.left = `${pos.x}px`;
    root.style.top = `${pos.y}px`;
  };
  const onStop = () => { dragging = false; };

  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onStop);
  window.addEventListener('touchmove', onMove, { passive: true });
  window.addEventListener('touchend', onStop);

  render();

  return {
    el: root,
    update(next) {
      state = { ...state, ...next };
      render();
    },
    destroy() {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onStop);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onStop);
      clearEl(root);
    },
  };
}

export function createDocumentPrintModal({ document: doc, initialPageIndex = 0, onClose } = {}) {
  let printScope = 'all';
  let selectedPageIndex = initialPageIndex;
  const resolvedUrls = {};
  let cancelled = false;

  const backdrop = el('div', { className: 'q-modal-backdrop printable-document-modal' });

  async function resolveMissingUrls() {
    if (!doc?.pdfFileId) return;
    const targets = printScope === 'all' ? doc.pages : [doc.pages[selectedPageIndex] || doc.pages[0]];
    for (const p of targets) {
      if (cancelled) break;
      if (p && !p.imageUrl && !resolvedUrls[p.pageNumber]) {
        const url = await ensurePdfPageRendered(doc.pdfFileId, p.pageNumber, 1.15);
        if (!cancelled && url) {
          resolvedUrls[p.pageNumber] = url;
          render();
        }
      }
    }
  }

  function handlePrint() {
    document.body.classList.add('in-print-mode');
    const cleanup = () => {
      document.body.classList.remove('in-print-mode');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    setTimeout(() => {
      window.print();
      setTimeout(cleanup, 1000);
    }, 150);
  }

  function render() {
    clearEl(backdrop);
    const lang = getLanguage();
    const subjectInfo = getSubjectInfo(doc?.subject);
    const pagesToPrint = printScope === 'all' ? (doc?.pages || []) : [doc?.pages?.[selectedPageIndex] || doc?.pages?.[0]].filter(Boolean);
    const gradeLabel = getGradeLabel(doc?.grade, lang);
    const subjectLabel = lang === 'en' ? subjectInfo.nameEn : subjectInfo.nameAr;

    const dialog = el('div', { className: 'q-modal-dialog modal-xl print-document-dialog' });

    dialog.appendChild(el('div', {
      className: 'no-print flex items-center justify-between gap-3 p-4',
      style: { background: 'linear-gradient(135deg, #6d28d9, #4338ca)', color: '#ffffff' },
    }, [
      el('div', { className: 'flex items-center gap-3' }, [
        icon('Printer', 22),
        el('div', null, [
          el('div', { className: 'text-xs font-black', style: { opacity: '0.85' } }, `${t('وضع طباعة المذكرة', 'Print Mode')} • ${gradeLabel}`),
          el('div', { className: 'text-base font-black' }, doc?.title || ''),
        ]),
      ]),
      el('div', { className: 'flex items-center gap-2' }, [
        el('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: handlePrint }, [icon('Printer', 15), el('span', null, t('بدء الطباعة الآن', 'Print Now'))]),
        el('button', { type: 'button', className: 'btn btn-icon', style: { background: 'rgba(255,255,255,0.2)', color: '#fff' }, onClick: () => onClose?.() }, icon('X', 18)),
      ]),
    ]));

    dialog.appendChild(el('div', {
      className: 'no-print p-3 flex flex-wrap items-center justify-between gap-2',
      style: { borderBottom: '1px solid var(--border-color)', background: 'var(--bg-surface)' },
    }, [
      el('div', { className: 'flex items-center gap-2' }, [
        el('button', {
          type: 'button',
          className: `btn btn-sm ${printScope === 'all' ? 'btn-indigo' : 'btn-outline'}`,
          onClick: () => { printScope = 'all'; resolveMissingUrls(); render(); },
        }, t(`كل الصفحات (${doc?.pages?.length || 1})`, `All Pages (${doc?.pages?.length || 1})`)),
        el('button', {
          type: 'button',
          className: `btn btn-sm ${printScope === 'single' ? 'btn-indigo' : 'btn-outline'}`,
          onClick: () => { printScope = 'single'; resolveMissingUrls(); render(); },
        }, t(`الصفحة الحالية (${selectedPageIndex + 1})`, `Current Page (${selectedPageIndex + 1})`)),
      ]),
      el('span', { className: 'text-xs font-bold text-muted' }, `${subjectLabel} • ${gradeLabel}`),
    ]));

    const area = el('div', { className: 'q-modal-body printable-document-area flex flex-col gap-4' });
    for (const p of pagesToPrint) {
      const src = p.imageUrl || resolvedUrls[p.pageNumber];
      const sheet = el('div', {
        className: 'print-page-break q-panel p-4 flex flex-col gap-3',
        style: { background: '#ffffff', color: '#0f172a' },
      }, [
        el('div', {
          className: 'print-sheet-header flex items-center justify-between pb-2',
          style: { borderBottom: '1px solid #cbd5e1', fontSize: '0.78rem', fontWeight: '800' },
        }, [
          el('span', null, `${doc?.title || ''} — ${subjectLabel}`),
          el('span', null, t(`صفحة ${p.pageNumber}`, `Page ${p.pageNumber}`)),
        ]),
        src
          ? setSafeImageSrc(el('img', { alt: `Page ${p.pageNumber}`, style: { maxWidth: '100%', height: 'auto', marginInline: 'auto' } }), src)
          : el('div', { className: 'text-center p-6 text-muted' }, t('جاري تجهيز الصفحة للطباعة...', 'Preparing page for print...')),
      ]);
      area.appendChild(sheet);
    }

    dialog.appendChild(area);
    backdrop.appendChild(dialog);
  }

  resolveMissingUrls();
  render();

  return {
    el: backdrop,
    destroy() {
      cancelled = true;
      document.body.classList.remove('in-print-mode');
      clearEl(backdrop);
    },
  };
}

const NOTE_COLOR_STYLES = {
  amber: { bg: 'rgba(245,158,11,0.12)', border: 'rgba(245,158,11,0.45)', dot: '#f59e0b' },
  emerald: { bg: 'rgba(16,185,129,0.12)', border: 'rgba(16,185,129,0.45)', dot: '#10b981' },
  blue: { bg: 'rgba(14,165,233,0.12)', border: 'rgba(14,165,233,0.45)', dot: '#0284c7' },
  purple: { bg: 'rgba(168,85,247,0.12)', border: 'rgba(168,85,247,0.45)', dot: '#9333ea' },
  rose: { bg: 'rgba(244,63,94,0.12)', border: 'rgba(244,63,94,0.45)', dot: '#e11d48' },
};

export function createQuickNotesSidebar({ document: currentDoc, currentPageNumber = 1, onNavigateToPage, onClose } = {}) {
  let state = { currentDoc, currentPageNumber };
  let notes = [];
  let filterMode = 'all';
  let newContent = '';
  let selectedColor = 'amber';
  let attachToPage = true;
  let confirmDeleteId = null;

  const aside = el('aside', { className: 'viewer-sidebar no-print' });

  const unsub = currentDoc?.id
    ? subscribeToDocumentQuickNotes(currentDoc.id, (items) => {
        notes = Array.isArray(items) ? items : [];
        render();
      })
    : () => {};

  function render() {
    clearEl(aside);

    aside.appendChild(el('div', {
      className: 'p-4 flex items-center justify-between',
      style: { borderBottom: '1px solid var(--border-color)', background: 'var(--bg-surface)' },
    }, [
      el('div', { className: 'flex items-center gap-2 font-black text-sm' }, [
        icon('StickyNote', 18),
        el('span', null, t('ملاحظات المذكرة السريعة', 'Quick Booklet Notes')),
        el('span', { className: 'q-badge badge-amber' }, String(notes.length)),
      ]),
      el('div', { className: 'flex items-center gap-1' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-icon',
          title: t('طباعة الملاحظات', 'Print Notes'),
          onClick: () => window.print(),
        }, icon('Printer', 16)),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-icon',
          onClick: () => onClose?.(),
        }, icon('X', 17)),
      ]),
    ]));

    const body = el('div', { className: 'p-4 flex flex-col gap-3 flex-1', style: { overflowY: 'auto' } });

    body.appendChild(el('div', { className: 'flex gap-2' }, [
      el('button', {
        type: 'button',
        className: `btn btn-sm flex-1 ${filterMode === 'all' ? 'btn-primary' : 'btn-outline'}`,
        onClick: () => { filterMode = 'all'; render(); },
      }, t('كل الملاحظات', 'All Notes')),
      el('button', {
        type: 'button',
        className: `btn btn-sm flex-1 ${filterMode === 'current' ? 'btn-primary' : 'btn-outline'}`,
        onClick: () => { filterMode = 'current'; render(); },
      }, t(`صفحة ${state.currentPageNumber}`, `Page ${state.currentPageNumber}`)),
    ]));

    const form = el('form', {
      className: 'p-3 rounded-2xl border flex flex-col gap-2',
      style: { background: 'var(--bg-surface)' },
      onSubmit: async (e) => {
        e.preventDefault();
        if (!newContent.trim() || !state.currentDoc?.id) return;
        const note = {
          id: 'note_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
          userId: auth.currentUser?.uid || 'guest_user',
          docId: state.currentDoc.id,
          content: newContent.trim(),
          pageNumber: attachToPage ? state.currentPageNumber : undefined,
          color: selectedColor,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        newContent = '';
        await saveQuickNoteToFirestore(note).catch(() => {});
      },
    }, [
      el('textarea', {
        rows: '2',
        className: 'q-textarea',
        value: newContent,
        placeholder: t('أضف ملاحظة أو ملخصاً سريعاً...', 'Add a quick note or summary...'),
        onInput: (e) => { newContent = e.target.value; },
      }),
      el('div', { className: 'flex items-center justify-between gap-2' }, [
        el('div', { className: 'flex items-center gap-1' }, Object.entries(NOTE_COLOR_STYLES).map(([cid, st]) =>
          el('button', {
            type: 'button',
            style: {
              width: '1.15rem',
              height: '1.15rem',
              borderRadius: '9999px',
              background: st.dot,
              border: selectedColor === cid ? '2px solid var(--text-primary)' : 'none',
            },
            onClick: () => { selectedColor = cid; render(); },
          })
        )),
        el('label', { className: 'flex items-center gap-1 text-xs font-bold', style: { cursor: 'pointer' } }, [
          el('input', {
            type: 'checkbox',
            checked: attachToPage,
            onChange: (e) => { attachToPage = e.target.checked; },
          }),
          el('span', null, t(`ربط بصفحة ${state.currentPageNumber}`, `Page ${state.currentPageNumber}`)),
        ]),
      ]),
      el('button', { type: 'submit', className: 'btn btn-primary btn-sm w-full' }, [
        icon('Plus', 14),
        el('span', null, t('حفظ الملاحظة', 'Save Note')),
      ]),
    ]);
    body.appendChild(form);

    const filtered = filterMode === 'current'
      ? notes.filter((n) => n.pageNumber === state.currentPageNumber)
      : notes;

    if (filtered.length === 0) {
      body.appendChild(el('div', { className: 'text-center text-xs text-muted py-4' }, t('لا توجد ملاحظات مسجلة بعد', 'No notes saved yet')));
    } else {
      for (const n of filtered) {
        const st = NOTE_COLOR_STYLES[n.color] || NOTE_COLOR_STYLES.amber;
        body.appendChild(el('div', {
          className: 'p-3 rounded-2xl border flex flex-col gap-2',
          style: { background: st.bg, borderColor: st.border },
        }, [
          el('div', { className: 'flex items-center justify-between gap-2' }, [
            n.pageNumber
              ? el('button', {
                  type: 'button',
                  className: 'q-badge badge-slate',
                  onClick: () => onNavigateToPage?.(n.pageNumber),
                }, t(`صفحة ${n.pageNumber}`, `Page ${n.pageNumber}`))
              : el('span', { className: 'q-badge badge-slate' }, t('ملاحظة عامة', 'General')),
            el('button', {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              style: { color: '#e11d48', padding: '0.15rem 0.4rem' },
              onClick: async () => {
                if (confirmDeleteId !== n.id) {
                  confirmDeleteId = n.id;
                  render();
                  return;
                }
                confirmDeleteId = null;
                await deleteQuickNoteFromFirestore(state.currentDoc.id, n.id).catch(() => {});
              },
            }, confirmDeleteId === n.id ? t('تأكيد؟', 'Confirm?') : icon('Trash2', 13)),
          ]),
          el('p', { className: 'text-xs font-bold', style: { margin: 0, whiteSpace: 'pre-wrap', lineHeight: '1.6' } }, n.content),
        ]));
      }
    }

    aside.appendChild(body);
  }

  render();

  return {
    el: aside,
    update(next) {
      state = { ...state, ...next };
      render();
    },
    destroy() {
      unsub?.();
      clearEl(aside);
    },
  };
}
