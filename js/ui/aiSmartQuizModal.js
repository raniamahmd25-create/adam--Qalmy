import confetti from 'canvas-confetti';
import { el, clearEl, setSafeImageSrc, getLanguage, isRTL, t, SUBJECTS, getSubjectInfo } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { compressImageFilesToDataUrls } from '../core/imageUtils.js';
import { StorageService } from '../services/storage.js';
import { QuizService } from '../services/quizService.js';
import { GamificationService, MistakesService } from '../services/gamificationService.js';
import { auth } from '../services/firebase.js';
import { unlockAudioNow, playAiAudioOrSpeech } from '../services/audioUnlock.js';

const GRADE5_SUBJECT_TOPICS = {
  arabic: [
    { ar: 'المبتدأ والخبر وعلامات رفعهما', en: 'Subject & Predicate Grammar' },
    { ar: 'الجملة الفعلية والفاعل والمفعول به', en: 'Verbal Sentence & Object' },
    { ar: 'الأسماء الموصولة وأسماء الإشارة', en: 'Relative & Demonstrative Pronouns' },
    { ar: 'المضاف إليه وعلامات الإعراب الفرعية', en: 'Genitive & Grammar Cases' },
    { ar: 'الهمزة المتوسطة والهمزة المتطرفة', en: 'Arabic Spelling & Hamza Rules' },
  ],
  math: [
    { ar: 'الكسور العشرية والقيمة المكانية', en: 'Decimals & Place Value' },
    { ar: 'جمع وطرح وضرب الكسور العشرية', en: 'Operations with Decimals' },
    { ar: 'قسمة الكسور العشرية والأعداد الصحيحة', en: 'Dividing Decimals & Whole Numbers' },
    { ar: 'العوامل والمضاعفات (ع.م.أ و م.م.أ)', en: 'Factors, Multiples, GCF & LCM' },
    { ar: 'المعادلات والمتغيرات والأنماط العددية', en: 'Equations, Variables & Patterns' },
  ],
  science: [
    { ar: 'احتياجات النبات والبناء الضوئي', en: 'Plant Needs & Photosynthesis' },
    { ar: 'انتقال الطاقة في السلاسل الغذائية', en: 'Energy Flow & Food Webs' },
    { ar: 'حالات المادة والجسيمات والتغيرات', en: 'States of Matter & Particles' },
    { ar: 'تفاعل الغلاف الحيوي والمائي ودورة الماء', en: 'Biosphere, Hydrosphere & Water Cycle' },
    { ar: 'الجاذبية وحركة الأجرام السماوية', en: 'Gravity & Celestial Motion' },
  ],
  social_studies: [
    { ar: 'موقع بلدي ومظاهر سطح مصر', en: 'Egypt Geography & Landforms' },
    { ar: 'المناخ والأقاليم والنبات الطبيعي', en: 'Climate & Natural Regions' },
    { ar: 'الموارد المائية والمعدنية ومصادر الطاقة', en: 'Water, Minerals & Energy Resources' },
    { ar: 'نشأة الحضارة المصرية وتاريخ مصر القديمة', en: 'Ancient Egyptian Civilization' },
    { ar: 'الإنتاج الاقتصادي ومشروعات التنمية', en: 'Economic Production & Development' },
  ],
  islamic_studies: [
    { ar: 'العبادات والسنن وأحكام الصلاة', en: 'Acts of Worship & Prayer Rulings' },
    { ar: 'السيرة النبوية والهجرة وبناء الدولة', en: 'Prophetic Biography & Migration' },
    { ar: 'أحكام التجويد والنون الساكنة والتنوين', en: 'Tajweed Rules' },
    { ar: 'الأخلاق الإسلامية والآداب القرآنية', en: 'Islamic Ethics & Manners' },
  ],
  connect: [
    { ar: 'Unit Vocabulary & Everyday Expressions', en: 'Unit Vocabulary & Everyday Expressions' },
    { ar: 'Present Simple, Past Simple & Countable Nouns', en: 'Present Simple, Past Simple & Countable Nouns' },
    { ar: 'Reading Comprehension & Short Dialogues', en: 'Reading Comprehension & Short Dialogues' },
  ],
  connect_plus: [
    { ar: 'Ecosystems, Nature & Science Vocabulary', en: 'Ecosystems, Nature & Science Vocabulary' },
    { ar: 'Past Continuous, Relative Clauses & Modals', en: 'Past Continuous, Relative Clauses & Modals' },
    { ar: 'Advanced Reading & Sentence Structure', en: 'Advanced Reading & Sentence Structure' },
  ],
  ict: [
    { ar: 'أدوات تكنولوجيا المعلومات وشبكات الكمبيوتر', en: 'ICT Tools & Computer Networks' },
    { ar: 'الأمان الرقمي وحماية البيانات وكلمات المرور', en: 'Digital Safety & Data Protection' },
    { ar: 'أدوات البحث الرقمي وبرنامج Excel والعروض', en: 'Digital Research & Spreadsheets' },
  ],
  custom: [
    { ar: 'مراجعة عامة شاملة للصف الخامس', en: 'Comprehensive Grade 5 Review' },
  ],
};

export function createAiSmartQuizModal({
  initialSubject = 'arabic',
  onClose,
  onQuizPublished,
} = {}) {
  const activeProfile = StorageService.getActiveProfile();
  let isDestroyed = false;

  // Generator config state
  let subjectId = SUBJECTS.some((s) => s.id === initialSubject) ? initialSubject : 'arabic';
  let topic = '';
  let term = 'both';
  let difficulty = 'mixed';
  let questionCount = 5;
  let questionStyle = 'mixed';
  let timePerQuestion = 0;
  let attachedImages = [];
  let isProcessingImages = false;
  let isDraggingFiles = false;

  // Generation & runner state
  let isGenerating = false;
  let errorMsg = '';
  let generatedQuiz = null;
  let hasPublishedQuiz = false;
  let qIndex = 0;
  let answers = {};
  let checkedMap = {};
  let quizFinished = false;
  let timeLeft = null;
  let timerId = null;

  // Gemini TTS voice readout state
  let speakingKey = null;
  let activeAudioHandle = null;

  const backdrop = el('div', {
    className: 'q-modal-backdrop anim-fade-in',
    onClick: (e) => { if (e.target === backdrop) close(); },
  });
  const dialog = el('div', { className: 'q-modal-dialog modal-lg' });
  const headerEl = el('div', {
    style: {
      padding: '1rem 1.35rem',
      background: 'linear-gradient(135deg, #7c3aed, #059669)',
      color: '#ffffff',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '0.75rem',
    },
  });
  const bodyEl = el('div', { className: 'q-modal-body flex flex-col gap-4' });

  function stopTimer() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function stopSpeech() {
    try { activeAudioHandle?.stop?.(); } catch {}
    activeAudioHandle = null;
    try { window.speechSynthesis?.cancel(); } catch {}
    speakingKey = null;
  }

  function close() {
    if (isDestroyed) return;
    destroy();
    onClose?.();
  }

  function startQuestionTimer() {
    stopTimer();
    const qs = generatedQuiz?.questions || [];
    const currentQ = qs[qIndex];
    const limit = Number(currentQ?.timeLimitSeconds || 0);
    if (!generatedQuiz || quizFinished || limit <= 0) {
      timeLeft = null;
      return;
    }
    timeLeft = limit;
    timerId = setInterval(() => {
      if (isDestroyed) {
        stopTimer();
        return;
      }
      if (timeLeft <= 1) {
        stopTimer();
        handleAdvanceQuestion();
      } else {
        timeLeft -= 1;
        const badge = bodyEl.querySelector('#ai-quiz-timer-badge');
        if (badge) badge.textContent = `${timeLeft}s`;
      }
    }, 1000);
  }

  function finishGeneratedQuiz() {
    stopTimer();
    quizFinished = true;
    const qs = generatedQuiz?.questions || [];
    const score = qs.reduce((acc, q, i) => acc + (answers[i] === q.correctIndex ? 1 : 0), 0);
    const missed = qs
      .map((q, i) => ({ q, chosen: answers[i] }))
      .filter(({ q, chosen }) => chosen !== q.correctIndex)
      .map(({ q }) => ({
        questionText: q.questionText,
        options: q.options || [],
        correctIndex: q.correctIndex,
        explanation: q.explanation || '',
        subject: generatedQuiz?.subject || subjectId,
        quizTitle: generatedQuiz?.title || t('اختبار OpenAI Gemini الذكي', 'OpenAI Gemini Smart Quiz'),
      }));
    if (missed.length > 0) MistakesService.addMistakes(missed);
    GamificationService.recordQuizResult({
      title: generatedQuiz?.title || t('اختبار OpenAI Gemini الذكي', 'OpenAI Gemini Smart Quiz'),
      subject: generatedQuiz?.subject || subjectId,
      score,
      total: qs.length,
    });
    if (qs.length > 0 && score / qs.length >= 0.6) {
      try { confetti({ particleCount: 75, spread: 70, origin: { y: 0.6 } }); } catch {}
    }
    render();
  }

  function handleAdvanceQuestion() {
    const qs = generatedQuiz?.questions || [];
    if (qIndex < qs.length - 1) {
      qIndex += 1;
      startQuestionTimer();
      render();
    } else {
      finishGeneratedQuiz();
    }
  }

  async function handleAddImages(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && (!f.type || f.type.startsWith('image/')));
    if (files.length === 0 || isDestroyed) return;
    const remaining = Math.max(0, 6 - attachedImages.length);
    if (remaining <= 0) {
      errorMsg = t('الحد الأقصى 6 صور في المرة الواحدة.', 'Maximum 6 images at a time.');
      render();
      return;
    }
    isProcessingImages = true;
    errorMsg = '';
    render();
    try {
      const urls = await compressImageFilesToDataUrls(files, { maxFiles: remaining, maxDim: 1152, quality: 0.8 });
      if (isDestroyed) return;
      if (urls.length === 0) {
        errorMsg = t('تعذر قراءة الصورة. اختر صورة واضحة صالحة.', 'Could not read image(s). Please select valid image files.');
      } else {
        attachedImages = [...attachedImages, ...urls].slice(0, 6);
      }
    } catch {
      if (!isDestroyed) {
        errorMsg = t('حدث خطأ أثناء تجهيز الصور.', 'Failed to process selected images.');
      }
    } finally {
      isProcessingImages = false;
      if (!isDestroyed) render();
    }
  }

  function handlePasteImages(e) {
    if (isDestroyed || generatedQuiz) return;
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles = items
      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter(Boolean);
    if (imageFiles.length > 0) {
      e.preventDefault();
      void handleAddImages(imageFiles);
    }
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('paste', handlePasteImages);
  }

  async function generateQuiz() {
    if (isGenerating || isProcessingImages) return;
    stopTimer();
    stopSpeech();
    isGenerating = true;
    errorMsg = '';
    generatedQuiz = null;
    hasPublishedQuiz = false;
    render();

    const subj = getSubjectInfo(subjectId);
    const lang = getLanguage();
    try {
      const res = await fetch('/api/ai-generate-quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subjectId,
          subjectName: lang === 'en' ? subj.nameEn : subj.nameAr,
          topic: topic.trim(),
          term,
          difficulty,
          questionCount,
          questionStyle,
          timePerQuestion,
          grade: 'الصف الخامس الابتدائي',
          language: lang,
          images: attachedImages,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (isDestroyed) return;
      if (!res.ok || !data?.success || !data?.quiz?.questions?.length) {
        throw new Error(data?.error || t('تعذر توليد الاختبار الذكي من OpenAI Gemini حالياً.', 'Could not generate OpenAI Gemini quiz right now.'));
      }
      generatedQuiz = data.quiz;
      qIndex = 0;
      answers = {};
      checkedMap = {};
      quizFinished = false;
      startQuestionTimer();
    } catch (err) {
      if (!isDestroyed) {
        errorMsg = err?.message || t('حدث خطأ أثناء الاتصال بخدمة OpenAI Gemini.', 'Error contacting OpenAI Gemini.');
      }
    } finally {
      isGenerating = false;
      if (!isDestroyed) render();
    }
  }

  function handlePublishToBank() {
    if (!generatedQuiz || hasPublishedQuiz) return;
    const uid = auth.currentUser?.uid || activeProfile?.id || 'guest_user';
    const authorName =
      (auth.currentUser && activeProfile?.id === uid ? activeProfile?.name : '') ||
      auth.currentUser?.displayName ||
      activeProfile?.name ||
      t('معلم ذكي', 'Smart Tutor');

    const saved = QuizService.saveQuiz({
      ...generatedQuiz,
      id: `quiz_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      durationMode: 'always',
      availabilityType: 'always',
      userId: uid,
      author: `${authorName} (OpenAI Gemini ✨)`,
      authorPhoto: activeProfile?.photoURL || auth.currentUser?.photoURL || '',
      attemptsCount: 0,
      createdAt: new Date().toISOString(),
    });
    hasPublishedQuiz = true;
    render();
    onQuizPublished?.(saved);
  }

  async function speakTextWithGemini(key, text) {
    if (!text) return;
    if (speakingKey === key) {
      stopSpeech();
      render();
      return;
    }
    unlockAudioNow();
    stopSpeech();
    speakingKey = key;
    render();

    const isEn = !/[\u0600-\u06FF]/.test(text);
    let audioBase64 = null;
    let audioMimeType = null;
    try {
      const ttsRes = await fetch('/api/ai-tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: String(text).slice(0, 1400),
          language: isEn ? 'en' : 'ar',
          voiceName: 'Zephyr',
        }),
      });
      if (ttsRes.ok) {
        const ttsData = await ttsRes.json().catch(() => ({}));
        if (ttsData?.audioBase64) {
          audioBase64 = ttsData.audioBase64;
          audioMimeType = ttsData.audioMimeType || 'audio/wav';
        }
      }
    } catch {
      // Fallback handled cleanly
    }
    if (isDestroyed || speakingKey !== key) return;
    activeAudioHandle = playAiAudioOrSpeech({
      text,
      audioBase64,
      audioMimeType,
      lang: isEn ? 'en-US' : 'ar-EG',
      onEnd: () => {
        activeAudioHandle = null;
        speakingKey = null;
        if (!isDestroyed) render();
      },
      onBlocked: () => {
        activeAudioHandle = null;
        speakingKey = null;
        if (!isDestroyed) render();
      },
    });
  }

  function renderHeader() {
    clearEl(headerEl);
    headerEl.append(
      el('div', { className: 'flex items-center gap-3', style: { minWidth: '0' } }, [
        el('div', {
          style: {
            width: '2.5rem',
            height: '2.5rem',
            borderRadius: '0.85rem',
            background: 'rgba(255,255,255,0.2)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: '0',
          },
        }, icon('Brain', 21)),
        el('div', { style: { minWidth: '0' } }, [
          el('h3', { className: 'text-base font-black truncate', style: { margin: 0 } }, t('الاختبارات الذكية • OpenAI Gemini • الصف الخامس 🧠✨', 'OpenAI Gemini Smart Quizzes • Grade 5 🧠✨')),
          el('div', { className: 'text-xs', style: { opacity: '0.9' } }, t('توليد أسئلة مخصصة للصف الخامس مع التصحيح الفوري • Powered by OpenAI Gemini', 'Custom Grade 5 curriculum quizzes • Powered by OpenAI Gemini')),
        ]),
      ]),
      el('button', {
        type: 'button',
        className: 'btn btn-icon',
        style: { background: 'rgba(255,255,255,0.18)', color: '#ffffff' },
        onClick: close,
      }, icon('X', 18))
    );
  }

  function renderGeneratorSetup() {
    const lang = getLanguage();
    const presets = GRADE5_SUBJECT_TOPICS[subjectId] || GRADE5_SUBJECT_TOPICS.custom;

    bodyEl.appendChild(
      el('div', { className: 'q-panel p-4 flex flex-col gap-4' }, [
        // 1. Subject Selector
        el('div', null, [
          el('label', { className: 'q-label' }, t('1. اختر المادة الدراسية (الصف الخامس الابتدائي)', '1. Choose Grade 5 Subject')),
          el('div', { className: 'flex flex-wrap gap-2' }, SUBJECTS.map((subj) => {
            const active = subj.id === subjectId;
            return el('button', {
              type: 'button',
              className: `btn btn-sm ${active ? 'btn-emerald' : 'btn-outline'}`,
              onClick: () => {
                subjectId = subj.id;
                topic = '';
                render();
              },
            }, [
              icon(subj.iconName || 'BookOpen', 14),
              el('span', null, lang === 'en' ? subj.nameEn : subj.nameAr),
            ]);
          })),
        ]),

        // 2. Topic & Grade 5 Curriculum Presets
        el('div', null, [
          el('label', { className: 'q-label' }, t('2. موضوع أو درس المنهج (اختياري أو اختر درساً جاهزاً)', '2. Curriculum Topic / Lesson (optional or pick preset)')),
          el('input', {
            type: 'text',
            className: 'q-input',
            value: topic,
            placeholder: t('مثال: الكسور العشرية، الفاعل والمفعول به، أجهزة الجسم، أو اتركه فارغاً لمراجعة شاملة...', 'e.g., Decimals, Photosynthesis, Grammar, or leave blank for full review...'),
            onInput: (e) => { topic = e.target.value; },
          }),
          el('div', { className: 'flex flex-wrap gap-1-5 mt-2' }, presets.map((preset) => {
            const labelText = lang === 'en' ? preset.en : preset.ar;
            const selected = topic.trim() === labelText;
            return el('button', {
              type: 'button',
              className: `btn btn-xs ${selected ? 'btn-purple' : 'btn-soft-indigo'}`,
              onClick: () => {
                topic = selected ? '' : labelText;
                render();
              },
            }, labelText);
          })),
        ]),

        // 2.5 Upload / Camera / Paste Photos for Fast AI Quiz Generation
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
            className: 'p-3 rounded-2xl border flex flex-col gap-2-5',
            style: {
              borderStyle: 'dashed',
              borderWidth: '1.5px',
              borderColor: isDraggingFiles ? '#7c3aed' : attachedImages.length > 0 ? '#10b981' : 'var(--border-color)',
              background: isDraggingFiles
                ? 'rgba(124, 58, 237, 0.08)'
                : attachedImages.length > 0
                  ? 'rgba(16, 185, 129, 0.06)'
                  : 'var(--bg-surface)',
              transition: 'border-color 0.16s, background-color 0.16s',
            },
            onDragOver: (e) => {
              e.preventDefault();
              if (!isDraggingFiles) {
                isDraggingFiles = true;
                e.currentTarget.style.borderColor = '#7c3aed';
                e.currentTarget.style.background = 'rgba(124, 58, 237, 0.08)';
              }
            },
            onDragLeave: (e) => {
              if (e.currentTarget.contains(e.relatedTarget)) return;
              isDraggingFiles = false;
              e.currentTarget.style.borderColor = attachedImages.length > 0 ? '#10b981' : 'var(--border-color)';
              e.currentTarget.style.background = attachedImages.length > 0 ? 'rgba(16, 185, 129, 0.06)' : 'var(--bg-surface)';
            },
            onDrop: (e) => {
              e.preventDefault();
              isDraggingFiles = false;
              const dropped = e.dataTransfer?.files;
              if (dropped?.length) void handleAddImages(dropped);
            },
          }, [
            multiFileInput,
            cameraInput,
            el('div', { className: 'flex flex-wrap items-center justify-between gap-2' }, [
              el('div', { className: 'flex items-center gap-2' }, [
                icon('ImagePlus', 17, { style: { color: '#7c3aed' } }),
                el('span', { className: 'text-xs font-black' }, t(
                  '3. إرسال صور (صفحة كتاب / ملخص / أسئلة) ليقرأها الذكاء الاصطناعي فوراً 📸',
                  '3. Send Photos (Book / Notes / Worksheet) for Instant AI Quiz 📸'
                )),
              ]),
              attachedImages.length > 0
                ? el('span', { className: 'q-badge badge-emerald' }, t(`${attachedImages.length} / 6 صور مرفقة ⚡`, `${attachedImages.length} / 6 photos attached ⚡`))
                : null,
            ]),
            el('div', { className: 'flex flex-wrap items-center gap-2' }, [
              el('button', {
                type: 'button',
                className: 'btn btn-soft-indigo btn-sm',
                disabled: isProcessingImages || isGenerating || attachedImages.length >= 6,
                onClick: () => multiFileInput.click(),
              }, [icon('ImagePlus', 15), el('span', null, t('اختيار صور من الجهاز', 'Upload Photos'))]),
              el('button', {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                disabled: isProcessingImages || isGenerating || attachedImages.length >= 6,
                onClick: () => cameraInput.click(),
              }, [icon('Camera', 15), el('span', null, t('تصوير بالكاميرا', 'Take Photo'))]),
              attachedImages.length > 0 ? el('button', {
                type: 'button',
                className: 'btn btn-soft-rose btn-sm',
                disabled: isGenerating,
                onClick: () => { attachedImages = []; render(); },
              }, [icon('Trash2', 14), el('span', null, t('مسح الصور', 'Clear All'))]) : null,
              isProcessingImages ? el('span', { className: 'text-xs font-bold text-muted flex items-center gap-1' }, [
                icon('Loader2', 14, { className: 'animate-spin' }),
                el('span', null, t('جاري تجهيز الصور...', 'Preparing photos...')),
              ]) : null,
            ]),
            attachedImages.length > 0
              ? el('div', { className: 'flex flex-wrap gap-2 pt-1' }, attachedImages.map((imgUrl, idx) => {
                  const thumb = el('img', {
                    alt: t(`صورة ${idx + 1}`, `Photo ${idx + 1}`),
                    style: {
                      width: '4.5rem',
                      height: '4.5rem',
                      objectFit: 'cover',
                      borderRadius: '0.75rem',
                      border: '1.5px solid var(--border-color)',
                      display: 'block',
                    },
                  });
                  setSafeImageSrc(thumb, imgUrl);
                  return el('div', { style: { position: 'relative' } }, [
                    thumb,
                    el('button', {
                      type: 'button',
                      title: t('إزالة الصورة', 'Remove photo'),
                      className: 'btn btn-rose btn-icon',
                      style: {
                        position: 'absolute',
                        top: '-0.35rem',
                        insetInlineEnd: '-0.35rem',
                        width: '1.35rem',
                        height: '1.35rem',
                        minWidth: '1.35rem',
                        padding: '0',
                        borderRadius: '9999px',
                      },
                      onClick: () => {
                        attachedImages = attachedImages.filter((_, i) => i !== idx);
                        render();
                      },
                    }, icon('X', 11)),
                  ]);
                }))
              : el('div', { className: 'text-xs text-muted font-bold' }, t(
                  'يمكنك اختيار أكثر من صورة أو سحبها هنا أو لصقها (Ctrl+V) — سيقرأها OpenAI Gemini بسرعة ويولد الاختبار منها مباشرة.',
                  'Pick up to 6 photos, drag & drop, or paste (Ctrl+V) — OpenAI Gemini reads them fast and generates your quiz.'
                )),
          ]);
        })(),

        // 3. Term, Difficulty, Question Count, Style, Timer
        el('div', { className: 'grid-2' }, [
          el('div', null, [
            el('label', { className: 'q-label' }, t('الفصل الدراسي', 'Term')),
            el('select', {
              className: 'q-select',
              value: term,
              onChange: (e) => { term = e.target.value; },
            }, [
              el('option', { value: 'both', selected: term === 'both' }, t('كامل المنهج (الترمين)', 'Full Year (Both Terms)')),
              el('option', { value: 'first', selected: term === 'first' }, t('الفصل الدراسي الأول (الترم 1)', 'First Term (Term 1)')),
              el('option', { value: 'second', selected: term === 'second' }, t('الفصل الدراسي الثاني (الترم 2)', 'Second Term (Term 2)')),
            ]),
          ]),
          el('div', null, [
            el('label', { className: 'q-label' }, t('مستوى الصعوبة', 'Difficulty')),
            el('select', {
              className: 'q-select',
              value: difficulty,
              onChange: (e) => { difficulty = e.target.value; },
            }, [
              el('option', { value: 'mixed', selected: difficulty === 'mixed' }, t('متنوع (تدرج ذكي)', 'Balanced Mix')),
              el('option', { value: 'easy', selected: difficulty === 'easy' }, t('تأسيسي سهل 🌱', 'Easy & Foundational 🌱')),
              el('option', { value: 'medium', selected: difficulty === 'medium' }, t('مستوى الامتحانات 📝', 'Standard Exam 📝')),
              el('option', { value: 'hard', selected: difficulty === 'hard' }, t('للمتفوقين (مهارات عليا) 🏆', 'Challenging (Top Achievers) 🏆')),
            ]),
          ]),
        ]),

        el('div', { className: 'grid-3' }, [
          el('div', null, [
            el('label', { className: 'q-label' }, t('عدد الأسئلة', 'Questions')),
            el('select', {
              className: 'q-select',
              value: String(questionCount),
              onChange: (e) => { questionCount = Number(e.target.value) || 5; },
            }, [
              el('option', { value: '5', selected: questionCount === 5 }, t('5 أسئلة (سريع)', '5 Questions (Quick)')),
              el('option', { value: '8', selected: questionCount === 8 }, t('8 أسئلة (متوسط)', '8 Questions (Standard)')),
              el('option', { value: '10', selected: questionCount === 10 }, t('10 أسئلة (امتحان كامل)', '10 Questions (Full)')),
              el('option', { value: '15', selected: questionCount === 15 }, t('15 سؤالاً (شامل)', '15 Questions (Comprehensive)')),
            ]),
          ]),
          el('div', null, [
            el('label', { className: 'q-label' }, t('نمط الأسئلة', 'Question Format')),
            el('select', {
              className: 'q-select',
              value: questionStyle,
              onChange: (e) => { questionStyle = e.target.value; },
            }, [
              el('option', { value: 'mixed', selected: questionStyle === 'mixed' }, t('متنوع (اختيار + صح/خطأ)', 'Mixed (MCQ + T/F)')),
              el('option', { value: 'mcq', selected: questionStyle === 'mcq' }, t('اختيار من متعدد فقط', 'Multiple Choice Only')),
              el('option', { value: 'true_false', selected: questionStyle === 'true_false' }, t('صح أم خطأ فقط', 'True / False Only')),
            ]),
          ]),
          el('div', null, [
            el('label', { className: 'q-label' }, t('مؤقت السؤال', 'Timer per Question')),
            el('select', {
              className: 'q-select',
              value: String(timePerQuestion),
              onChange: (e) => { timePerQuestion = Number(e.target.value) || 0; },
            }, [
              el('option', { value: '0', selected: timePerQuestion === 0 }, t('بدون مؤقت (مفتوح)', 'No Timer')),
              el('option', { value: '30', selected: timePerQuestion === 30 }, t('30 ثانية لكل سؤال ⏱️', '30s per question ⏱️')),
              el('option', { value: '45', selected: timePerQuestion === 45 }, t('45 ثانية لكل سؤال ⏱️', '45s per question ⏱️')),
            ]),
          ]),
        ]),

        el('div', { className: 'flex items-center justify-end gap-2 pt-2' }, [
          el('button', {
            type: 'button',
            className: 'btn btn-emerald',
            disabled: isGenerating || isProcessingImages,
            onClick: () => void generateQuiz(),
          }, [
            icon(isGenerating ? 'Loader2' : 'Sparkles', 17, { className: isGenerating ? 'animate-spin' : '' }),
            el('span', null, isGenerating
              ? (attachedImages.length > 0
                  ? t('جاري قراءة الصور وتوليد الاختبار...', 'Reading photos & generating quiz...')
                  : t('جاري توليد الأسئلة بـ OpenAI Gemini...', 'Generating with OpenAI Gemini...'))
              : (attachedImages.length > 0
                  ? t(`توليد الاختبار من ${attachedImages.length} صورة الآن ⚡✨`, `Generate Quiz from ${attachedImages.length} Photo(s) ⚡✨`)
                  : t('توليد الاختبار الذكي الآن ✨', 'Generate Smart Quiz Now ✨'))),
          ]),
        ]),
      ])
    );

    if (errorMsg) {
      bodyEl.appendChild(el('div', {
        className: 'q-panel p-3 text-xs font-bold',
        style: { color: '#e11d48', borderColor: 'rgba(244,63,94,0.45)', background: 'rgba(244,63,94,0.06)' },
      }, errorMsg));
    }

    if (isGenerating) {
      const subj = getSubjectInfo(subjectId);
      bodyEl.appendChild(
        el('div', { className: 'q-panel p-6 text-center flex flex-col items-center gap-3' }, [
          el('div', { className: 'animate-spin', style: { color: 'var(--accent-emerald)' } }, icon('Loader2', 36)),
          el('div', { className: 'font-black text-base' }, attachedImages.length > 0
            ? t(`OpenAI Gemini يقرأ ${attachedImages.length} صورة بسرعة ويولد ${questionCount} أسئلة...`, `OpenAI Gemini is reading ${attachedImages.length} photo(s) & crafting ${questionCount} questions...`)
            : t(`OpenAI Gemini يجهز ${questionCount} أسئلة مخصصة في ${subj.nameAr}...`, `OpenAI Gemini is crafting ${questionCount} Grade 5 ${subj.nameEn} questions...`)),
          el('div', { className: 'text-xs text-muted' }, attachedImages.length > 0
            ? t('يتم استخراج النصوص والمسائل من الصور وتحويلها فوراً إلى أسئلة تفاعلية', 'Extracting concepts and exercises from your images into an interactive quiz')
            : t('يتم مراجعة الأسئلة والتفسيرات لتناسب منهج الصف الخامس الابتدائي بدقة', 'Verifying curriculum accuracy and step-by-step explanations')),
        ])
      );
    }
  }

  function renderQuizRunner() {
    const qs = generatedQuiz?.questions || [];
    const subj = getSubjectInfo(generatedQuiz.subject || subjectId);
    const lang = getLanguage();

    // Top quiz bar
    bodyEl.appendChild(
      el('div', { className: 'q-panel p-3 flex flex-wrap items-center justify-between gap-2', style: { background: 'var(--bg-surface)' } }, [
        el('div', { className: 'flex flex-wrap items-center gap-2' }, [
          el('span', { className: `q-badge ${subj.badgeClass || 'badge-emerald'}` }, lang === 'en' ? subj.nameEn : subj.nameAr),
          el('span', { className: 'font-black text-sm' }, generatedQuiz.title),
          timeLeft !== null && !quizFinished
            ? el('span', { id: 'ai-quiz-timer-badge', className: 'q-badge badge-rose' }, `${timeLeft}s`)
            : null,
        ]),
        el('div', { className: 'flex flex-wrap items-center gap-2' }, [
          el('button', {
            type: 'button',
            className: `btn btn-sm ${hasPublishedQuiz ? 'btn-soft-emerald' : 'btn-soft-amber'}`,
            disabled: hasPublishedQuiz,
            onClick: handlePublishToBank,
          }, [
            icon(hasPublishedQuiz ? 'CheckCircle2' : 'BookmarkPlus', 14),
            el('span', null, hasPublishedQuiz ? t('تم النشر في الاختبارات ✓', 'Saved to Quizzes ✓') : t('حفظ ونشر في الاختبارات 📝', 'Save to Quizzes 📝')),
          ]),
          el('button', {
            type: 'button',
            className: 'btn btn-outline btn-sm',
            onClick: () => {
              stopTimer();
              stopSpeech();
              generatedQuiz = null;
              render();
            },
          }, [icon('RotateCw', 14), el('span', null, t('توليد اختبار جديد', 'New Quiz'))]),
        ]),
      ])
    );

    if (quizFinished) {
      const score = qs.reduce((acc, q, i) => acc + (answers[i] === q.correctIndex ? 1 : 0), 0);
      const pct = qs.length > 0 ? Math.round((score / qs.length) * 100) : 0;

      bodyEl.appendChild(
        el('div', { className: 'q-panel p-5 text-center flex flex-col items-center gap-3' }, [
          el('div', {
            style: {
              width: '4.5rem',
              height: '4.5rem',
              borderRadius: '9999px',
              background: pct >= 60 ? 'rgba(16,185,129,0.16)' : 'rgba(245,158,11,0.16)',
              color: pct >= 60 ? '#059669' : '#d97706',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            },
          }, icon('Award', 34)),
          el('h2', { className: 'text-2xl font-black', style: { margin: 0 } }, t(`نتيجتك: ${score} من ${qs.length} (${pct}%) 🎉`, `Score: ${score} / ${qs.length} (${pct}%) 🎉`)),
          generatedQuiz.studyTip
            ? el('div', { className: 'text-xs font-bold p-2-5 rounded-xl', style: { background: 'rgba(139,92,246,0.08)', color: '#6d28d9' } }, `💡 ${generatedQuiz.studyTip}`)
            : null,
          el('div', { className: 'flex flex-wrap gap-2 mt-1' }, [
            el('button', {
              type: 'button',
              className: 'btn btn-emerald',
              onClick: () => {
                qIndex = 0;
                answers = {};
                checkedMap = {};
                quizFinished = false;
                startQuestionTimer();
                render();
              },
            }, [icon('RotateCw', 15), el('span', null, t('إعادة الحل', 'Retry'))]),
            el('button', {
              type: 'button',
              className: 'btn btn-purple',
              onClick: () => void generateQuiz(),
            }, [icon('Sparkles', 15), el('span', null, t('أسئلة جديدة بنفس المادة ✨', 'Generate Fresh Questions ✨'))]),
          ]),
        ])
      );

      qs.forEach((q, idx) => {
        const opts = q.options || [];
        const chosen = answers[idx];
        const ok = chosen === q.correctIndex;
        bodyEl.appendChild(
          el('div', {
            className: 'p-3 rounded-2xl border flex flex-col gap-1',
            style: {
              borderColor: ok ? 'rgba(16,185,129,0.5)' : 'rgba(244,63,94,0.5)',
              background: ok ? 'rgba(16,185,129,0.05)' : 'rgba(244,63,94,0.05)',
            },
          }, [
            el('div', { className: 'text-sm font-black' }, `${idx + 1}. ${q.questionText}`),
            chosen !== undefined && !ok
              ? el('div', { className: 'text-xs font-bold', style: { color: '#e11d48' } }, t(`إجابتك: ${opts[chosen] || ''}`, `Your answer: ${opts[chosen] || ''}`))
              : null,
            el('div', { className: 'text-xs font-bold', style: { color: '#059669' } }, ok
              ? t(`إجابة صحيحة ✓: ${opts[q.correctIndex] || ''}`, `Correct ✓: ${opts[q.correctIndex] || ''}`)
              : t(`الإجابة الصحيحة ✓: ${opts[q.correctIndex] || ''}`, `Correct Answer ✓: ${opts[q.correctIndex] || ''}`)),
            q.explanation ? el('div', { className: 'text-xs text-muted font-bold mt-1' }, `💡 ${q.explanation}`) : null,
          ])
        );
      });
      return;
    }

    const currentQ = qs[qIndex] || qs[0];
    const selectedIdx = answers[qIndex];
    const isChecked = Boolean(checkedMap[qIndex]);
    const letters = lang === 'en' ? ['A', 'B', 'C', 'D'] : ['أ', 'ب', 'ج', 'د'];

    bodyEl.appendChild(el('div', { className: 'flex items-center justify-between gap-2 text-xs font-black text-muted' }, [
      el('span', null, t(`السؤال ${qIndex + 1} من ${qs.length}`, `Question ${qIndex + 1} of ${qs.length}`)),
      el('progress', { className: 'semantic-progress', style: { maxWidth: '12rem' }, value: qIndex + 1, max: qs.length }),
    ]));

    bodyEl.appendChild(el('div', { className: 'flex flex-wrap gap-1' }, qs.map((_, idx) => {
      const isCur = idx === qIndex;
      const hasAns = answers[idx] !== undefined;
      return el('button', {
        type: 'button',
        className: `btn btn-sm ${isCur ? 'btn-purple' : hasAns ? 'btn-soft-emerald' : 'btn-outline'}`,
        style: { minWidth: '2rem', padding: '0.25rem 0.5rem', fontSize: '0.72rem' },
        onClick: () => {
          qIndex = idx;
          startQuestionTimer();
          render();
        },
      }, String(idx + 1));
    })));

    const speakKeyQ = `q_${qIndex}`;
    bodyEl.appendChild(
      el('div', { className: 'flex items-start justify-between gap-2' }, [
        el('h3', { className: 'text-lg font-black flex-1', style: { margin: 0, lineHeight: '1.6' } }, currentQ.questionText),
        el('button', {
          type: 'button',
          className: `btn btn-icon btn-sm ${speakingKey === speakKeyQ ? 'btn-rose' : 'btn-outline'}`,
          title: t('اقرأ السؤال بصوت OpenAI Gemini 🔊', 'Read question aloud • OpenAI Gemini 🔊'),
          onClick: () => void speakTextWithGemini(speakKeyQ, currentQ.questionText),
        }, icon(speakingKey === speakKeyQ ? 'VolumeX' : 'Volume2', 15)),
      ])
    );

    const optsList = currentQ.options || [];
    bodyEl.appendChild(el('div', { className: 'flex flex-col gap-2' }, optsList.map((optText, optIdx) => {
      const isSelected = selectedIdx === optIdx;
      const isCorrectOpt = currentQ.correctIndex === optIdx;
      let btnClass = isSelected ? 'btn-emerald' : 'btn-outline';
      if (isChecked) {
        if (isCorrectOpt) btnClass = 'btn-emerald';
        else if (isSelected && !isCorrectOpt) btnClass = 'btn-rose';
        else btnClass = 'btn-outline';
      }
      return el('button', {
        type: 'button',
        className: `btn w-full justify-between ${btnClass}`,
        style: { padding: '0.85rem 1rem', whiteSpace: 'normal', textAlign: 'start' },
        disabled: isChecked,
        onClick: () => {
          answers[qIndex] = optIdx;
          render();
        },
      }, [
        el('div', { className: 'flex items-center gap-2' }, [
          el('span', {
            className: 'q-badge',
            style: {
              minWidth: '1.75rem',
              justifyContent: 'center',
              background: isSelected || (isChecked && isCorrectOpt) ? 'rgba(255,255,255,0.22)' : 'var(--bg-surface)',
            },
          }, letters[optIdx] || String(optIdx + 1)),
          el('span', { className: 'font-bold text-sm' }, optText),
        ]),
        isSelected || (isChecked && isCorrectOpt) ? icon('CheckCircle2', 18) : null,
      ]);
    })));

    if (isChecked && currentQ.explanation) {
      const okNow = selectedIdx === currentQ.correctIndex;
      const expSpeakKey = `exp_${qIndex}`;
      bodyEl.appendChild(el('div', {
        className: 'p-3 rounded-2xl border text-xs font-bold flex items-start justify-between gap-2',
        style: {
          borderColor: okNow ? 'rgba(16,185,129,0.5)' : 'rgba(245,158,11,0.5)',
          background: okNow ? 'rgba(16,185,129,0.08)' : 'rgba(245,158,11,0.08)',
          lineHeight: '1.6',
        },
      }, [
        el('span', null, `${okNow ? t('إجابة صحيحة! 👏', 'Correct! 👏') : t('راجع الإجابة الصحيحة بالأعلى.', 'See the right answer above.')} 💡 ${currentQ.explanation}`),
        el('button', {
          type: 'button',
          className: `btn btn-icon btn-xs ${speakingKey === expSpeakKey ? 'btn-rose' : 'btn-ghost'}`,
          title: t('استمع للشرح بصوت OpenAI Gemini', 'Listen to explanation • OpenAI Gemini'),
          onClick: () => void speakTextWithGemini(expSpeakKey, currentQ.explanation),
        }, icon(speakingKey === expSpeakKey ? 'VolumeX' : 'Volume2', 14)),
      ]));
    }

    const isLast = qIndex >= qs.length - 1;
    bodyEl.appendChild(el('div', {
      className: 'flex flex-wrap items-center justify-between gap-2 pt-3',
      style: { borderTop: '1px solid var(--border-color)' },
    }, [
      el('button', {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        disabled: qIndex <= 0,
        onClick: () => {
          qIndex = Math.max(0, qIndex - 1);
          startQuestionTimer();
          render();
        },
      }, [icon(isRTL() ? 'ChevronRight' : 'ChevronLeft', 15), el('span', null, t('السابق', 'Prev'))]),

      el('div', { className: 'flex items-center gap-2' }, [
        !isChecked && selectedIdx !== undefined
          ? el('button', {
              type: 'button',
              className: 'btn btn-soft-amber btn-sm',
              onClick: () => {
                checkedMap[qIndex] = true;
                render();
              },
            }, t('تأكد من الإجابة ✓', 'Check Answer ✓'))
          : null,
        el('button', {
          type: 'button',
          className: 'btn btn-emerald',
          onClick: handleAdvanceQuestion,
        }, [
          el('span', null, isLast ? t('إنهاء وإظهار النتيجة 🎉', 'Finish & See Score 🎉') : t('التالي', 'Next')),
          icon(isRTL() ? 'ChevronLeft' : 'ChevronRight', 15),
        ]),
      ]),
    ]));
  }

  function render() {
    if (isDestroyed) return;
    clearEl(bodyEl);
    if (!generatedQuiz) {
      renderGeneratorSetup();
    } else {
      renderQuizRunner();
    }
  }

  renderHeader();
  render();
  dialog.append(headerEl, bodyEl);
  backdrop.appendChild(dialog);

  function destroy() {
    isDestroyed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('paste', handlePasteImages);
    }
    stopTimer();
    stopSpeech();
    backdrop.remove();
  }

  return { el: backdrop, destroy };
}
