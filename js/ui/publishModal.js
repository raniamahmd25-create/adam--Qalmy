import { el, clearEl, setSafeImageSrc, getLanguage, t, SUBJECTS, DOC_TYPES, EDUCATIONAL_GRADES } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { StorageService } from '../services/storage.js';
import { auth, isRealImageUrl } from '../services/firebase.js';
import {
  loadPdfInstantly,
  processImagesToPages,
  createBlankPage,
  rotatePageImage,
  ensurePdfPageRendered,
} from '../services/fileProcessor.js';

export function createPublishModal({ onClose, onPublished } = {}) {
  const activeProfile = StorageService.getActiveProfile();
  const authed = auth.currentUser;
  const defaultAuthor =
    (authed && activeProfile.id === authed.uid ? activeProfile.name : '') ||
    authed?.displayName ||
    activeProfile.name ||
    'طالب متميز';

  let title = '';
  let subject = 'arabic';
  let customSubjectName = '';
  let docType = 'revision';
  let grade = activeProfile.grade || 'الصف الخامس الابتدائي';
  let term = 'term1';
  let author = defaultAuthor;
  let description = '';
  let tags = '';

  let pages = [];
  let pdfFileId = '';
  let isProcessing = false;
  let statusMsg = '';
  let errorMsg = '';

  // Page Inspector Modal State
  let inspectingPageIdx = null;
  let inspectorZoom = 1;
  let inspectorHydratedUrl = '';

  const backdrop = el('div', {
    className: 'q-modal-backdrop anim-fade-in',
    onClick: (e) => { if (e.target === backdrop && inspectingPageIdx === null) onClose?.(); },
  });

  async function handlePdfUpload(file) {
    if (!file) return;
    isProcessing = true;
    errorMsg = '';
    statusMsg = t('جاري قراءة وتجهيز ملف PDF بأمان...', 'Loading and preparing PDF safely...');
    render();
    try {
      const result = await loadPdfInstantly(file);
      pdfFileId = result.pdfFileId || '';
      pages = result.pages || [];
      if (!title.trim()) {
        title = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ');
      }
      statusMsg = t(`تم تجهيز ${pages.length} صفحة بنجاح ✅`, `Prepared ${pages.length} pages ✅`);
    } catch {
      errorMsg = t('تعذر قراءة ملف PDF، جرب ملفاً آخر أو أضف صوراً.', 'Failed to read PDF, try another file or images.');
    } finally {
      isProcessing = false;
      render();
    }
  }

  async function handleImagesUpload(files) {
    if (!files || !files.length) return;
    isProcessing = true;
    errorMsg = '';
    statusMsg = t('جاري معالجة الصور...', 'Processing images...');
    render();
    try {
      const added = await processImagesToPages(Array.from(files));
      const base = pages.length;
      const renumbered = added.map((p, idx) => ({ ...p, pageNumber: base + idx + 1 }));
      pages = [...pages, ...renumbered];
      statusMsg = t(`تمت إضافة ${renumbered.length} صفحة ✅`, `Added ${renumbered.length} pages ✅`);
    } catch {
      errorMsg = t('حدث خطأ أثناء معالجة الصور.', 'Failed to process images.');
    } finally {
      isProcessing = false;
      render();
    }
  }

  function addBlankPageAtEnd() {
    const nextNum = pages.length + 1;
    pages = [...pages, createBlankPage(nextNum, 'lined')];
    render();
  }

  function handleLoadSample() {
    const uid = auth.currentUser?.uid || activeProfile.id || 'guest_user';
    const sample = StorageService.createSampleArabicExam(uid);
    title = sample.title;
    subject = sample.subject;
    docType = sample.docType;
    grade = sample.grade;
    term = sample.term;
    author = sample.author;
    description = sample.description;
    tags = (sample.tags || []).join('، ');
    pages = sample.pages || [];
    pdfFileId = '';
    statusMsg = t('تم تحميل نموذج اختبار شهر أكتوبر الجاهز ✅', 'Loaded October sample exam ✅');
    render();
  }

  async function openInspector(idx) {
    inspectingPageIdx = idx;
    inspectorZoom = 1;
    inspectorHydratedUrl = '';
    render();
    const p = pages[idx];
    if (p && !isRealImageUrl(p.imageUrl) && pdfFileId) {
      const rendered = await ensurePdfPageRendered(pdfFileId, p.pageNumber, 1.35).catch(() => '');
      if (rendered && inspectingPageIdx === idx) {
        p.imageUrl = rendered;
        inspectorHydratedUrl = rendered;
        render();
      }
    }
  }

  function handlePublish() {
    if (!title.trim()) {
      errorMsg = t('يرجى كتابة عنوان المذكرة أو الكتاب أولاً', 'Please enter a title first');
      render();
      return;
    }
    if (pages.length === 0) {
      pages = [createBlankPage(1, 'lined')];
    }
    const uid = auth.currentUser?.uid || activeProfile.id || 'guest_user';
    const normalizedPages = pages.map((p, idx) => ({ ...p, pageNumber: idx + 1 }));
    const tagList = tags
      .split(/[,،]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const newDoc = {
      id: `doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      title: title.trim(),
      subject,
      customSubjectName: subject === 'custom' ? customSubjectName.trim() : undefined,
      docType,
      format: 'files',
      grade,
      term,
      author: author.trim() || defaultAuthor,
      authorPhoto: activeProfile.photoURL || auth.currentUser?.photoURL || '',
      description: description.trim(),
      tags: tagList,
      pages: normalizedPages,
      pdfFileId: pdfFileId || undefined,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      userId: uid,
      averageRating: 5,
      ratingsCount: 0,
      comments: [],
      bookmarks: [],
      isFavorite: false,
    };

    StorageService.saveDocument(newDoc);
    onPublished?.(newDoc);
    onClose?.();
  }

  function render() {
    clearEl(backdrop);
    const lang = getLanguage();

    const pdfInput = el('input', {
      type: 'file',
      accept: 'application/pdf,.pdf',
      style: { display: 'none' },
      onChange: (e) => {
        const f = e.target.files?.[0];
        if (f) handlePdfUpload(f);
        e.target.value = '';
      },
    });

    const imgInput = el('input', {
      type: 'file',
      accept: 'image/*',
      multiple: true,
      style: { display: 'none' },
      onChange: (e) => {
        if (e.target.files?.length) handleImagesUpload(e.target.files);
        e.target.value = '';
      },
    });

    const pagesPreview = el('div', {
      style: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))',
        gap: '0.65rem',
        maxHeight: '16rem',
        overflowY: 'auto',
        padding: '0.5rem',
        background: 'var(--bg-surface)',
        borderRadius: '1rem',
        border: '1px solid var(--border-color)',
      },
    });

    if (pages.length === 0) {
      pagesPreview.appendChild(el('div', {
        className: 'text-center text-xs text-muted p-4',
        style: { gridColumn: '1 / -1' },
      }, t('لم يتم إضافة صفحات بعد — ارفع ملف PDF أو صور أو أضف صفحة مسطرة جاهزة.', 'No pages added yet — upload a PDF, images, or add a lined blank page.')));
    } else {
      pages.forEach((p, idx) => {
        const thumb = isRealImageUrl(p.imageUrl)
          ? (() => {
              const im = el('img', {
                alt: `Page ${idx + 1}`,
                style: { width: '100%', height: '6.5rem', objectFit: 'cover', borderRadius: '0.6rem', background: '#ffffff' },
              });
              setSafeImageSrc(im, p.imageUrl);
              return im;
            })()
          : el('div', {
              className: 'flex flex-col items-center justify-center text-xs font-black text-muted',
              style: { height: '6.5rem', borderRadius: '0.6rem', background: 'var(--bg-card)', border: '1px dashed var(--border-color)' },
            }, [icon('FileText', 20), el('span', { className: 'mt-1' }, `#${idx + 1}`)]);

        pagesPreview.appendChild(el('div', {
          className: 'q-panel p-1-5 flex flex-col gap-1',
          style: { padding: '0.4rem' },
        }, [
          el('div', { style: { cursor: 'pointer', position: 'relative' }, onClick: () => openInspector(idx) }, [
            thumb,
            el('span', {
              style: {
                position: 'absolute',
                top: '0.25rem',
                insetInlineStart: '0.25rem',
                background: 'rgba(2,6,23,0.75)',
                color: '#ffffff',
                fontSize: '0.65rem',
                fontWeight: '900',
                padding: '0.1rem 0.35rem',
                borderRadius: '0.4rem',
              },
            }, String(idx + 1)),
          ]),
          el('div', { className: 'flex items-center justify-between gap-1' }, [
            el('button', {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              style: { padding: '0.15rem 0.35rem', fontSize: '0.68rem' },
              title: t('معاينة وتدوير', 'Inspect & Rotate'),
              onClick: () => openInspector(idx),
            }, icon('Eye', 13)),
            el('button', {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              style: { padding: '0.15rem 0.35rem', color: '#e11d48', fontSize: '0.68rem' },
              title: t('حذف الصفحة', 'Delete Page'),
              onClick: () => {
                pages = pages.filter((_, i) => i !== idx).map((pg, i) => ({ ...pg, pageNumber: i + 1 }));
                render();
              },
            }, icon('Trash2', 13)),
          ]),
        ]));
      });
    }

    const dialog = el('div', { className: 'q-modal-dialog modal-xl' }, [
      el('div', { className: 'q-modal-header' }, [
        el('div', { className: 'flex items-center gap-2' }, [
          el('div', { className: 'q-brand-logo' }, icon('BookOpen', 18)),
          el('div', null, [
            el('h2', { className: 'text-base font-black', style: { margin: 0 } }, t('نشر مذكرة أو كتاب جديد 📚', 'Publish New Note or Book 📚')),
            el('p', { className: 'text-xs text-muted', style: { margin: 0 } }, t('تُحفظ المذكرة على السحابة وتظهر لجميع طلاب المنصة فوراً', 'Saved to cloud & synced across all platform learners')),
          ]),
        ]),
        el('button', { type: 'button', className: 'btn btn-outline btn-icon', onClick: () => onClose?.() }, icon('X', 18)),
      ]),
      el('div', { className: 'q-modal-body flex flex-col gap-4' }, [
        pdfInput,
        imgInput,
        errorMsg ? el('div', { className: 'btn-soft-rose p-3 rounded-xl text-xs font-black' }, errorMsg) : null,
        statusMsg ? el('div', { className: 'btn-soft-emerald p-3 rounded-xl text-xs font-black' }, statusMsg) : null,

        // Upload Bar
        el('div', { className: 'flex flex-wrap gap-2' }, [
          el('button', {
            type: 'button',
            className: 'btn btn-primary',
            disabled: isProcessing,
            onClick: () => pdfInput.click(),
          }, [icon('Upload', 16), el('span', null, t('رفع ملف PDF سريع ⚡', 'Upload Fast PDF ⚡'))]),
          el('button', {
            type: 'button',
            className: 'btn btn-indigo',
            disabled: isProcessing,
            onClick: () => imgInput.click(),
          }, [icon('ImagePlus', 16), el('span', null, t('إضافة صور صفحات 🖼️', 'Add Page Images 🖼️'))]),
          el('button', {
            type: 'button',
            className: 'btn btn-outline',
            onClick: addBlankPageAtEnd,
          }, [icon('Plus', 16), el('span', null, t('إضافة صفحة مسطرة ✏️', 'Add Lined Page ✏️'))]),
          el('button', {
            type: 'button',
            className: 'btn btn-soft-amber',
            onClick: handleLoadSample,
          }, [icon('Sparkles', 16), el('span', null, t('تجربة نموذج جاهز 📝', 'Load Sample Exam 📝'))]),
        ]),

        // Metadata Grid
        el('div', { className: 'grid-2' }, [
          el('div', null, [
            el('label', { className: 'q-label' }, t('عنوان المذكرة / الكتاب *', 'Title *')),
            el('input', {
              type: 'text',
              className: 'q-input',
              value: title,
              placeholder: t('مثال: مذكرة مراجعة العلوم - الصف الخامس', 'e.g., Grade 5 Science Revision Booklet'),
              onInput: (e) => { title = e.target.value; },
            }),
          ]),
          el('div', null, [
            el('label', { className: 'q-label' }, t('اسم المؤلف / المعلم', 'Author / Teacher')),
            el('input', {
              type: 'text',
              className: 'q-input',
              value: author,
              onInput: (e) => { author = e.target.value; },
            }),
          ]),
        ]),

        el('div', { className: 'grid-3' }, [
          el('div', null, [
            el('label', { className: 'q-label' }, t('المادة الدراسية', 'Subject')),
            el('select', {
              className: 'q-select',
              value: subject,
              onChange: (e) => { subject = e.target.value; render(); },
            }, SUBJECTS.map((s) => el('option', { value: s.id, selected: subject === s.id }, lang === 'ar' ? s.nameAr : s.nameEn))),
          ]),
          el('div', null, [
            el('label', { className: 'q-label' }, t('التصنيف', 'Document Type')),
            el('select', {
              className: 'q-select',
              value: docType,
              onChange: (e) => { docType = e.target.value; },
            }, DOC_TYPES.map((dt) => el('option', { value: dt.id, selected: docType === dt.id }, lang === 'ar' ? dt.badgeLabel : dt.badgeLabelEn))),
          ]),
          el('div', null, [
            el('label', { className: 'q-label' }, t('الصف الدراسي', 'Educational Grade')),
            el('select', {
              className: 'q-select',
              value: grade,
              onChange: (e) => { grade = e.target.value; },
            }, EDUCATIONAL_GRADES.map((g) => el('option', { value: g.nameAr, selected: grade === g.nameAr }, lang === 'ar' ? g.nameAr : g.nameEn))),
          ]),
        ]),

        subject === 'custom' ? el('div', null, [
          el('label', { className: 'q-label' }, t('اسم المادة المخصصة', 'Custom Subject Name')),
          el('input', {
            type: 'text',
            className: 'q-input',
            value: customSubjectName,
            onInput: (e) => { customSubjectName = e.target.value; },
          }),
        ]) : null,

        el('div', { className: 'grid-2' }, [
          el('div', null, [
            el('label', { className: 'q-label' }, t('الفصل الدراسي', 'Term')),
            el('select', {
              className: 'q-select',
              value: term,
              onChange: (e) => { term = e.target.value; },
            }, [
              el('option', { value: 'term1', selected: term === 'term1' }, t('الفصل الدراسي الأول', 'First Term')),
              el('option', { value: 'term2', selected: term === 'term2' }, t('الفصل الدراسي الثاني', 'Second Term')),
              el('option', { value: 'full_year', selected: term === 'full_year' }, t('العام الكامل', 'Full Year')),
            ]),
          ]),
          el('div', null, [
            el('label', { className: 'q-label' }, t('كلمات مفتاحية (افصل بفاصلة)', 'Tags (comma separated)')),
            el('input', {
              type: 'text',
              className: 'q-input',
              value: tags,
              placeholder: t('مراجعة، سلاح التلميذ، أكتوبر', 'revision, October, exam'),
              onInput: (e) => { tags = e.target.value; },
            }),
          ]),
        ]),

        el('div', null, [
          el('label', { className: 'q-label' }, t('وصف مختصر للمذكرة', 'Short Description')),
          el('textarea', {
            className: 'q-textarea',
            rows: '2',
            value: description,
            placeholder: t('اكتب تفاصيل المحتوى ومواضيع المراجعة...', 'Describe the booklet contents...'),
            onInput: (e) => { description = e.target.value; },
          }),
        ]),

        el('div', null, [
          el('div', { className: 'flex items-center justify-between mb-2' }, [
            el('label', { className: 'q-label', style: { margin: 0 } }, t(`صفحات المذكرة (${pages.length})`, `Booklet Pages (${pages.length})`)),
            pages.length > 0 ? el('span', { className: 'text-xs text-muted' }, t('انقر على أي صفحة للمعاينة والتدوير', 'Click any page to inspect & rotate')) : null,
          ]),
          pagesPreview,
        ]),
      ]),
      el('div', { className: 'q-modal-footer' }, [
        el('button', { type: 'button', className: 'btn btn-outline', onClick: () => onClose?.() }, t('إلغاء', 'Cancel')),
        el('button', {
          type: 'button',
          className: 'btn btn-primary btn-lg',
          disabled: isProcessing,
          onClick: handlePublish,
        }, [icon('Check', 18), el('span', null, t('نشر المذكرة الآن 🚀', 'Publish Note Now 🚀'))]),
      ]),
    ]);

    backdrop.appendChild(dialog);

    // Optional Page Inspector Overlay
    if (inspectingPageIdx !== null && pages[inspectingPageIdx]) {
      const pageObj = pages[inspectingPageIdx];
      const imgUrl = inspectorHydratedUrl || pageObj.imageUrl;
      const inspModal = el('div', {
        className: 'q-modal-backdrop',
        style: { zIndex: '120' },
        onClick: (e) => { if (e.target === inspModal) { inspectingPageIdx = null; render(); } },
      }, [
        el('div', { className: 'q-modal-dialog modal-lg' }, [
          el('div', { className: 'q-modal-header' }, [
            el('h3', { className: 'text-sm font-black', style: { margin: 0 } }, t(`معاينة صفحة ${inspectingPageIdx + 1} من ${pages.length}`, `Inspect Page ${inspectingPageIdx + 1} of ${pages.length}`)),
            el('div', { className: 'flex items-center gap-2' }, [
              el('button', {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                onClick: () => { inspectorZoom = Math.min(2, inspectorZoom + 0.2); render(); },
              }, icon('ZoomIn', 15)),
              el('button', {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                onClick: () => { inspectorZoom = Math.max(0.6, inspectorZoom - 0.2); render(); },
              }, icon('ZoomOut', 15)),
              el('button', {
                type: 'button',
                className: 'btn btn-soft-amber btn-sm',
                onClick: async () => {
                  const rotated = await rotatePageImage(pageObj, 90);
                  pages[inspectingPageIdx] = rotated;
                  inspectorHydratedUrl = rotated.imageUrl;
                  render();
                },
              }, [icon('RotateCw', 15), el('span', null, t('تدوير', 'Rotate'))]),
              el('button', {
                type: 'button',
                className: 'btn btn-outline btn-icon',
                onClick: () => { inspectingPageIdx = null; render(); },
              }, icon('X', 16)),
            ]),
          ]),
          el('div', { className: 'q-modal-body text-center', style: { background: '#0f172a' } }, [
            isRealImageUrl(imgUrl)
              ? (() => {
                  const im = el('img', {
                    alt: 'Page Preview',
                    style: { maxWidth: '100%', transform: `scale(${inspectorZoom})`, transformOrigin: 'top center', borderRadius: '0.5rem', background: '#ffffff' },
                  });
                  setSafeImageSrc(im, imgUrl);
                  return im;
                })()
              : el('div', { className: 'p-6 text-xs text-muted' }, t('جاري تحميل معاينة الصفحة...', 'Loading page preview...')),
          ]),
        ]),
      ]);
      backdrop.appendChild(inspModal);
    }
  }

  render();

  return {
    el: backdrop,
    destroy() {
      clearEl(backdrop);
    },
  };
}

export function createPublishChoiceModal({
  onClose,
  onSelectDocument,
  onSelectVideo,
  onSelectQuiz,
  onSelectPost,
} = {}) {
  const backdrop = el('div', {
    className: 'q-modal-backdrop anim-fade-in',
    onClick: (e) => { if (e.target === backdrop) onClose?.(); },
  });

  function render() {
    clearEl(backdrop);

    const choices = [
      {
        title: t('نشر مذكرة / كتاب 📚', 'Publish Note / Book 📚'),
        sub: t('ملازم، ملخصات، كتب PDF أو صور صفحات جاهزة للقلم', 'Summaries, booklets, PDFs or page images for pen solving'),
        iconName: 'BookOpen',
        grad: 'linear-gradient(135deg, #f59e0b, #ea580c)',
        fg: '#020617',
        onClick: () => { onClose?.(); onSelectDocument?.(); },
      },
      {
        title: t('نشر فيديو / شورتس 🎬', 'Publish Video / Shorts 🎬'),
        sub: t('تصوير كاميرا مباشرة مع فلاتر أو رفع فيديو تعليمي سريع', 'Record live camera with filters or upload an educational video'),
        iconName: 'Film',
        grad: 'linear-gradient(135deg, #f43f5e, #e11d48)',
        fg: '#ffffff',
        onClick: () => { onClose?.(); onSelectVideo?.(); },
      },
      {
        title: t('نشر اختبار تفاعلي 📝', 'Publish Interactive Quiz 📝'),
        sub: t('أسئلة اختيار من متعدد بمؤقت وتصحيح فوري للطلاب', 'Multiple-choice questions with timer & instant grading'),
        iconName: 'Sparkles',
        grad: 'linear-gradient(135deg, #10b981, #059669)',
        fg: '#ffffff',
        onClick: () => { onClose?.(); onSelectQuiz?.(); },
      },
      {
        title: t('نشر منشور على صفحتي ✍️', 'Publish Profile Post ✍️'),
        sub: t('كتابة منشور مع خلفية مخصصة، صورة، أو أغنية / موسيقى', 'Write a post with custom background, photo, or audio track'),
        iconName: 'MessageSquarePlus',
        grad: 'linear-gradient(135deg, #6366f1, #7c3aed)',
        fg: '#ffffff',
        onClick: () => { onClose?.(); onSelectPost?.(); },
      },
    ];

    const dialog = el('div', { className: 'q-modal-dialog modal-lg' }, [
      el('div', { className: 'q-modal-header' }, [
        el('div', { className: 'flex items-center gap-2' }, [
          el('div', { className: 'q-brand-logo' }, icon('Plus', 18)),
          el('div', null, [
            el('h2', { className: 'text-base font-black', style: { margin: 0 } }, t('اختر نوع النشر الجديد ✨', 'Choose What to Publish ✨')),
            el('p', { className: 'text-xs text-muted', style: { margin: 0 } }, t('شارك مع زملائك وطلابك عبر منصة قلمي', 'Share educational content with Qalami community')),
          ]),
        ]),
        el('button', {
          type: 'button',
          className: 'btn btn-outline btn-icon',
          onClick: () => onClose?.(),
        }, icon('X', 18)),
      ]),
      el('div', { className: 'q-modal-body' }, [
        el('div', { className: 'grid-2' }, choices.map((c) =>
          el('button', {
            type: 'button',
            className: 'q-panel semantic-card p-5 flex flex-col items-start gap-3',
            style: { textAlign: 'start', cursor: 'pointer' },
            onClick: c.onClick,
          }, [
            el('div', {
              style: {
                width: '3rem',
                height: '3rem',
                borderRadius: '1rem',
                background: c.grad,
                color: c.fg,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              },
            }, icon(c.iconName, 22)),
            el('div', null, [
              el('div', { className: 'text-sm font-black mb-1' }, c.title),
              el('p', { className: 'text-xs text-muted', style: { margin: 0, lineHeight: '1.6' } }, c.sub),
            ]),
          ])
        )),
      ]),
    ]);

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
