import { el, clearEl, setSafeImageSrc, getLanguage, isRTL, t, SUBJECTS, EDUCATIONAL_GRADES } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { compressImageFilesToDataUrls } from '../core/imageUtils.js';
import { StorageService } from '../services/storage.js';
import { QuizService } from '../services/quizService.js';
import { auth } from '../services/firebase.js';

function createEmptyQuestion() {
  return {
    id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    questionText: '',
    choices: ['', '', '', ''],
    correctIndex: 0,
    timeLimitSeconds: 0,
  };
}

export function createPublishQuizModal({ onClose, onPublished } = {}) {
  const activeProfile = StorageService.getActiveProfile();
  let step = 1; // 1 = general settings, 2 = question builder
  let title = '';
  let description = '';
  let subject = 'arabic';
  let grade = activeProfile.grade || 'الصف الخامس الابتدائي';
  let availabilityType = 'always';
  let expiresAt = '';
  let questionCount = 3;
  let questions = [createEmptyQuestion(), createEmptyQuestion(), createEmptyQuestion()];
  let activeQIdx = 0;
  let errorMsg = '';
  let isGeneratingAi = false;
  let attachedImages = [];
  let isProcessingImages = false;
  let isDestroyed = false;

  const backdrop = el('div', {
    className: 'q-modal-backdrop anim-fade-in',
    onClick: (e) => { if (e.target === backdrop) onClose?.(); },
  });

  function syncQuestionArrayLength(count) {
    const clean = Math.max(1, Math.min(30, Number(count) || 1));
    questionCount = clean;
    while (questions.length < clean) questions.push(createEmptyQuestion());
    if (questions.length > clean) questions = questions.slice(0, clean);
    if (activeQIdx >= questions.length) activeQIdx = questions.length - 1;
  }

  function handleSaveQuiz() {
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (!q.questionText.trim()) {
        activeQIdx = i;
        errorMsg = t(`يرجى كتابة نص السؤال رقم ${i + 1}`, `Please enter text for question ${i + 1}`);
        render();
        return;
      }
      const validChoices = q.choices.map((c) => c.trim()).filter(Boolean);
      if (validChoices.length < 2) {
        activeQIdx = i;
        errorMsg = t(`أدخل خيارين على الأقل للسؤال رقم ${i + 1}`, `Enter at least 2 options for question ${i + 1}`);
        render();
        return;
      }
      if (!q.choices[q.correctIndex]?.trim()) {
        activeQIdx = i;
        errorMsg = t(`تأكد من أن الإجابة الصحيحة للسؤال ${i + 1} غير فارغة`, `Ensure the correct answer for question ${i + 1} is not empty`);
        render();
        return;
      }
    }

    const uid = auth.currentUser?.uid || activeProfile.id || 'guest_user';
    const authorName = (auth.currentUser && activeProfile.id === uid ? activeProfile.name : '') || auth.currentUser?.displayName || activeProfile.name || 'معلم';

    const cleanQuestions = questions.map((q) => {
      const indexed = q.choices.map((text, idx) => ({ text: text.trim(), isCorrect: idx === q.correctIndex })).filter((c) => c.text);
      const correctIndex = Math.max(0, indexed.findIndex((c) => c.isCorrect));
      const optionTexts = indexed.map((c) => c.text);
      return {
        id: q.id,
        questionText: q.questionText.trim(),
        options: optionTexts,
        choices: optionTexts,
        correctIndex,
        explanation: q.explanation ? String(q.explanation).trim() : '',
        timeLimitSeconds: Number(q.timeLimitSeconds) || 0,
      };
    });

    const resolvedExpires = availabilityType === 'temporary' && expiresAt ? new Date(expiresAt).toISOString() : undefined;
    const newQuiz = {
      id: `quiz_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      title: title.trim() || t('اختبار تفاعلي جديد', 'New Interactive Quiz'),
      description: description.trim(),
      subject,
      grade,
      durationMode: availabilityType === 'temporary' ? 'temporary' : 'always',
      availabilityType: availabilityType === 'temporary' ? 'temporary' : 'always',
      expireDate: resolvedExpires,
      expiresAt: resolvedExpires,
      totalQuestions: cleanQuestions.length,
      questions: cleanQuestions,
      userId: uid,
      author: authorName,
      authorPhoto: activeProfile.photoURL || auth.currentUser?.photoURL || '',
      attemptsCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    QuizService.saveQuiz(newQuiz);
    onPublished?.(newQuiz);
    onClose?.();
  }

  async function handleAddImages(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && (!f.type || f.type.startsWith('image/')));
    if (files.length === 0 || isDestroyed) return;
    const remaining = Math.max(0, 6 - attachedImages.length);
    if (remaining <= 0) {
      errorMsg = t('الحد الأقصى 6 صور.', 'Maximum 6 photos.');
      render();
      return;
    }
    isProcessingImages = true;
    errorMsg = '';
    render();
    try {
      const urls = await compressImageFilesToDataUrls(files, { maxFiles: remaining, maxDim: 1152, quality: 0.8 });
      if (!isDestroyed && urls.length > 0) {
        attachedImages = [...attachedImages, ...urls].slice(0, 6);
      }
    } catch {
      if (!isDestroyed) errorMsg = t('تعذر قراءة الصورة.', 'Could not read image.');
    } finally {
      isProcessingImages = false;
      if (!isDestroyed) render();
    }
  }

  async function generateWithGemini() {
    if (isGeneratingAi || isProcessingImages) return;
    isGeneratingAi = true;
    errorMsg = '';
    render();
    try {
      const lang = getLanguage();
      const subjObj = SUBJECTS.find((s) => s.id === subject);
      const subjectName = subjObj ? (lang === 'ar' ? subjObj.nameAr : subjObj.nameEn) : subject;
      const requestedCount = Math.max(3, Math.min(15, Number(questionCount) || 5));

      const res = await fetch('/api/ai-generate-quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subjectId: subject,
          subjectName,
          topic: title.trim() || description.trim() || '',
          term: 'both',
          difficulty: 'mixed',
          questionCount: requestedCount,
          questionStyle: 'mixed',
          timePerQuestion: 0,
          grade,
          language: lang,
          images: attachedImages,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (isDestroyed) return;
      if (!res.ok || !data?.quiz?.questions?.length) {
        throw new Error(data?.error || t('تعذر توليد الأسئلة عبر OpenAI Gemini حالياً.', 'Could not generate questions with OpenAI Gemini right now.'));
      }

      if (!title.trim() && data.quiz.title) title = data.quiz.title;
      if (!description.trim() && data.quiz.description) description = data.quiz.description;

      questions = data.quiz.questions.map((q, idx) => {
        const opts = Array.isArray(q.options) && q.options.length >= 2
          ? q.options
          : (Array.isArray(q.choices) ? q.choices : ['', '', '', '']);
        return {
          id: q.id || `q_${Date.now()}_${idx}`,
          questionText: q.questionText || '',
          choices: [...opts],
          correctIndex: Number.isInteger(q.correctIndex) ? q.correctIndex : 0,
          explanation: q.explanation || '',
          timeLimitSeconds: Number(q.timeLimitSeconds) || 0,
        };
      });
      questionCount = questions.length;
      activeQIdx = 0;
      step = 2;
    } catch (err) {
      if (isDestroyed) return;
      errorMsg = err?.message || t('حدث خطأ أثناء الاتصال بـ OpenAI Gemini', 'OpenAI Gemini request failed');
    } finally {
      isGeneratingAi = false;
      if (!isDestroyed) render();
    }
  }

  function render() {
    clearEl(backdrop);
    const lang = getLanguage();
    const q = questions[activeQIdx] || questions[0];

    let bodyContent;
    if (step === 1) {
      bodyContent = el('div', { className: 'flex flex-col gap-4' }, [
        el('div', null, [
          el('label', { className: 'q-label' }, t('عنوان الاختبار التفاعلي *', 'Quiz Title *')),
          el('input', {
            type: 'text',
            className: 'q-input',
            value: title,
            placeholder: t('مثال: اختبار شهر نوفمبر في النحو والرياضيات', 'e.g., November Monthly Grammar Quiz'),
            onInput: (e) => { title = e.target.value; },
          }),
        ]),
        el('div', { className: 'grid-2' }, [
          el('div', null, [
            el('label', { className: 'q-label' }, t('المادة', 'Subject')),
            el('select', {
              className: 'q-select',
              value: subject,
              onChange: (e) => { subject = e.target.value; },
            }, SUBJECTS.map((s) => el('option', { value: s.id, selected: subject === s.id }, lang === 'ar' ? s.nameAr : s.nameEn))),
          ]),
          el('div', null, [
            el('label', { className: 'q-label' }, t('الصف الدراسي', 'Grade')),
            el('select', {
              className: 'q-select',
              value: grade,
              onChange: (e) => { grade = e.target.value; },
            }, EDUCATIONAL_GRADES.map((g) => el('option', { value: g.nameAr, selected: grade === g.nameAr }, lang === 'ar' ? g.nameAr : g.nameEn))),
          ]),
        ]),
        el('div', { className: 'grid-2' }, [
          el('div', null, [
            el('label', { className: 'q-label' }, t('عدد الأسئلة', 'Questions Count')),
            el('input', {
              type: 'number',
              min: '1',
              max: '30',
              className: 'q-input',
              value: String(questionCount),
              onInput: (e) => syncQuestionArrayLength(e.target.value),
            }),
          ]),
          el('div', null, [
            el('label', { className: 'q-label' }, t('مدة الإتاحة', 'Availability')),
            el('select', {
              className: 'q-select',
              value: availabilityType,
              onChange: (e) => { availabilityType = e.target.value; render(); },
            }, [
              el('option', { value: 'always', selected: availabilityType === 'always' }, t('متاح دائماً ♾️', 'Always Available ♾️')),
              el('option', { value: 'temporary', selected: availabilityType === 'temporary' }, t('مؤقت بتاريخ انتهاء ⏳', 'Temporary Deadline ⏳')),
            ]),
          ]),
        ]),
        availabilityType === 'temporary' ? el('div', null, [
          el('label', { className: 'q-label' }, t('ينتهي الاختبار في:', 'Expires At:')),
          el('input', {
            type: 'datetime-local',
            className: 'q-input',
            value: expiresAt,
            onChange: (e) => { expiresAt = e.target.value; },
          }),
        ]) : null,
        el('div', null, [
          el('label', { className: 'q-label' }, t('وصف أو تعليمات للطلاب', 'Description / Instructions')),
          el('textarea', {
            className: 'q-textarea',
            rows: '2',
            value: description,
            onInput: (e) => { description = e.target.value; },
          }),
        ]),
        (() => {
          const multiFileInput = el('input', {
            type: 'file',
            accept: 'image/*',
            multiple: true,
            style: { display: 'none' },
            onChange: (e) => {
              if (e.target?.files?.length) void handleAddImages(e.target.files);
              e.target.value = '';
            },
          });
          const cameraInput = el('input', {
            type: 'file',
            accept: 'image/*',
            capture: 'environment',
            style: { display: 'none' },
            onChange: (e) => {
              if (e.target?.files?.length) void handleAddImages(e.target.files);
              e.target.value = '';
            },
          });
          return el('div', {
            className: 'p-3 rounded-2xl border flex flex-col gap-2',
            style: {
              borderStyle: 'dashed',
              borderColor: attachedImages.length > 0 ? '#10b981' : 'var(--border-color)',
              background: attachedImages.length > 0 ? 'rgba(16, 185, 129, 0.06)' : 'var(--bg-surface)',
            },
          }, [
            multiFileInput,
            cameraInput,
            el('div', { className: 'flex flex-wrap items-center justify-between gap-2' }, [
              el('span', { className: 'text-xs font-black' }, t('صور الكتاب أو الملخص لتوليد الأسئلة بالذكاء الاصطناعي (اختياري) 📸', 'Photos for AI Question Generation (Optional) 📸')),
              attachedImages.length > 0
                ? el('span', { className: 'q-badge badge-emerald' }, `${attachedImages.length} / 6`)
                : null,
            ]),
            el('div', { className: 'flex flex-wrap items-center gap-2' }, [
              el('button', {
                type: 'button',
                className: 'btn btn-soft-indigo btn-sm',
                disabled: isProcessingImages || isGeneratingAi || attachedImages.length >= 6,
                onClick: () => multiFileInput.click(),
              }, [icon('ImagePlus', 14), el('span', null, t('اختيار صور', 'Upload Photos'))]),
              el('button', {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                disabled: isProcessingImages || isGeneratingAi || attachedImages.length >= 6,
                onClick: () => cameraInput.click(),
              }, [icon('Camera', 14), el('span', null, t('تصوير', 'Camera'))]),
              attachedImages.length > 0 ? el('button', {
                type: 'button',
                className: 'btn btn-soft-rose btn-sm',
                disabled: isGeneratingAi,
                onClick: () => { attachedImages = []; render(); },
              }, [icon('Trash2', 13), el('span', null, t('مسح', 'Clear'))]) : null,
            ]),
            attachedImages.length > 0
              ? el('div', { className: 'flex flex-wrap gap-2' }, attachedImages.map((imgUrl, idx) => {
                  const thumb = el('img', {
                    alt: t(`صورة ${idx + 1}`, `Photo ${idx + 1}`),
                    style: { width: '3.75rem', height: '3.75rem', objectFit: 'cover', borderRadius: '0.65rem', border: '1px solid var(--border-color)' },
                  });
                  setSafeImageSrc(thumb, imgUrl);
                  return el('div', { style: { position: 'relative' } }, [
                    thumb,
                    el('button', {
                      type: 'button',
                      className: 'btn btn-rose btn-icon',
                      style: { position: 'absolute', top: '-0.3rem', insetInlineEnd: '-0.3rem', width: '1.2rem', height: '1.2rem', minWidth: '1.2rem', padding: '0', borderRadius: '9999px' },
                      onClick: () => { attachedImages = attachedImages.filter((_, i) => i !== idx); render(); },
                    }, icon('X', 10)),
                  ]);
                }))
              : null,
          ]);
        })(),
      ]);
    } else {
      bodyContent = el('div', { className: 'flex flex-col gap-4' }, [
        // Question pills nav
        el('div', { className: 'flex flex-wrap gap-1-5' }, questions.map((item, idx) =>
          el('button', {
            type: 'button',
            className: `btn btn-sm ${idx === activeQIdx ? 'btn-emerald' : item.questionText.trim() ? 'btn-soft-emerald' : 'btn-outline'}`,
            onClick: () => { activeQIdx = idx; errorMsg = ''; render(); },
          }, t(`سؤال ${idx + 1}`, `Q${idx + 1}`))
        )),

        el('div', { className: 'q-panel p-4 flex flex-col gap-3', style: { background: 'var(--bg-surface)' } }, [
          el('div', { className: 'flex flex-wrap items-center justify-between gap-2' }, [
            el('span', { className: 'font-black text-sm' }, t(`السؤال رقم ${activeQIdx + 1} من ${questions.length}`, `Question ${activeQIdx + 1} of ${questions.length}`)),
            el('div', { className: 'flex items-center gap-2' }, [
              el('label', { className: 'text-xs font-bold text-muted flex items-center gap-1' }, [
                icon('Clock', 13),
                el('span', null, t('مؤقت (ثانية، 0=مفتوح):', 'Timer (sec):')),
                el('input', {
                  type: 'number',
                  min: '0',
                  max: '300',
                  className: 'q-input',
                  style: { width: '4.5rem', padding: '0.25rem 0.45rem', fontSize: '0.78rem' },
                  value: String(q.timeLimitSeconds || 0),
                  onInput: (e) => { q.timeLimitSeconds = Math.max(0, Number(e.target.value) || 0); },
                }),
              ]),
              questions.length > 1 ? el('button', {
                type: 'button',
                className: 'btn btn-soft-rose btn-sm',
                onClick: () => {
                  questions = questions.filter((_, i) => i !== activeQIdx);
                  questionCount = questions.length;
                  activeQIdx = Math.max(0, activeQIdx - 1);
                  render();
                },
              }, icon('Trash2', 14)) : null,
            ]),
          ]),

          el('textarea', {
            className: 'q-textarea',
            rows: '2',
            value: q.questionText,
            placeholder: t('اكتب نص السؤال هنا...', 'Enter the question text here...'),
            onInput: (e) => { q.questionText = e.target.value; },
          }),

          el('div', { className: 'flex flex-col gap-2' }, [
            el('div', { className: 'flex items-center justify-between' }, [
              el('span', { className: 'q-label', style: { margin: 0 } }, t('الاختيارات (اضغط الدائرة لتحديد الإجابة الصحيحة)', 'Choices (click circle to mark correct)')),
              q.choices.length < 6 ? el('button', {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                onClick: () => { q.choices.push(''); render(); },
              }, [icon('Plus', 14), el('span', null, t('إضافة اختيار', 'Add Option'))]) : null,
            ]),
            ...q.choices.map((ch, cIdx) =>
              el('div', { className: 'flex items-center gap-2' }, [
                el('button', {
                  type: 'button',
                  className: `btn btn-icon ${q.correctIndex === cIdx ? 'btn-emerald' : 'btn-outline'}`,
                  title: t('تحديد كإجابة صحيحة', 'Mark as correct answer'),
                  onClick: () => { q.correctIndex = cIdx; render(); },
                }, icon(q.correctIndex === cIdx ? 'CheckCircle2' : 'Circle', 16)),
                el('input', {
                  type: 'text',
                  className: 'q-input flex-1',
                  value: ch,
                  placeholder: t(`الاختيار ${cIdx + 1}`, `Option ${cIdx + 1}`),
                  onInput: (e) => { q.choices[cIdx] = e.target.value; },
                }),
                q.choices.length > 2 ? el('button', {
                  type: 'button',
                  className: 'btn btn-ghost btn-icon',
                  style: { color: '#e11d48' },
                  onClick: () => {
                    q.choices.splice(cIdx, 1);
                    if (q.correctIndex >= q.choices.length) q.correctIndex = 0;
                    render();
                  },
                }, icon('X', 15)) : null,
              ])
            ),
          ]),
        ]),
      ]);
    }

    const footerButtons = step === 1
      ? [
          el('button', { type: 'button', className: 'btn btn-outline', disabled: isGeneratingAi, onClick: () => onClose?.() }, t('إلغاء', 'Cancel')),
          el('button', {
            type: 'button',
            className: 'btn btn-indigo',
            disabled: isGeneratingAi || isProcessingImages,
            onClick: () => void generateWithGemini(),
          }, [
            icon(isGeneratingAi ? 'Loader2' : 'Brain', 16, isGeneratingAi ? { className: 'anim-spin' } : {}),
            el('span', null, isGeneratingAi
              ? (attachedImages.length > 0 ? t('جاري قراءة الصور وتوليد الأسئلة...', 'Reading photos & generating...') : t('جاري التوليد بـ OpenAI Gemini...', 'Generating with OpenAI Gemini...'))
              : (attachedImages.length > 0 ? t(`توليد من ${attachedImages.length} صورة بـ OpenAI Gemini ⚡`, `Generate from ${attachedImages.length} Photo(s) ⚡`) : t('توليد الأسئلة بـ OpenAI Gemini 🧠✨', 'Auto-Generate with OpenAI Gemini 🧠✨'))),
          ]),
          el('button', {
            type: 'button',
            className: 'btn btn-emerald btn-lg',
            disabled: isGeneratingAi,
            onClick: () => {
              if (!title.trim()) {
                errorMsg = t('يرجى كتابة عنوان الاختبار أولاً', 'Please enter a quiz title first');
                render();
                return;
              }
              errorMsg = '';
              step = 2;
              render();
            },
          }, [el('span', null, t('التالي: كتابة الأسئلة', 'Next: Add Questions')), icon(isRTL() ? 'ArrowLeft' : 'ArrowRight', 16)]),
        ]
      : [
          el('button', {
            type: 'button',
            className: 'btn btn-outline',
            onClick: () => { step = 1; errorMsg = ''; render(); },
          }, t('رجوع للإعدادات', 'Back to Settings')),
          activeQIdx < questions.length - 1
            ? el('button', {
                type: 'button',
                className: 'btn btn-indigo',
                onClick: () => { activeQIdx += 1; errorMsg = ''; render(); },
              }, t('السؤال التالي', 'Next Question'))
            : null,
          el('button', {
            type: 'button',
            className: 'btn btn-emerald btn-lg',
            onClick: handleSaveQuiz,
          }, [icon('Check', 18), el('span', null, t('خلصت • نشر الاختبار 🎉', 'Finish & Publish 🎉'))]),
        ];

    const dialog = el('div', { className: 'q-modal-dialog modal-lg' }, [
      el('div', { className: 'q-modal-header' }, [
        el('div', { className: 'flex items-center gap-2' }, [
          el('div', { className: 'q-brand-logo', style: { background: 'linear-gradient(135deg, #10b981, #059669)', color: '#fff' } }, icon('Sparkles', 18)),
          el('div', null, [
            el('h2', { className: 'text-base font-black', style: { margin: 0 } }, t('إنشاء اختبار تفاعلي جديد 📝', 'Create Interactive Quiz 📝')),
            el('p', { className: 'text-xs text-muted', style: { margin: 0 } }, step === 1 ? t('الخطوة 1: بيانات الاختبار', 'Step 1: Quiz Settings') : t('الخطوة 2: بناء الأسئلة والإجابات', 'Step 2: Build Questions')),
          ]),
        ]),
        el('button', { type: 'button', className: 'btn btn-outline btn-icon', onClick: () => onClose?.() }, icon('X', 18)),
      ]),
      el('div', { className: 'q-modal-body' }, [
        errorMsg ? el('div', { className: 'btn-soft-rose p-3 rounded-xl text-xs font-black mb-3' }, errorMsg) : null,
        bodyContent,
      ]),
      el('div', { className: 'q-modal-footer' }, footerButtons),
    ]);

    backdrop.appendChild(dialog);
  }

  render();

  return {
    el: backdrop,
    destroy() {
      isDestroyed = true;
      clearEl(backdrop);
    },
  };
}
