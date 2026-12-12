import confetti from 'canvas-confetti';
import { el, clearEl, getLanguage, isRTL, t, getSubjectInfo } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { ensurePdfPageRendered } from '../services/fileProcessor.js';
import { StorageService } from '../services/storage.js';
import { isRealImageUrl } from '../services/firebase.js';
import { unlockAudioNow, playAiAudioOrSpeech } from '../services/audioUnlock.js';
import { GamificationService, MistakesService } from '../services/gamificationService.js';

const compressedPageCache = new Map();

function rememberCompressedPage(key, dataUrl) {
  if (!key || !dataUrl) return;
  if (compressedPageCache.size > 40) {
    const firstKey = compressedPageCache.keys().next().value;
    if (firstKey) compressedPageCache.delete(firstKey);
  }
  compressedPageCache.set(key, dataUrl);
}

async function compressImageForAi(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  if (!rawUrl.startsWith('data:image/') && !rawUrl.startsWith('http') && !rawUrl.startsWith('/') && !rawUrl.startsWith('blob:')) {
    return '';
  }
  return new Promise((resolve) => {
    const img = new Image();
    if (!rawUrl.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    const timer = setTimeout(() => resolve(rawUrl.startsWith('data:image/') ? rawUrl : ''), 2500);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const maxDim = 768;
        let width = img.naturalWidth || maxDim;
        let height = img.naturalHeight || maxDim;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const out = canvas.toDataURL('image/jpeg', 0.7);
          canvas.width = 0;
          canvas.height = 0;
          resolve(out);
        } else {
          resolve(rawUrl.startsWith('data:image/') ? rawUrl : '');
        }
      } catch {
        resolve(rawUrl.startsWith('data:image/') ? rawUrl : '');
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(rawUrl.startsWith('data:image/') ? rawUrl : '');
    };
    img.src = rawUrl;
  });
}

function looksLikeInteractiveQuizRequest(text) {
  const q = String(text || '').trim();
  if (!q) return false;
  if (/(?:تفاعلي|تفاعليه|كويز|اختبرن[يي]|اس[أا]لن[يي]|امتحن[يي]|interactive\s*quiz|quiz\s*me|practice\s*quiz|(?:اعمل|اعملي|اعملوا|اعمللنا|اعملنا|جهز|سوي|سو[ىي]|هات|هاتلي|هاتلى|اعطني|أعطني|اديني|ادينى|اريد|عايز|عاوز|ابغي|أبغي|ممكن|اصنع|أنشئ|انشئ|generate|make|create|give\s*me)\s*(?:لي|لى|لنا|لينا)?\s*(?:\d+\s+)?(?:اس[ئإأا]ل[هة]|س[ؤو]ال|اختبار|امتحان|quiz|questions?))/i.test(q)) {
    return true;
  }
  return /(?:اختبار|امتحان|quiz)/i.test(q) && !/^(?:اشرح|حل|فسر|ما\s+إجابة|explain|solve)/i.test(q);
}

export function createAiTutorSidebar({ document: currentDoc, currentPage, onClose } = {}) {
  let state = { currentDoc, currentPage };
  const aside = el('aside', { className: 'viewer-sidebar ai-tutor-sidebar no-print' });

  const makeWelcome = () => ({
    id: 'welcome_1',
    role: 'assistant',
    text: t(
      `أهلاً بك يا بطل! 👋 أنا «معلمك الذكي AI» لمساعدتك في مذاكرة «${state.currentDoc?.title || ''}». اسألني عن أي درس في صفحة ${state.currentPage?.pageNumber || 1}، أو اطلب «اعمل أسئلة تفاعلية على المذكرة» وسأجهزها لك فوراً! 🎯`,
      `Welcome! 👋 I am your Smart AI Tutor helping you with "${state.currentDoc?.title || ''}". Ask me anything on page ${state.currentPage?.pageNumber || 1}, or ask for an interactive quiz to practice right here! 🎯`
    ),
  });

  let messages = [makeWelcome()];
  let inputQuestion = '';
  let includePageImage = true;
  let isLoading = false;
  let loadingQuizMode = false;
  let errorMsg = null;
  let attachments = [];
  let pageCheckLabelEl = null;
  let speakingMsgId = null;
  let activeAudioHandle = null;
  let isRecordingVoice = false;
  let isTranscribingVoice = false;
  let mediaRecorder = null;
  let micStream = null;
  let micChunks = [];
  let isSidebarDestroyed = false;

  // Interactive Quiz Runner Modal State
  let quizModalEl = null;
  let activeQuizMsg = null;
  let qIndex = 0;
  let answers = {};
  let checkedQuestions = {};
  let quizFinished = false;

  const fileInput = el('input', {
    type: 'file',
    accept: 'image/*,.pdf,audio/*,.txt,.md,.json,.csv',
    className: 'hidden',
    onChange: (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (ev) => {
        const res = ev.target?.result;
        if (file.type.startsWith('image/') && typeof res === 'string') {
          const compressed = await compressImageForAi(res);
          attachments.push({ id: 'att_' + Date.now(), type: 'image', name: file.name, dataUrl: compressed });
        } else if ((file.type === 'application/pdf' || file.type.startsWith('audio/')) && typeof res === 'string') {
          if (res.length > 11_000_000) {
            errorMsg = t('حجم الملف كبير جداً (الحد الأقصى 8 ميجابايت).', 'File is too large (max 8MB).');
          } else {
            attachments.push({
              id: 'att_' + Date.now(),
              type: file.type.startsWith('audio/') ? 'audio' : 'pdf',
              name: file.name,
              dataUrl: res,
            });
          }
        } else if (typeof res === 'string') {
          attachments.push({ id: 'att_' + Date.now(), type: 'file', name: file.name, textContent: res.slice(0, 4000) });
        }
        render();
      };
      if (file.type.startsWith('image/') || file.type === 'application/pdf' || file.type.startsWith('audio/')) {
        reader.readAsDataURL(file);
      } else {
        reader.readAsText(file);
      }
      e.target.value = '';
    },
  });

  async function resolveCompactPageImage(doc, page) {
    const docId = doc?.id || 'doc';
    const pageNum = page?.pageNumber || 1;
    const cacheKey = `${docId}_p${pageNum}`;
    const cached = compressedPageCache.get(cacheKey);
    if (cached) return cached;

    let rawUrl = isRealImageUrl(page?.imageUrl) ? page.imageUrl : '';
    if (!rawUrl && doc?.pdfFileId && pageNum) {
      rawUrl = await ensurePdfPageRendered(doc.pdfFileId, pageNum, 1.0).catch(() => '');
    } else if (!rawUrl && doc?.id && pageNum) {
      await StorageService.ensureDocumentPagesLoaded(doc.id, pageNum).catch(() => {});
      const freshDoc = StorageService.getDocumentById(doc.id);
      const freshPage = freshDoc?.pages?.find((p) => (p.pageNumber || 0) === pageNum);
      if (freshPage && isRealImageUrl(freshPage.imageUrl)) {
        rawUrl = freshPage.imageUrl;
      }
    }
    if (!rawUrl) return '';
    const compressed = await compressImageForAi(rawUrl);
    if (compressed) rememberCompressedPage(cacheKey, compressed);
    return compressed;
  }

  async function collectExtraBookletPageImages(doc, currentPageNum, queryText) {
    const wantsBookletScope = /(?:المذكر|المزكر|الكتاب|الكل|كل\s*الصفحات|booklet|note|all\s*pages)/i.test(queryText || '');
    if (!wantsBookletScope) return [];
    const pages = Array.isArray(doc?.pages) ? doc.pages : [];
    if (pages.length <= 1) return [];

    const docId = doc?.id || 'doc';
    const candidates = pages
      .filter((p) => (p.pageNumber || 1) !== currentPageNum && (compressedPageCache.has(`${docId}_p${p.pageNumber}`) || isRealImageUrl(p.imageUrl)))
      .slice(0, 2);
    if (candidates.length === 0) return [];

    const results = [];
    for (const candidate of candidates) {
      const cacheKey = `${docId}_p${candidate.pageNumber}`;
      if (compressedPageCache.has(cacheKey)) {
        results.push(compressedPageCache.get(cacheKey));
        continue;
      }
      const compressed = await compressImageForAi(candidate.imageUrl);
      if (compressed) {
        rememberCompressedPage(cacheKey, compressed);
        results.push(compressed);
      }
    }
    return results;
  }

  function closeQuizModal() {
    if (quizModalEl) {
      quizModalEl.remove();
      quizModalEl = null;
    }
    activeQuizMsg = null;
  }

  function renderQuizModal() {
    if (!activeQuizMsg?.quiz) return;
    const quiz = activeQuizMsg.quiz;
    const qs = Array.isArray(quiz.questions) ? quiz.questions : [];
    if (qs.length === 0) {
      closeQuizModal();
      return;
    }

    if (!quizModalEl) {
      quizModalEl = el('div', {
        className: 'q-modal-backdrop no-print',
        style: { zIndex: '1200' },
        onClick: (e) => {
          if (e.target === quizModalEl) closeQuizModal();
        },
      });
      document.body.appendChild(quizModalEl);
    }
    clearEl(quizModalEl);

    const dialog = el('div', { className: 'q-modal-dialog modal-lg' });

    dialog.appendChild(el('div', { className: 'q-modal-header' }, [
      el('div', { className: 'flex items-center gap-2', style: { minWidth: '0' } }, [
        icon('FileQuestion', 20),
        el('span', { className: 'font-black text-base truncate' }, quiz.title || t('اختبار تفاعلي', 'Interactive Quiz')),
        el('span', { className: 'q-badge badge-emerald' }, `${qs.length} ${t('أسئلة', 'Q')}`),
      ]),
      el('button', {
        type: 'button',
        className: 'btn btn-ghost btn-icon',
        onClick: closeQuizModal,
      }, icon('X', 18)),
    ]));

    const body = el('div', { className: 'q-modal-body flex flex-col gap-4' });

    if (quizFinished) {
      const score = qs.reduce((acc, q, idx) => acc + (answers[idx] === q.correctIndex ? 1 : 0), 0);
      const pct = qs.length > 0 ? Math.round((score / qs.length) * 100) : 0;
      activeQuizMsg.quizResult = { score, total: qs.length, pct };

      body.appendChild(el('div', { className: 'text-center p-4 flex flex-col items-center gap-3' }, [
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
        el('p', { className: 'text-xs font-bold text-muted', style: { margin: 0 } },
          pct >= 80
            ? t('ممتاز يا بطل! أداء رائع في المذكرة 🌟', 'Awesome job! Great mastery of this note 🌟')
            : pct >= 50
              ? t('أحسنت! راجع الإجابات بالأسفل لتصل للدرجة النهائية 💪', 'Good job! Review the explanations below to reach 100% 💪')
              : t('محاولة جيدة! راجع الشرح وجرب مرة أخرى 🚀', 'Nice try! Review the explanations and try again 🚀')
        ),
        el('div', { className: 'flex gap-2 mt-2' }, [
          el('button', {
            type: 'button',
            className: 'btn btn-emerald',
            onClick: () => {
              qIndex = 0;
              answers = {};
              checkedQuestions = {};
              quizFinished = false;
              renderQuizModal();
            },
          }, [icon('RotateCw', 15), el('span', null, t('إعادة المحاولة', 'Try Again'))]),
          el('button', {
            type: 'button',
            className: 'btn btn-outline',
            onClick: () => {
              closeQuizModal();
              render();
            },
          }, t('إغلاق', 'Close')),
        ]),
      ]));

      qs.forEach((q, idx) => {
        const opts = q.options || [];
        const chosen = answers[idx];
        const ok = chosen === q.correctIndex;
        body.appendChild(el('div', {
          className: 'p-3 rounded-2xl border flex flex-col gap-1',
          style: {
            borderColor: ok ? 'rgba(16,185,129,0.5)' : 'rgba(244,63,94,0.5)',
            background: ok ? 'rgba(16,185,129,0.06)' : 'rgba(244,63,94,0.06)',
          },
        }, [
          el('div', { className: 'text-sm font-black' }, `${idx + 1}. ${q.questionText}`),
          chosen !== undefined && !ok
            ? el('div', { className: 'text-xs font-bold', style: { color: '#e11d48' } }, t(`إجابتك: ${opts[chosen] || ''}`, `Your answer: ${opts[chosen] || ''}`))
            : null,
          el('div', { className: 'text-xs font-bold', style: { color: '#059669' } }, ok
            ? t(`إجابتك صحيحة ✓: ${opts[q.correctIndex] || ''}`, `Correct ✓: ${opts[q.correctIndex] || ''}`)
            : t(`الإجابة الصحيحة ✓: ${opts[q.correctIndex] || ''}`, `Correct Answer ✓: ${opts[q.correctIndex] || ''}`)),
          q.explanation
            ? el('div', { className: 'text-xs text-muted font-bold mt-1' }, `💡 ${q.explanation}`)
            : null,
        ]));
      });
    } else {
      const currentQ = qs[qIndex] || qs[0];
      const selectedIdx = answers[qIndex];
      const isChecked = Boolean(checkedQuestions[qIndex]);
      const letters = getLanguage() === 'en' ? ['A', 'B', 'C', 'D'] : ['أ', 'ب', 'ج', 'د'];

      body.appendChild(el('div', { className: 'flex items-center justify-between gap-2 text-xs font-black text-muted' }, [
        el('span', null, t(`السؤال ${qIndex + 1} من ${qs.length}`, `Question ${qIndex + 1} of ${qs.length}`)),
        el('progress', { className: 'semantic-progress', style: { maxWidth: '10rem' }, value: qIndex + 1, max: qs.length }),
      ]));

      // Quick question navigator pills
      body.appendChild(el('div', { className: 'flex flex-wrap gap-1' }, qs.map((_, idx) => {
        const isCur = idx === qIndex;
        const hasAns = answers[idx] !== undefined;
        return el('button', {
          type: 'button',
          className: `btn btn-sm ${isCur ? 'btn-purple' : (hasAns ? 'btn-soft-emerald' : 'btn-outline')}`,
          style: { minWidth: '2rem', padding: '0.25rem 0.5rem', fontSize: '0.72rem' },
          onClick: () => {
            qIndex = idx;
            renderQuizModal();
          },
        }, String(idx + 1));
      })));

      body.appendChild(el('h3', { className: 'text-lg font-black', style: { margin: 0, lineHeight: '1.6' } }, currentQ.questionText));

      const optsList = currentQ.options || [];
      body.appendChild(el('div', { className: 'flex flex-col gap-2' }, optsList.map((optText, optIdx) => {
        const isSelected = selectedIdx === optIdx;
        const isCorrectOpt = currentQ.correctIndex === optIdx;
        let btnClass = isSelected ? 'btn-emerald' : 'btn-outline';
        let customStyle = { padding: '0.85rem 1rem', whiteSpace: 'normal', textAlign: 'start' };

        if (isChecked) {
          if (isCorrectOpt) {
            btnClass = 'btn-emerald';
          } else if (isSelected && !isCorrectOpt) {
            btnClass = 'btn-rose';
          } else {
            btnClass = 'btn-outline';
          }
        }

        return el('button', {
          type: 'button',
          className: `btn w-full justify-between ${btnClass}`,
          style: customStyle,
          disabled: isChecked,
          onClick: () => {
            answers[qIndex] = optIdx;
            renderQuizModal();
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
        body.appendChild(el('div', {
          className: 'p-3 rounded-2xl border text-xs font-bold',
          style: {
            borderColor: okNow ? 'rgba(16,185,129,0.5)' : 'rgba(245,158,11,0.5)',
            background: okNow ? 'rgba(16,185,129,0.08)' : 'rgba(245,158,11,0.08)',
            lineHeight: '1.6',
          },
        }, `${okNow ? t('إجابة صحيحة! 👏', 'Correct! 👏') : t('الإجابة الصحيحة موضحة بالأعلى.', 'See the correct answer highlighted above.')} 💡 ${currentQ.explanation}`));
      }

      const isLast = qIndex >= qs.length - 1;
      body.appendChild(el('div', { className: 'flex flex-wrap items-center justify-between gap-2 pt-3', style: { borderTop: '1px solid var(--border-color)' } }, [
        el('button', {
          type: 'button',
          className: 'btn btn-outline btn-sm',
          disabled: qIndex <= 0,
          onClick: () => {
            qIndex = Math.max(0, qIndex - 1);
            renderQuizModal();
          },
        }, [icon(isRTL() ? 'ChevronRight' : 'ChevronLeft', 15), el('span', null, t('السابق', 'Prev'))]),

        el('div', { className: 'flex items-center gap-2' }, [
          !isChecked && selectedIdx !== undefined
            ? el('button', {
                type: 'button',
                className: 'btn btn-soft-amber btn-sm',
                onClick: () => {
                  checkedQuestions[qIndex] = true;
                  renderQuizModal();
                },
              }, t('تأكد من الإجابة ✓', 'Check Answer ✓'))
            : null,
          el('button', {
            type: 'button',
            className: 'btn btn-emerald',
            onClick: () => {
              if (!isLast) {
                qIndex += 1;
                renderQuizModal();
              } else {
                quizFinished = true;
                const score = qs.reduce((acc, q, i) => acc + (answers[i] === q.correctIndex ? 1 : 0), 0);
                const missed = qs
                  .map((q, i) => ({ q, chosen: answers[i] }))
                  .filter(({ q, chosen }) => chosen !== q.correctIndex)
                  .map(({ q }) => ({
                    questionText: q.questionText,
                    options: q.options || [],
                    correctIndex: q.correctIndex,
                    explanation: q.explanation || '',
                    subject: state.currentDoc?.subject || 'custom',
                    quizTitle: activeQuizMsg?.quiz?.title || t('اختبار المعلم الذكي', 'AI Tutor Quiz'),
                  }));
                if (missed.length > 0) MistakesService.addMistakes(missed);
                GamificationService.recordQuizResult({
                  title: activeQuizMsg?.quiz?.title || t('اختبار المعلم الذكي', 'AI Tutor Quiz'),
                  subject: state.currentDoc?.subject || 'custom',
                  score,
                  total: qs.length,
                });
                try { confetti({ particleCount: 70, spread: 70, origin: { y: 0.6 } }); } catch {}
                renderQuizModal();
                render();
              }
            },
          }, [
            el('span', null, isLast ? t('إنهاء وعرض النتيجة 🎉', 'Finish & See Score 🎉') : t('التالي', 'Next')),
            icon(isRTL() ? 'ChevronLeft' : 'ChevronRight', 15),
          ]),
        ]),
      ]));
    }

    dialog.appendChild(body);
    quizModalEl.appendChild(dialog);
  }

  function openInteractiveQuizModal(msg) {
    if (!msg?.quiz?.questions?.length) return;
    activeQuizMsg = msg;
    qIndex = 0;
    answers = {};
    checkedQuestions = {};
    quizFinished = false;
    renderQuizModal();
  }

  async function sendQuestion(questionText, { mode } = {}) {
    const q = (questionText || inputQuestion).trim();
    if ((!q && attachments.length === 0) || isLoading) return;

    const currentAttachments = [...attachments];
    const displayQ = q || t('اشرح لي الملف/الصورة المرفقة', 'Explain the attached image/file');
    const explicitQuizMode = mode === 'interactive_quiz' || looksLikeInteractiveQuizRequest(displayQ);

    messages.push({ id: 'u_' + Date.now(), role: 'user', text: displayQ });
    inputQuestion = '';
    attachments = [];
    isLoading = true;
    loadingQuizMode = explicitQuizMode;
    errorMsg = null;
    render();

    try {
      let pageImage = '';
      let extraPageImages = [];
      if (includePageImage) {
        pageImage = await resolveCompactPageImage(state.currentDoc, state.currentPage);
        if (explicitQuizMode) {
          extraPageImages = await collectExtraBookletPageImages(
            state.currentDoc,
            state.currentPage?.pageNumber || 1,
            displayQ
          );
        }
      }

      const subj = getSubjectInfo(state.currentDoc?.subject);
      const res = await fetch('/api/ai-tutor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: displayQ,
          docTitle: state.currentDoc?.title || '',
          docDescription: state.currentDoc?.description || '',
          subjectName: getLanguage() === 'en' ? subj.nameEn : subj.nameAr,
          pageNumber: state.currentPage?.pageNumber || 1,
          totalPages: Array.isArray(state.currentDoc?.pages) ? state.currentDoc.pages.length : 1,
          pageImage,
          extraPageImages,
          mode: explicitQuizMode ? 'interactive_quiz' : 'chat',
          chatHistory: messages.slice(-6).map((m) => ({ role: m.role, text: m.text })),
          attachments: currentAttachments,
          language: getLanguage(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t('تعذر الحصول على رد المعلم الذكي', 'AI tutor failed'));

      const assistantMsg = {
        id: 'a_' + Date.now(),
        role: 'assistant',
        text: data?.reply || data?.answer || t('تم الشرح بنجاح.', 'Explained.'),
        ...(data?.quiz && Array.isArray(data.quiz.questions) && data.quiz.questions.length > 0
          ? { quiz: data.quiz, quizResult: null }
          : {}),
      };
      messages.push(assistantMsg);
    } catch (err) {
      errorMsg = err?.message || t('حدث خطأ في الاتصال بالمعلم الذكي.', 'Connection error.');
    } finally {
      isLoading = false;
      loadingQuizMode = false;
      render();
    }
  }

  function stopTutorSpeech() {
    try { activeAudioHandle?.stop?.(); } catch {}
    activeAudioHandle = null;
    try { window.speechSynthesis?.cancel(); } catch {}
    speakingMsgId = null;
  }

  function stopVoiceInput({ submit = false } = {}) {
    if (mediaRecorder) {
      try {
        if (!submit) {
          mediaRecorder.ondataavailable = null;
          mediaRecorder.onstop = null;
        }
        if (mediaRecorder.state !== 'inactive') {
          mediaRecorder.stop();
        }
      } catch {}
      if (!submit) {
        mediaRecorder = null;
        micChunks = [];
      }
    }
    if (!submit && micStream) {
      try { micStream.getTracks().forEach((tr) => tr.stop()); } catch {}
      micStream = null;
    }
    if (!submit) isRecordingVoice = false;
  }

  async function toggleTutorVoiceMic() {
    if (isLoading || isTranscribingVoice) return;
    if (isRecordingVoice) {
      isRecordingVoice = false;
      stopVoiceInput({ submit: true });
      render();
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof window.MediaRecorder === 'undefined') {
      errorMsg = t('الميكروفون غير متاح في هذا المتصفح، يمكنك كتابة سؤالك أو إرفاق ملف.', 'Mic recording unavailable here. Please type or attach a file.');
      render();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (isSidebarDestroyed) {
        stream.getTracks().forEach((tr) => tr.stop());
        return;
      }
      micStream = stream;
      micChunks = [];
      const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const supportedMime = mimeCandidates.find((m) => {
        try { return MediaRecorder.isTypeSupported(m); } catch { return false; }
      }) || '';
      const rec = supportedMime ? new MediaRecorder(stream, { mimeType: supportedMime }) : new MediaRecorder(stream);
      mediaRecorder = rec;
      isRecordingVoice = true;
      errorMsg = null;
      render();

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) micChunks.push(ev.data);
      };
      rec.onstop = async () => {
        const chunks = micChunks.slice();
        const usedMime = rec.mimeType || supportedMime || 'audio/webm';
        mediaRecorder = null;
        micChunks = [];
        if (micStream) {
          try { micStream.getTracks().forEach((tr) => tr.stop()); } catch {}
          micStream = null;
        }
        isRecordingVoice = false;
        if (isSidebarDestroyed || chunks.length === 0) {
          if (!isSidebarDestroyed) render();
          return;
        }
        const blob = new Blob(chunks, { type: usedMime });
        if (blob.size < 350) {
          render();
          return;
        }
        isTranscribingVoice = true;
        render();
        try {
          const dataUrl = await new Promise((resolve, reject) => {
            const fr = new FileReader();
            fr.onerror = () => reject(new Error('Audio read error'));
            fr.onload = () => resolve(String(fr.result || ''));
            fr.readAsDataURL(blob);
          });
          const res = await fetch('/api/ai-transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64: dataUrl, mimeType: usedMime, language: getLanguage() }),
          });
          const json = await res.json().catch(() => ({}));
          if (isSidebarDestroyed) return;
          isTranscribingVoice = false;
          if (!res.ok) throw new Error(json?.error || t('تعذر فهم الصوت', 'Transcription failed'));
          const text = String(json?.text || '').trim();
          if (text) {
            await sendQuestion(text);
          } else {
            errorMsg = t('لم يُسمع سؤال واضح، حاول مجدداً.', 'No clear question heard. Please try again.');
            render();
          }
        } catch (err) {
          isTranscribingVoice = false;
          if (!isSidebarDestroyed) {
            errorMsg = err?.message || t('تعذر تحويل الصوت لنص.', 'Voice transcription error.');
            render();
          }
        }
      };
      rec.start(250);
    } catch {
      isRecordingVoice = false;
      errorMsg = t('يرجى السماح بصلاحية الميكروفون أو كتابة سؤالك.', 'Please allow mic access or type your question.');
      render();
    }
  }

  async function speakReply(text, msgId) {
    if (!text) return;
    if (speakingMsgId === msgId) {
      stopTutorSpeech();
      render();
      return;
    }
    unlockAudioNow();
    stopTutorSpeech();
    speakingMsgId = msgId;
    render();

    const isEn = !/[\u0600-\u06FF]/.test(text);
    let audioBase64 = null;
    let audioMimeType = null;
    try {
      const ttsRes = await fetch('/api/ai-tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: String(text).slice(0, 1800),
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
      // Fallback handled by playAiAudioOrSpeech
    }
    if (isSidebarDestroyed || speakingMsgId !== msgId) return;
    activeAudioHandle = playAiAudioOrSpeech({
      text,
      audioBase64,
      audioMimeType,
      lang: isEn ? 'en-US' : 'ar-EG',
      onEnd: () => {
        activeAudioHandle = null;
        speakingMsgId = null;
        if (!isSidebarDestroyed) render();
      },
      onBlocked: () => {
        activeAudioHandle = null;
        speakingMsgId = null;
        if (!isSidebarDestroyed) render();
      },
    });
  }

  function render() {
    clearEl(aside);

    aside.appendChild(el('div', {
      className: 'p-4 flex items-center justify-between',
      style: { borderBottom: '1px solid var(--border-color)', background: 'linear-gradient(135deg, rgba(168,85,247,0.14), rgba(99,102,241,0.1))' },
    }, [
      el('div', { className: 'flex items-center gap-2' }, [
        icon('Brain', 18),
        el('div', { className: 'flex flex-col' }, [
          el('span', { className: 'font-black text-sm', style: { lineHeight: '1.15' } }, t('المعلم الذكي AI', 'Smart AI Tutor')),
          el('span', { className: 'text-muted', style: { fontSize: '0.66rem', fontWeight: 700, lineHeight: '1.15' } }, 'Powered by OpenAI Gemini'),
        ]),
      ]),
      el('div', { className: 'flex items-center gap-1' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-icon',
          title: t('محادثة جديدة', 'Reset chat'),
          onClick: () => {
            stopVoiceInput();
            stopTutorSpeech();
            closeQuizModal();
            attachments = [];
            messages = [makeWelcome()];
            errorMsg = null;
            render();
          },
        }, icon('RotateCw', 15)),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-icon',
          onClick: () => onClose?.(),
        }, icon('X', 17)),
      ]),
    ]));

    // Quick preset prompts
    const quickBar = el('div', {
      className: 'p-2 flex flex-wrap gap-1',
      style: { borderBottom: '1px solid var(--border-subtle)', background: 'var(--bg-surface)' },
    }, [
      el('button', {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        style: { fontSize: '0.68rem', padding: '0.25rem 0.55rem' },
        onClick: () => sendQuestion(t(`اشرح لي هذه الصفحة (${state.currentPage?.pageNumber || 1}) ببساطة`, `Explain page ${state.currentPage?.pageNumber || 1} simply`)),
      }, t('اشرح الصفحة 📖', 'Explain Page 📖')),
      el('button', {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        style: { fontSize: '0.68rem', padding: '0.25rem 0.55rem' },
        onClick: () => sendQuestion(t('لخّص أهم النقاط في الصفحة', 'Summarize key points')),
      }, t('ملخص سريع ✨', 'Quick Summary ✨')),
      el('button', {
        type: 'button',
        className: 'btn btn-soft-emerald btn-sm',
        style: { fontSize: '0.68rem', padding: '0.25rem 0.55rem' },
        onClick: () => sendQuestion(
          t('اعمل اختبار على المذكرة', 'Make a quiz on this booklet'),
          { mode: 'interactive_quiz' }
        ),
      }, t('اعمل اختبار 🎯', 'Make Quiz 🎯')),
    ]);
    aside.appendChild(quickBar);

    const chatScroll = el('div', {
      className: 'p-3 flex flex-col gap-3 flex-1',
      style: { overflowY: 'auto', minHeight: '0' },
    });

    for (const m of messages) {
      const isUser = m.role === 'user';
      const msgBubble = el('div', {
        className: 'p-3 rounded-2xl border flex flex-col gap-2',
        style: {
          alignSelf: isUser ? 'flex-start' : 'stretch',
          background: isUser ? 'rgba(245,158,11,0.14)' : 'var(--bg-surface)',
          borderColor: isUser ? 'rgba(245,158,11,0.35)' : 'var(--border-color)',
        },
      }, [
        el('div', { className: 'flex items-center justify-between text-xs font-black text-muted' }, [
          el('span', null, isUser ? t('أنت', 'You') : t('المعلم الذكي 🤖', 'AI Tutor 🤖')),
          !isUser
            ? el('button', {
                type: 'button',
                className: `btn btn-icon ${speakingMsgId === m.id ? 'btn-rose' : 'btn-ghost'}`,
                style: { width: '1.6rem', height: '1.6rem' },
                title: speakingMsgId === m.id ? t('إيقاف القراءة', 'Stop reading') : t('قراءة الرد بصوت OpenAI Gemini', 'Read aloud with OpenAI Gemini'),
                onClick: () => void speakReply(m.text, m.id),
              }, icon(speakingMsgId === m.id ? 'VolumeX' : 'Volume2', 13))
            : null,
        ]),
        el('div', { className: 'text-xs font-bold', style: { whiteSpace: 'pre-wrap', lineHeight: '1.65' } }, m.text),
      ]);

      if (!isUser && m.quiz && Array.isArray(m.quiz.questions) && m.quiz.questions.length > 0) {
        const quizCard = el('div', {
          className: 'p-3 rounded-2xl border flex flex-col gap-2 mt-1',
          style: {
            background: 'linear-gradient(135deg, rgba(16,185,129,0.12), rgba(5,150,105,0.06))',
            borderColor: 'rgba(16,185,129,0.45)',
          },
        }, [
          el('div', { className: 'flex items-center justify-between gap-2' }, [
            el('div', { className: 'flex items-center gap-2 font-black text-xs', style: { color: '#059669' } }, [
              icon('FileQuestion', 16),
              el('span', null, m.quiz.title || t('اختبار تفاعلي', 'Interactive Quiz')),
            ]),
            el('span', { className: 'q-badge badge-emerald', style: { fontSize: '0.65rem' } }, `${m.quiz.questions.length} ${t('أسئلة', 'Q')}`),
          ]),
          m.quizResult
            ? el('div', { className: 'text-xs font-black', style: { color: '#059669' } },
                t(`النتيجة السابقة: ${m.quizResult.score} / ${m.quizResult.total} (${m.quizResult.pct}%) ✅`, `Last score: ${m.quizResult.score} / ${m.quizResult.total} (${m.quizResult.pct}%) ✅`))
            : null,
          el('button', {
            type: 'button',
            className: 'btn btn-emerald btn-sm w-full',
            onClick: () => openInteractiveQuizModal(m),
          }, [
            icon('Play', 14),
            el('span', null, m.quizResult ? t('إعادة فتح الاختبار 🔄', 'Retake Quiz 🔄') : t('فتح الاختبار 🎯', 'Open Quiz 🎯')),
          ]),
        ]);
        msgBubble.appendChild(quizCard);
      }

      chatScroll.appendChild(msgBubble);
    }

    if (isLoading) {
      chatScroll.appendChild(el('div', { className: 'text-xs font-bold text-muted p-2 flex items-center gap-2' }, [
        el('span', { className: 'spinner-sm' }),
        el('span', null, loadingQuizMode ? t('جاري تجهيز الأسئلة التفاعلية...', 'Creating interactive quiz...') : t('المعلم الذكي يجهز الشرح...', 'Thinking...')),
      ]));
    }
    if (errorMsg) {
      chatScroll.appendChild(el('div', { className: 'text-xs font-bold p-2', style: { color: '#e11d48' } }, errorMsg));
    }

    aside.appendChild(chatScroll);
    setTimeout(() => { chatScroll.scrollTop = chatScroll.scrollHeight; }, 20);

    // Input footer
    const footer = el('form', {
      className: 'p-3 flex flex-col gap-2',
      style: { borderTop: '1px solid var(--border-color)', background: 'var(--bg-surface)' },
      onSubmit: (e) => {
        e.preventDefault();
        sendQuestion();
      },
    });

    if (attachments.length > 0) {
      footer.appendChild(el('div', { className: 'flex flex-wrap gap-1' }, attachments.map((a) =>
        el('span', { className: 'q-badge badge-indigo' }, [
          el('span', null, a.name),
          el('button', {
            type: 'button',
            style: { border: 'none', background: 'transparent', color: 'inherit' },
            onClick: () => { attachments = attachments.filter((x) => x.id !== a.id); render(); },
          }, '✕'),
        ])
      )));
    }

    pageCheckLabelEl = el('span', null, t(`تحليل صورة الصفحة الحالية (${state.currentPage?.pageNumber || 1})`, `Analyze current page (${state.currentPage?.pageNumber || 1})`));
    footer.appendChild(el('label', { className: 'flex items-center gap-2 text-xs font-bold text-muted', style: { cursor: 'pointer' } }, [
      el('input', {
        type: 'checkbox',
        checked: includePageImage,
        onChange: (e) => { includePageImage = e.target.checked; },
      }),
      pageCheckLabelEl,
    ]));

    footer.appendChild(el('div', { className: 'flex items-center gap-2' }, [
      el('button', {
        type: 'button',
        className: 'btn btn-outline btn-icon',
        title: t('إرفاق صورة أو PDF أو صوت', 'Attach image/PDF/audio'),
        onClick: () => fileInput.click(),
      }, icon('Plus', 16)),
      el('button', {
        type: 'button',
        className: `btn btn-icon ${isRecordingVoice ? 'btn-rose' : 'btn-outline'}`,
        title: isRecordingVoice ? t('إرسال السؤال الصوتي ⏹', 'Send Voice ⏹') : t('اسأل بالصوت عبر OpenAI Gemini 🎤', 'Ask by Voice with OpenAI Gemini 🎤'),
        disabled: isLoading || isTranscribingVoice,
        onClick: () => void toggleTutorVoiceMic(),
      }, icon(isTranscribingVoice ? 'Loader2' : isRecordingVoice ? 'Square' : 'Mic', 16, { className: isTranscribingVoice ? 'animate-spin' : '' })),
      fileInput,
      el('input', {
        type: 'text',
        className: 'q-input flex-1',
        value: inputQuestion,
        placeholder: isRecordingVoice
          ? t('جاري تسجيل سؤالك... اضغط إيقاف للإرسال', 'Recording... tap stop to send')
          : isTranscribingVoice
            ? t('جاري فهم صوتك عبر OpenAI Gemini...', 'Transcribing with OpenAI Gemini...')
            : t('اكتب سؤالك أو اطلب أسئلة تفاعلية...', 'Ask or request an interactive quiz...'),
        onInput: (e) => { inputQuestion = e.target.value; },
      }),
      el('button', {
        type: 'submit',
        className: 'btn btn-purple btn-icon',
        disabled: isLoading || isTranscribingVoice,
      }, icon('Send', 16)),
    ]));

    aside.appendChild(footer);
  }

  render();

  return {
    el: aside,
    update(next = {}) {
      const prevDocId = state.currentDoc?.id;
      state = { ...state, ...next };
      if (next.document && next.document.id !== prevDocId) {
        closeQuizModal();
        messages = [makeWelcome()];
        errorMsg = null;
        render();
        return;
      }
      if (pageCheckLabelEl) {
        pageCheckLabelEl.textContent = t(
          `تحليل صورة الصفحة الحالية (${state.currentPage?.pageNumber || 1})`,
          `Analyze current page (${state.currentPage?.pageNumber || 1})`
        );
      }
    },
    destroy() {
      isSidebarDestroyed = true;
      stopVoiceInput();
      stopTutorSpeech();
      closeQuizModal();
      clearEl(aside);
    },
  };
}
