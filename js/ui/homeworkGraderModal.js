import confetti from 'canvas-confetti';
import { el, clearEl, setSafeImageSrc, t, getLanguage, SUBJECTS } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { GamificationService } from '../services/gamificationService.js';
import { unlockAudioNow, playAiAudioOrSpeech } from '../services/audioUnlock.js';

function compressImageFileToDataUrl(file, maxDim = 1280) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > maxDim || h > maxDim) {
          const ratio = Math.min(maxDim / w, maxDim / h);
          w = Math.max(1, Math.round(w * ratio));
          h = Math.max(1, Math.round(h * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result || ''));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function createHomeworkGraderModal({ grade = 'الصف الخامس الابتدائي', onClose } = {}) {
  let isDestroyed = false;
  let imageDataUrl = '';
  let selectedSubject = SUBJECTS[0].id;
  let notesText = '';
  let isGrading = false;
  let isSpeakingReport = false;
  let activeAudioHandle = null;
  let errorMsg = '';
  let report = null;

  const backdrop = el('div', {
    className: 'q-modal-backdrop',
    onClick: (e) => { if (e.target === backdrop) close(); },
  });
  const dialog = el('div', { className: 'q-modal-dialog modal-lg' });
  const header = el('div', { className: 'q-modal-header' });
  const body = el('div', { className: 'q-modal-body' });

  function close() {
    if (isDestroyed) return;
    destroy();
    onClose?.();
  }

  function renderHeader() {
    clearEl(header);
    header.append(
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '0.6rem' } },
        el('div', { className: 'q-badge badge-emerald', style: { padding: '0.5rem' } }, icon('Camera', 20)),
        el('div', {},
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' } },
            el('h3', { style: { margin: 0, fontSize: '1.08rem', fontWeight: 800 } }, t('المصحح الذكي للواجبات المصورة 📸', 'AI Photo Homework Grader 📸')),
            el('span', { className: 'q-badge badge-indigo', style: { fontSize: '0.65rem', padding: '0.12rem 0.5rem' } }, 'Powered by OpenAI Gemini')
          ),
          el('div', { style: { fontSize: '0.78rem', color: 'var(--text-muted)' } }, t('ارفع صورة كراستك أو ورقة الحل وسيصححها المعلم الذكي خطوة بخطوة', 'Snap or upload your homework page for instant AI grading and step-by-step feedback'))
        )
      ),
      el('button', { type: 'button', className: 'btn btn-ghost btn-icon', onClick: close }, icon('X', 20))
    );
  }

  async function handleFileSelect(file) {
    if (!file) return;
    errorMsg = '';
    report = null;
    try {
      imageDataUrl = await compressImageFileToDataUrl(file);
      if (!isDestroyed) renderBody();
    } catch {
      errorMsg = t('تعذر قراءة هذه الصورة. اختر صورة واضحة.', 'Could not read image. Please pick a clear photo.');
      if (!isDestroyed) renderBody();
    }
  }

  async function submitHomework() {
    if (!imageDataUrl || isGrading) return;
    isGrading = true;
    errorMsg = '';
    report = null;
    renderBody();

    const subjObj = SUBJECTS.find((s) => s.id === selectedSubject);
    try {
      const res = await fetch('/api/ai-grade-homework', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageDataUrl,
          subjectName: subjObj ? t(subjObj.nameAr, subjObj.nameEn) : '',
          notes: notesText,
          grade,
          language: getLanguage(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (isDestroyed) return;
      if (!res.ok || !json?.success || !json.report) {
        errorMsg = json?.error || t('تعذر تصحيح الواجب الآن. أعد المحاولة.', 'Could not grade homework right now.');
      } else {
        report = json.report;
        GamificationService.recordHomeworkGraded();
        if (report.maxScore > 0 && report.score / report.maxScore >= 0.7) {
          try { confetti({ particleCount: 55, spread: 60, origin: { y: 0.65 } }); } catch {}
        }
      }
    } catch {
      if (!isDestroyed) errorMsg = t('فشل الاتصال بالخادم لتصحيح الواجب.', 'Network error while grading homework.');
    } finally {
      isGrading = false;
      if (!isDestroyed) renderBody();
    }
  }

  function renderBody() {
    clearEl(body);

    const fileInput = el('input', {
      type: 'file',
      accept: 'image/*',
      style: { display: 'none' },
      onChange: (e) => void handleFileSelect(e.target?.files?.[0]),
    });
    const cameraInput = el('input', {
      type: 'file',
      accept: 'image/*',
      capture: 'environment',
      style: { display: 'none' },
      onChange: (e) => void handleFileSelect(e.target?.files?.[0]),
    });

    const subjSelect = el('select', {
      className: 'q-input',
      value: selectedSubject,
      onChange: (e) => { selectedSubject = e.target.value; },
    },
      ...SUBJECTS.map((s) => el('option', { value: s.id, selected: s.id === selectedSubject }, t(s.nameAr, s.nameEn)))
    );

    const notesInput = el('input', {
      type: 'text',
      className: 'q-input',
      value: notesText,
      placeholder: t('ملاحظة اختيارية (مثلاً: صحح السؤال رقم 3)...', 'Optional note (e.g., focus on problem #3)...'),
      onInput: (e) => { notesText = e.target.value; },
    });

    const uploadCard = el('div', { className: 'q-panel', style: { padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.85rem', marginBottom: '1rem' } },
      fileInput,
      cameraInput,
      el('div', { className: 'grid-2' },
        el('div', {},
          el('label', { className: 'q-label' }, t('المادة الدراسية', 'Subject')),
          subjSelect
        ),
        el('div', {},
          el('label', { className: 'q-label' }, t('ملاحظات للمعلم', 'Note for Teacher')),
          notesInput
        )
      ),
      el('div', { style: { display: 'flex', gap: '0.6rem', flexWrap: 'wrap' } },
        el('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => cameraInput.click() }, icon('Camera', 16), t('تصوير بالكاميرا', 'Take Photo')),
        el('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => fileInput.click() }, icon('ImagePlus', 16), t('اختيار صورة من الجهاز', 'Upload Image')),
        imageDataUrl
          ? el('button', {
              type: 'button',
              className: 'btn btn-emerald btn-sm',
              disabled: isGrading,
              onClick: () => void submitHomework(),
            }, icon(isGrading ? 'Loader2' : 'Sparkles', 16, { className: isGrading ? 'animate-spin' : '' }), isGrading ? t('جاري التصحيح...', 'Grading...') : t('صحح الواجب الآن ✨', 'Grade Homework Now ✨'))
          : null
      ),
      imageDataUrl
        ? (() => {
            const img = el('img', {
              alt: t('معاينة الواجب', 'Homework preview'),
              style: { maxHeight: '220px', width: 'auto', maxWidth: '100%', objectFit: 'contain', borderRadius: '0.75rem', border: '1px solid var(--border-color)', alignSelf: 'center' },
            });
            setSafeImageSrc(img, imageDataUrl);
            return img;
          })()
        : null
    );
    body.appendChild(uploadCard);

    if (errorMsg) {
      body.appendChild(el('div', { className: 'q-panel', style: { padding: '1rem', color: 'var(--accent-rose)', fontWeight: 700, marginBottom: '1rem' } }, errorMsg));
    }

    if (isGrading) {
      body.appendChild(
        el('div', { className: 'q-panel', style: { padding: '2rem', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.75rem' } },
          el('div', { className: 'animate-spin', style: { color: 'var(--accent-emerald)' } }, icon('Loader2', 32)),
          el('div', { style: { fontWeight: 700 } }, t('المعلم الذكي يراجع خطوات حلك بدقة...', 'AI Teacher is checking every line of your homework...'))
        )
      );
    }

    if (report) {
      const scoreBadgeCls = report.score / Math.max(1, report.maxScore) >= 0.7 ? 'badge-emerald' : 'badge-amber';
      const speakReportFeedback = async () => {
        if (isSpeakingReport) {
          activeAudioHandle?.stop?.();
          activeAudioHandle = null;
          isSpeakingReport = false;
          if (!isDestroyed) renderBody();
          return;
        }
        unlockAudioNow();
        isSpeakingReport = true;
        renderBody();
        const spokenParts = [
          report.summary,
          report.encouragement,
          ...(report.items || []).slice(0, 4).map((it) => `${it.questionLabel}: ${it.correction || ''} ${it.explanation || ''}`),
        ].filter(Boolean).join('. ');
        try {
          const ttsRes = await fetch('/api/ai-tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: spokenParts,
              language: getLanguage(),
              voiceName: 'Kore',
            }),
          });
          const ttsData = await ttsRes.json().catch(() => ({}));
          if (isDestroyed || !isSpeakingReport) return;
          activeAudioHandle = playAiAudioOrSpeech({
            text: spokenParts,
            audioBase64: ttsRes.ok ? ttsData?.audioBase64 : null,
            audioMimeType: ttsRes.ok ? ttsData?.audioMimeType : null,
            lang: getLanguage() === 'en' ? 'en-US' : 'ar-EG',
            onEnd: () => {
              activeAudioHandle = null;
              isSpeakingReport = false;
              if (!isDestroyed) renderBody();
            },
          });
        } catch {
          activeAudioHandle = playAiAudioOrSpeech({
            text: spokenParts,
            lang: getLanguage() === 'en' ? 'en-US' : 'ar-EG',
            onEnd: () => {
              activeAudioHandle = null;
              isSpeakingReport = false;
              if (!isDestroyed) renderBody();
            },
          });
        }
      };
      body.appendChild(
        el('div', { className: 'q-panel', style: { padding: '1.1rem', marginBottom: '0.9rem', borderColor: 'var(--accent-emerald)' } },
          el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.5rem' } },
            el('div', { style: { fontWeight: 900, fontSize: '1.05rem' } }, t('تقرير تصحيح الواجب', 'Homework Grading Report')),
            el('div', { style: { display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' } },
              el('button', {
                type: 'button',
                className: `btn btn-sm ${isSpeakingReport ? 'btn-rose' : 'btn-soft-indigo'}`,
                onClick: () => void speakReportFeedback(),
              }, icon(isSpeakingReport ? 'VolumeX' : 'Volume2', 14), isSpeakingReport ? t('إيقاف الصوت', 'Stop') : t('استمع للتقييم 🔊', 'Listen 🔊')),
              el('span', { className: `q-badge ${scoreBadgeCls}`, style: { fontSize: '0.95rem', fontWeight: 900 } }, `${report.score} / ${report.maxScore} (+25 XP)`)
            )
          ),
          el('div', { style: { fontSize: '0.9rem', marginBottom: '0.35rem' } }, report.summary),
          el('div', { style: { fontSize: '0.84rem', color: 'var(--accent-amber)', fontWeight: 700 } }, report.encouragement)
        )
      );

      const itemsWrap = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.65rem' } });
      for (const item of (report.items || [])) {
        const badgeCls = item.status === 'correct' ? 'badge-emerald' : item.status === 'incorrect' ? 'badge-rose' : 'badge-amber';
        const statusLabel = item.status === 'correct'
          ? t('إجابة صحيحة ✅', 'Correct ✅')
          : item.status === 'incorrect'
            ? t('يحتاج تصويب ❌', 'Needs Correction ❌')
            : t('تحتاج تحسين ⚠️', 'Needs Work ⚠️');
        itemsWrap.appendChild(
          el('div', { className: 'q-panel', style: { padding: '0.85rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' } },
            el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' } },
              el('span', { style: { fontWeight: 800 } }, item.questionLabel),
              el('span', { className: `q-badge ${badgeCls}` }, statusLabel)
            ),
            item.studentAnswer ? el('div', { style: { fontSize: '0.83rem', color: 'var(--text-secondary)' } }, `${t('إجابتك', 'Your Answer')}: ${item.studentAnswer}`) : null,
            item.correction ? el('div', { style: { fontSize: '0.85rem', color: 'var(--accent-emerald)', fontWeight: 700 } }, `${t('التصويب النموذجي', 'Correction')}: ${item.correction}`) : null,
            item.explanation ? el('div', { style: { fontSize: '0.82rem', color: 'var(--text-muted)' } }, item.explanation) : null
          )
        );
      }
      body.appendChild(itemsWrap);
    }
  }

  renderHeader();
  renderBody();
  dialog.append(header, body);
  backdrop.appendChild(dialog);

  function destroy() {
    isDestroyed = true;
    activeAudioHandle?.stop?.();
    activeAudioHandle = null;
    backdrop.remove();
  }

  return { el: backdrop, destroy };
}
