import confetti from 'canvas-confetti';
import { el, clearEl, getLanguage, isRTL, t, getSubjectInfo, getGradeLabel } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { QuizService } from '../services/quizService.js';
import { GamificationService, MistakesService } from '../services/gamificationService.js';

export function createQuizzesCatalogView({ initialQuizId, onOpenPublishQuiz, onOpenAiSmartQuiz, onOpenPublisherProfile } = {}) {
  let quizzes = QuizService.getAllQuizzes();
  let activeQuiz = initialQuizId ? quizzes.find((q) => q.id === initialQuizId) || null : null;
  let pendingInitialQuizId = activeQuiz ? null : initialQuizId || null;
  let qIndex = 0;
  let answers = {};
  let quizFinished = false;
  let timeLeft = null;
  let timerId = null;

  const root = el('div', { className: 'container-max py-6 flex flex-col gap-6 anim-fade-in' });

  const unsub = QuizService.subscribe((list) => {
    quizzes = list;
    if (pendingInitialQuizId) {
      const found = list.find((q) => q.id === pendingInitialQuizId);
      if (found) {
        pendingInitialQuizId = null;
        startQuiz(found);
        return;
      }
    }
    if (activeQuiz && !list.some((q) => q.id === activeQuiz.id)) {
      stopTimer();
      activeQuiz = null;
    }
    render();
  });

  function stopTimer() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function startQuestionTimer() {
    stopTimer();
    const qs = activeQuiz?.questions || [];
    const currentQ = qs[qIndex];
    const limit = Number(currentQ?.timeLimitSeconds || 0);
    if (!activeQuiz || quizFinished || limit <= 0) {
      timeLeft = null;
      return;
    }
    timeLeft = limit;
    timerId = setInterval(() => {
      if (timeLeft <= 1) {
        stopTimer();
        advanceQuestion();
      } else {
        timeLeft -= 1;
        const badge = root.querySelector('#quiz-timer-badge');
        if (badge) badge.textContent = `${timeLeft}s`;
      }
    }, 1000);
  }

  function advanceQuestion() {
    const qs = activeQuiz?.questions || [];
    if (qIndex < qs.length - 1) {
      qIndex += 1;
      startQuestionTimer();
      render();
    } else {
      stopTimer();
      quizFinished = true;
      QuizService.recordAttempt(activeQuiz.id);
      const score = qs.reduce((acc, q, i) => acc + (answers[i] === q.correctIndex ? 1 : 0), 0);
      const missed = qs
        .map((q, i) => ({ q, chosen: answers[i] }))
        .filter(({ q, chosen }) => chosen !== q.correctIndex)
        .map(({ q }) => ({
          questionText: q.questionText,
          options: q.options || q.choices || [],
          correctIndex: q.correctIndex,
          explanation: q.explanation || '',
          subject: activeQuiz.subject || 'custom',
          quizTitle: activeQuiz.title || '',
        }));
      if (missed.length > 0) MistakesService.addMistakes(missed);
      GamificationService.recordQuizResult({
        title: activeQuiz.title,
        subject: activeQuiz.subject || 'custom',
        score,
        total: qs.length,
      });
      confetti({ particleCount: 70, spread: 70, origin: { y: 0.65 } });
      render();
    }
  }

  function startQuiz(quiz) {
    activeQuiz = quiz;
    qIndex = 0;
    answers = {};
    quizFinished = false;
    startQuestionTimer();
    render();
  }

  function render() {
    clearEl(root);
    const lang = getLanguage();

    // Header
    root.appendChild(el('div', {
      style: {
        borderRadius: '1.75rem',
        padding: '1.75rem',
        background: 'linear-gradient(135deg, #059669, #0d9488)',
        color: '#ffffff',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '1rem',
      },
    }, [
      el('div', null, [
        el('div', { className: 'q-badge mb-2', style: { background: 'rgba(255,255,255,0.2)', color: '#fff' } }, t('بنك الأسئلة والاختبارات التفاعلية المباشرة', 'Interactive Question Bank & Live Quizzes')),
        el('h1', { className: 'text-2xl font-black', style: { margin: 0 } }, t('الأسئلة والاختبارات التفاعلية 📝', 'Interactive Questions & Quizzes 📝')),
        el('p', { className: 'text-xs mt-1', style: { opacity: '0.9', margin: '0.25rem 0 0' } }, t('اختبر فهمك للمناهج مع المؤقت الذكي والتصحيح الفوري!', 'Test your understanding with instant grading and celebration!')),
      ]),
      el('div', { className: 'flex flex-wrap gap-2' }, [
        onOpenAiSmartQuiz ? el('button', {
          type: 'button',
          className: 'btn btn-indigo',
          onClick: () => onOpenAiSmartQuiz(),
        }, [icon('Brain', 16), el('span', null, t('توليد اختبار ذكي • OpenAI Gemini 🧠✨', 'AI Smart Quiz (OpenAI Gemini) 🧠✨'))]) : null,
        el('button', {
          type: 'button',
          className: 'btn btn-primary',
          onClick: () => onOpenPublishQuiz?.(),
        }, [icon('Plus', 16), el('span', null, t('نشر أسئلة تفاعلية جديدة ✨', 'Publish Interactive Quiz ✨'))]),
      ]),
    ]));

    if (quizzes.length === 0) {
      root.appendChild(el('div', { className: 'q-panel p-6 text-center' }, [
        icon('FileQuestion', 42),
        el('h3', { className: 'text-lg font-black mt-3 mb-2' }, t('لا توجد أسئلة تفاعلية منشورة حتى الآن', 'No Interactive Quizzes Published Yet')),
        el('p', { className: 'text-xs text-muted mb-4' }, t('أنشئ اختباراً ذكياً فورياً (Powered by OpenAI Gemini) لمنهج الصف الخامس أو انشر اختبارك التفاعلي الآن!', 'Generate an instant Grade 5 smart quiz (Powered by OpenAI Gemini) or publish your own quiz now!')),
        el('div', { className: 'flex flex-wrap items-center justify-center gap-2' }, [
          onOpenAiSmartQuiz ? el('button', { type: 'button', className: 'btn btn-indigo', onClick: () => onOpenAiSmartQuiz() }, [icon('Brain', 16), el('span', null, t('توليد اختبار ذكي • OpenAI Gemini 🧠✨', 'AI Smart Quiz (OpenAI Gemini) 🧠✨'))]) : null,
          el('button', { type: 'button', className: 'btn btn-emerald', onClick: () => onOpenPublishQuiz?.() }, [icon('Plus', 16), el('span', null, t('نشر أول اختبار تفاعلي', 'Publish First Quiz'))]),
        ]),
      ]));
    } else {
      const grid = el('div', { className: 'grid-3' });
      for (const quiz of quizzes) {
        const subj = getSubjectInfo(quiz.subject);

        grid.appendChild(el('article', { className: 'doc-card p-5 flex flex-col justify-between gap-4' }, [
          el('div', null, [
            el('div', { className: 'flex items-center justify-between gap-2 mb-2' }, [
              el('span', { className: `q-badge ${subj.badgeClass || 'badge-emerald'}` }, lang === 'ar' ? subj.nameAr : subj.nameEn),
              el('span', { className: 'text-xs text-muted font-bold' }, getGradeLabel(quiz.grade, lang)),
            ]),
            el('h3', { className: 'text-base font-black mb-2', style: { margin: '0 0 0.4rem' } }, quiz.title),
            el('div', { className: 'flex flex-wrap items-center gap-2 text-xs text-muted font-bold' }, [
              el('button', {
                type: 'button',
                className: 'btn btn-ghost btn-sm',
                style: { padding: '0.15rem 0.4rem' },
                onClick: () => onOpenPublisherProfile?.(quiz.userId || quiz.author),
              }, `👤 ${quiz.author || t('معلم', 'Teacher')}`),
              el('span', null, `• ${quiz.questions?.length || quiz.totalQuestions || 0} ${t('سؤال', 'questions')}`),
              el('span', null, `• ${quiz.attemptsCount || 0} ${t('محاولة', 'attempts')}`),
            ]),
          ]),
          el('div', { className: 'flex items-center gap-2 pt-3', style: { borderTop: '1px solid var(--border-subtle)' } }, [
            el('button', {
              type: 'button',
              className: 'btn btn-emerald btn-sm flex-1',
              onClick: () => startQuiz(quiz),
            }, [icon('Play', 15), el('span', null, t('ابدأ الاختبار الآن', 'Start Quiz Now'))]),
          ]),
        ]));
      }
      root.appendChild(grid);
    }

    // Active Quiz Solving Modal
    if (activeQuiz) {
      const qs = activeQuiz.questions || [];
      const currentQ = qs[qIndex];
      const dialog = el('div', { className: 'q-modal-dialog modal-lg' });

      dialog.appendChild(el('div', { className: 'q-modal-header' }, [
        el('div', { className: 'flex items-center gap-2' }, [
          el('span', { className: 'font-black text-base' }, activeQuiz.title),
          timeLeft !== null && !quizFinished
            ? el('span', { id: 'quiz-timer-badge', className: 'q-badge badge-rose' }, `${timeLeft}s`)
            : null,
        ]),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-icon',
          onClick: () => { stopTimer(); activeQuiz = null; render(); },
        }, icon('X', 18)),
      ]));

      const body = el('div', { className: 'q-modal-body flex flex-col gap-4' });

      if (quizFinished || !currentQ) {
        const score = qs.reduce((acc, q, i) => acc + (answers[i] === q.correctIndex ? 1 : 0), 0);
        const pct = qs.length > 0 ? Math.round((score / qs.length) * 100) : 0;

        body.appendChild(el('div', { className: 'text-center p-4 flex flex-col items-center gap-3' }, [
          el('div', {
            style: {
              width: '4.5rem',
              height: '4.5rem',
              borderRadius: '9999px',
              background: 'rgba(16,185,129,0.16)',
              color: '#059669',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            },
          }, icon('Award', 34)),
          el('h2', { className: 'text-2xl font-black', style: { margin: 0 } }, t(`نتيجتك: ${score} من ${qs.length} (${pct}%) 🎉`, `Score: ${score} / ${qs.length} (${pct}%) 🎉`)),
          el('div', { className: 'flex gap-2 mt-2' }, [
            el('button', { type: 'button', className: 'btn btn-emerald', onClick: () => startQuiz(activeQuiz) }, [icon('RotateCw', 15), el('span', null, t('إعادة المحاولة', 'Try Again'))]),
            el('button', { type: 'button', className: 'btn btn-outline', onClick: () => { stopTimer(); activeQuiz = null; render(); } }, t('إغلاق', 'Close')),
          ]),
        ]));

        // Review answers
        qs.forEach((q, i) => {
          const opts = q.options || q.choices || [];
          const chosen = answers[i];
          const ok = chosen === q.correctIndex;
          body.appendChild(el('div', {
            className: 'p-3 rounded-2xl border',
            style: { borderColor: ok ? 'rgba(16,185,129,0.5)' : 'rgba(244,63,94,0.5)' },
          }, [
            el('div', { className: 'text-xs font-black mb-1' }, `${i + 1}. ${q.questionText}`),
            el('div', { className: 'text-xs font-bold', style: { color: ok ? '#059669' : '#e11d48' } }, ok
              ? t(`إجابتك صحيحة ✓: ${opts[q.correctIndex] || ''}`, `Correct ✓: ${opts[q.correctIndex] || ''}`)
              : t(`الإجابة الصحيحة: ${opts[q.correctIndex] || ''}`, `Correct Answer: ${opts[q.correctIndex] || ''}`)),
            q.explanation ? el('div', { className: 'text-xs text-muted mt-1', style: { lineHeight: '1.55' } }, `💡 ${q.explanation}`) : null,
          ]));
        });
      } else {
        body.appendChild(el('div', { className: 'flex items-center justify-between text-xs font-black text-muted' }, [
          el('span', null, t(`السؤال ${qIndex + 1} من ${qs.length}`, `Question ${qIndex + 1} of ${qs.length}`)),
          el('progress', { className: 'semantic-progress', style: { maxWidth: '10rem' }, value: qIndex + 1, max: qs.length }),
        ]));

        body.appendChild(el('h3', { className: 'text-lg font-black', style: { margin: 0 } }, currentQ.questionText));

        const optsList = currentQ.options || currentQ.choices || [];
        const opts = el('div', { className: 'flex flex-col gap-2' }, optsList.map((optText, optIdx) => {
          const selected = answers[qIndex] === optIdx;
          return el('button', {
            type: 'button',
            className: `btn w-full justify-between ${selected ? 'btn-emerald' : 'btn-outline'}`,
            style: { padding: '0.85rem 1rem', whiteSpace: 'normal', textAlign: 'start' },
            onClick: () => {
              answers[qIndex] = optIdx;
              render();
            },
          }, [
            el('span', { className: 'font-bold text-sm' }, optText),
            selected ? icon('CheckCircle2', 18) : null,
          ]);
        }));
        body.appendChild(opts);

        body.appendChild(el('div', { className: 'flex items-center justify-between pt-3', style: { borderTop: '1px solid var(--border-color)' } }, [
          el('button', {
            type: 'button',
            className: 'btn btn-outline btn-sm',
            disabled: qIndex <= 0,
            onClick: () => { qIndex = Math.max(0, qIndex - 1); startQuestionTimer(); render(); },
          }, [icon(isRTL() ? 'ChevronRight' : 'ChevronLeft', 15), el('span', null, t('السابق', 'Prev'))]),
          el('button', {
            type: 'button',
            className: 'btn btn-emerald',
            onClick: advanceQuestion,
          }, [
            el('span', null, qIndex < qs.length - 1 ? t('التالي', 'Next') : t('إنهاء وإظهار النتيجة 🎉', 'Finish & See Score 🎉')),
            icon(isRTL() ? 'ChevronLeft' : 'ChevronRight', 15),
          ]),
        ]));
      }

      dialog.appendChild(body);
      const modal = el('div', { className: 'q-modal-backdrop' }, dialog);
      root.appendChild(modal);
    }
  }

  render();

  return {
    el: root,
    destroy() {
      stopTimer();
      unsub?.();
      clearEl(root);
    },
  };
}
