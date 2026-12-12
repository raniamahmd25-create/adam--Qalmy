import { el, clearEl, getLanguage, t } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { unlockAudioNow, playAiAudioOrSpeech } from '../services/audioUnlock.js';

const TARGET_LANGUAGES = [
  { code: 'ar', nameAr: 'العربية', nameEn: 'Arabic', bcp47: 'ar-EG', dir: 'rtl' },
  { code: 'en', nameAr: 'الإنجليزية', nameEn: 'English', bcp47: 'en-US', dir: 'ltr' },
  { code: 'fr', nameAr: 'الفرنسية', nameEn: 'French', bcp47: 'fr-FR', dir: 'ltr' },
  { code: 'de', nameAr: 'الألمانية', nameEn: 'German', bcp47: 'de-DE', dir: 'ltr' },
  { code: 'es', nameAr: 'الإسبانية', nameEn: 'Spanish', bcp47: 'es-ES', dir: 'ltr' },
  { code: 'it', nameAr: 'الإيطالية', nameEn: 'Italian', bcp47: 'it-IT', dir: 'ltr' },
  { code: 'tr', nameAr: 'التركية', nameEn: 'Turkish', bcp47: 'tr-TR', dir: 'ltr' },
  { code: 'ru', nameAr: 'الروسية', nameEn: 'Russian', bcp47: 'ru-RU', dir: 'ltr' },
  { code: 'zh', nameAr: 'الصينية', nameEn: 'Chinese', bcp47: 'zh-CN', dir: 'ltr' },
  { code: 'ja', nameAr: 'اليابانية', nameEn: 'Japanese', bcp47: 'ja-JP', dir: 'ltr' },
  { code: 'ko', nameAr: 'الكورية', nameEn: 'Korean', bcp47: 'ko-KR', dir: 'ltr' },
  { code: 'pt', nameAr: 'البرتغالية', nameEn: 'Portuguese', bcp47: 'pt-BR', dir: 'ltr' },
];

const SOURCE_LANGUAGES = [
  { code: 'auto', nameAr: 'تعرّف تلقائي على اللغة', nameEn: 'Detect language', bcp47: 'en-US', dir: 'auto' },
  ...TARGET_LANGUAGES,
];

// Client-side LRU cache shared across modal opens for <1ms instant hits
const CLIENT_CACHE_MAX = 150;
const CLIENT_TRANSLATE_CACHE = new Map();

function makeCacheKey(sourceLang, targetLang, text) {
  return `${sourceLang}|${targetLang}|${text.trim()}`;
}

function getClientCached(key) {
  const hit = CLIENT_TRANSLATE_CACHE.get(key);
  if (!hit) return null;
  CLIENT_TRANSLATE_CACHE.delete(key);
  CLIENT_TRANSLATE_CACHE.set(key, hit);
  return hit;
}

function setClientCached(key, value) {
  if (!value?.translatedText) return;
  if (CLIENT_TRANSLATE_CACHE.has(key)) CLIENT_TRANSLATE_CACHE.delete(key);
  CLIENT_TRANSLATE_CACHE.set(key, value);
  while (CLIENT_TRANSLATE_CACHE.size > CLIENT_CACHE_MAX) {
    const oldest = CLIENT_TRANSLATE_CACHE.keys().next().value;
    if (!oldest) break;
    CLIENT_TRANSLATE_CACHE.delete(oldest);
  }
}

function guessSpeechLang(code, text) {
  if (code && code !== 'auto') {
    const matched = SOURCE_LANGUAGES.find((i) => i.code === code);
    if (matched) return matched.bcp47;
  }
  return /[\u0600-\u06FF]/.test(text) ? 'ar-EG' : 'en-US';
}

export function createDocumentTranslatorModal({ onClose, docTitle, getImagesPayload } = {}) {
  const uiLang = getLanguage();
  let sourceLang = 'auto';
  let targetLang = uiLang === 'en' ? 'en' : 'ar';
  let inputText = '';
  let translatedText = '';
  let pronunciation = '';
  let detectedLang = '';
  let isStreaming = false;
  let errorMsg = null;
  let copied = false;
  let copiedTimer = null;
  let speakingSide = null;
  let activeAudioHandle = null;
  let statusNote = '';
  let swapRotated = false;
  let controller = null;
  let debounceTimer = null;
  let activeRequestSeq = 0;
  let isDestroyed = false;

  const backdrop = el('div', { className: 'q-modal-backdrop' });
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });

  // Persistent DOM references (never torn down while typing or streaming)
  let srcSelectEl = null;
  let tgtSelectEl = null;
  let swapBtnEl = null;
  let srcAreaEl = null;
  let charCountEl = null;
  let clearBtnEl = null;
  let speakSrcBtnEl = null;
  let translateBtnEl = null;
  let pageTranslateBtnEl = null;
  let tgtBoxEl = null;
  let tgtTextEl = null;
  let tgtCursorEl = null;
  let statusBadgeEl = null;
  let pronEl = null;
  let speakTgtBtnEl = null;
  let copyBtnEl = null;

  function setBtnIcon(btn, iconName) {
    if (!btn) return;
    clearEl(btn);
    btn.appendChild(icon(iconName, 14));
  }

  function updateUI() {
    if (isDestroyed) return;

    const srcOpt = SOURCE_LANGUAGES.find((l) => l.code === sourceLang);
    const tgtOpt = TARGET_LANGUAGES.find((l) => l.code === targetLang);

    if (srcSelectEl && srcSelectEl.value !== sourceLang) srcSelectEl.value = sourceLang;
    if (tgtSelectEl && tgtSelectEl.value !== targetLang) tgtSelectEl.value = targetLang;
    if (srcAreaEl) {
      srcAreaEl.dir = srcOpt?.dir || 'auto';
    }
    if (charCountEl) {
      charCountEl.textContent = `${inputText.length} / 5000`;
    }
    if (clearBtnEl) {
      clearBtnEl.classList.toggle('hidden', !inputText);
    }
    if (speakSrcBtnEl) {
      speakSrcBtnEl.disabled = !inputText.trim();
      setBtnIcon(speakSrcBtnEl, speakingSide === 'source' ? 'VolumeX' : 'Volume2');
    }
    if (translateBtnEl) {
      translateBtnEl.disabled = !inputText.trim() || isStreaming;
      translateBtnEl.textContent = isStreaming
        ? t('جاري البث المباشر...', 'Streaming...')
        : t('ترجمة فورية ⚡', 'Translate ⚡');
    }
    if (pageTranslateBtnEl) {
      pageTranslateBtnEl.disabled = isStreaming;
    }

    if (tgtBoxEl) {
      tgtBoxEl.dir = tgtOpt?.dir || 'auto';
      tgtBoxEl.classList.toggle('is-streaming', isStreaming);
      tgtBoxEl.classList.toggle('is-error', Boolean(errorMsg));
    }
    if (tgtTextEl) {
      if (errorMsg) {
        tgtTextEl.textContent = errorMsg;
        tgtTextEl.className = 'translator-output-text is-error';
      } else if (translatedText) {
        tgtTextEl.textContent = translatedText;
        tgtTextEl.className = 'translator-output-text';
      } else if (isStreaming) {
        tgtTextEl.textContent = '';
        tgtTextEl.className = 'translator-output-text';
      } else {
        tgtTextEl.textContent = t(
          'اكتب أو الصق أي نص لتظهر الترجمة الفورية كلمة بكلمة...',
          'Type or paste text for instant word-by-word translation...'
        );
        tgtTextEl.className = 'translator-output-text is-placeholder';
      }
    }
    if (tgtCursorEl) {
      tgtCursorEl.classList.toggle('hidden', !isStreaming);
    }
    if (statusBadgeEl) {
      if (isStreaming) {
        statusBadgeEl.textContent = t('بث فوري ⚡', 'Live ⚡');
        statusBadgeEl.className = 'q-badge badge-indigo';
        statusBadgeEl.classList.remove('hidden');
      } else if (statusNote) {
        statusBadgeEl.textContent = statusNote;
        statusBadgeEl.className = 'q-badge badge-emerald';
        statusBadgeEl.classList.remove('hidden');
      } else {
        statusBadgeEl.classList.add('hidden');
      }
    }
    if (pronEl) {
      if (pronunciation) {
        pronEl.textContent = `${t('النطق:', 'Pronunciation:')} ${pronunciation}`;
        pronEl.classList.remove('hidden');
      } else {
        pronEl.textContent = '';
        pronEl.classList.add('hidden');
      }
    }
    if (speakTgtBtnEl) {
      speakTgtBtnEl.disabled = !translatedText.trim();
      setBtnIcon(speakTgtBtnEl, speakingSide === 'target' ? 'VolumeX' : 'Volume2');
    }
    if (copyBtnEl) {
      copyBtnEl.disabled = !translatedText.trim();
      setBtnIcon(copyBtnEl, copied ? 'Check' : 'Copy');
    }
  }

  function stopSpeech() {
    try { activeAudioHandle?.stop?.(); } catch {}
    activeAudioHandle = null;
    try { window.speechSynthesis?.cancel(); } catch {}
    speakingSide = null;
  }

  function cleanupResources() {
    isDestroyed = true;
    controller?.abort();
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (copiedTimer) {
      clearTimeout(copiedTimer);
      copiedTimer = null;
    }
    stopSpeech();
  }

  function closeModal() {
    cleanupResources();
    onClose?.();
  }

  async function runTranslate({ instant = false, images = null } = {}) {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }

    const isImageMode = Array.isArray(images) && images.length > 0;
    const trimmed = inputText.trim();

    if (!trimmed && !isImageMode) {
      controller?.abort();
      activeRequestSeq += 1;
      translatedText = '';
      pronunciation = '';
      detectedLang = '';
      errorMsg = null;
      statusNote = '';
      isStreaming = false;
      updateUI();
      return;
    }

    if (!isImageMode && sourceLang !== 'auto' && sourceLang === targetLang) {
      controller?.abort();
      activeRequestSeq += 1;
      translatedText = inputText;
      pronunciation = '';
      detectedLang = sourceLang;
      errorMsg = null;
      statusNote = t('نفس اللغة', 'Same language');
      isStreaming = false;
      updateUI();
      return;
    }

    const cacheKey = !isImageMode ? makeCacheKey(sourceLang, targetLang, inputText) : '';
    if (cacheKey) {
      const cached = getClientCached(cacheKey);
      if (cached) {
        controller?.abort();
        activeRequestSeq += 1;
        translatedText = cached.translatedText;
        detectedLang = cached.detectedSourceLang || '';
        pronunciation = cached.pronunciation || '';
        errorMsg = null;
        statusNote = t('فوري ⚡', 'Instant ⚡');
        isStreaming = false;
        updateUI();
        return;
      }
    }

    controller?.abort();
    controller = new AbortController();
    const reqSeq = ++activeRequestSeq;
    const startedAt = performance.now();

    isStreaming = true;
    errorMsg = null;
    statusNote = '';
    pronunciation = '';
    if (isImageMode || !translatedText || instant) {
      translatedText = '';
    }
    updateUI();

    try {
      const res = await fetch('/api/translate/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          text: inputText,
          sourceLang,
          targetLang,
          uiLanguage: getLanguage(),
          ...(isImageMode ? { images } : {}),
        }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson?.error || t('تعذر إتمام الترجمة حالياً', 'Translation failed'));
      }

      if (!res.body) {
        // Fallback to non-stream JSON endpoint if ReadableStream is unavailable
        const fbRes = await fetch('/api/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            text: inputText,
            sourceLang,
            targetLang,
            uiLanguage: getLanguage(),
          }),
        });
        const data = await fbRes.json().catch(() => ({}));
        if (!fbRes.ok) throw new Error(data?.error || t('تعذر إتمام الترجمة حالياً', 'Translation failed'));
        if (reqSeq !== activeRequestSeq || isDestroyed) return;
        translatedText = String(data?.translatedText || '');
        detectedLang = String(data?.detectedSourceLang || '');
        pronunciation = String(data?.pronunciation || '');
        if (cacheKey && translatedText) {
          setClientCached(cacheKey, { translatedText, detectedSourceLang: detectedLang, pronunciation });
        }
        statusNote = `${Math.max(1, Math.round(performance.now() - startedAt))} ms`;
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';
      let assembled = '';
      let firstChunk = true;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (reqSeq !== activeRequestSeq || isDestroyed) return;

        sseBuffer += decoder.decode(value, { stream: true });
        const events = sseBuffer.split('\n\n');
        sseBuffer = events.pop() || '';

        for (const evBlock of events) {
          const lines = evBlock.split('\n');
          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const rawPayload = line.slice(5).trim();
            if (!rawPayload) continue;
            let payload = null;
            try {
              payload = JSON.parse(rawPayload);
            } catch {
              continue;
            }

            if (payload.type === 'chunk' && typeof payload.text === 'string') {
              if (firstChunk) {
                firstChunk = false;
                assembled = payload.text;
              } else {
                assembled += payload.text;
              }
              translatedText = assembled;
              if (tgtTextEl) {
                tgtTextEl.textContent = translatedText;
                tgtTextEl.className = 'translator-output-text';
              }
            } else if (payload.type === 'done') {
              const finalText = typeof payload.translatedText === 'string' && payload.translatedText
                ? payload.translatedText
                : assembled;
              translatedText = finalText;
              detectedLang = String(payload.detectedSourceLang || '');
              pronunciation = String(payload.pronunciation || '');
              const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
              statusNote = payload.cached
                ? t('فوري ⚡', 'Instant ⚡')
                : `${(elapsedMs / 1000).toFixed(elapsedMs < 1000 ? 2 : 1)}s ⚡`;
              if (cacheKey && finalText) {
                setClientCached(cacheKey, {
                  translatedText: finalText,
                  detectedSourceLang: detectedLang,
                  pronunciation,
                });
                // Also warm reverse cache if sourceLang was explicit
                if (detectedLang && detectedLang !== targetLang) {
                  setClientCached(makeCacheKey(targetLang, detectedLang, finalText), {
                    translatedText: inputText.trim(),
                    detectedSourceLang: targetLang,
                    pronunciation: '',
                  });
                }
              }
            } else if (payload.type === 'error') {
              throw new Error(payload.error || t('تعذر إتمام الترجمة حالياً', 'Translation failed'));
            }
          }
        }
      }
    } catch (err) {
      if (err?.name === 'AbortError' || reqSeq !== activeRequestSeq || isDestroyed) return;
      errorMsg = err?.message || t('تعذر الاتصال بخدمة الترجمة', 'Connection error');
    } finally {
      if (reqSeq === activeRequestSeq && !isDestroyed) {
        isStreaming = false;
        updateUI();
      }
    }
  }

  async function handleTranslateCurrentPage() {
    if (typeof getImagesPayload !== 'function' || isStreaming) return;
    try {
      const raw = await getImagesPayload();
      const imgs = Array.isArray(raw)
        ? raw.filter(Boolean)
        : [raw?.pageImage, ...(Array.isArray(raw?.extraPageImages) ? raw.extraPageImages : [])].filter(Boolean);
      if (imgs.length === 0) {
        errorMsg = t('لا توجد صورة صفحة متاحة للترجمة حالياً.', 'No page image available to translate.');
        updateUI();
        return;
      }
      await runTranslate({ instant: true, images: imgs.slice(0, 1) });
    } catch (err) {
      errorMsg = err?.message || t('تعذر قراءة الصفحة للترجمة.', 'Could not read page for translation.');
      updateUI();
    }
  }

  async function speakText(side, text, langCode) {
    if (!text.trim()) return;
    if (speakingSide === side) {
      stopSpeech();
      updateUI();
      return;
    }
    unlockAudioNow();
    stopSpeech();
    speakingSide = side;
    updateUI();

    const bcp47 = guessSpeechLang(langCode, text);
    const isEn = bcp47.startsWith('en');
    let audioBase64 = null;
    let audioMimeType = null;
    try {
      const ttsRes = await fetch('/api/ai-tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: text.trim().slice(0, 1400),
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
    if (isDestroyed || speakingSide !== side) return;
    activeAudioHandle = playAiAudioOrSpeech({
      text: text.trim(),
      audioBase64,
      audioMimeType,
      lang: bcp47,
      onEnd: () => {
        activeAudioHandle = null;
        speakingSide = null;
        updateUI();
      },
      onBlocked: () => {
        activeAudioHandle = null;
        speakingSide = null;
        updateUI();
      },
    });
  }

  function buildModalOnce() {
    clearEl(backdrop);
    const lang = getLanguage();
    const dialog = el('div', { className: 'q-modal-dialog modal-lg' });

    dialog.appendChild(el('div', {
      style: {
        padding: '0.95rem 1.3rem',
        background: 'linear-gradient(135deg, #0284c7, #2563eb)',
        color: '#ffffff',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '0.75rem',
      },
    }, [
      el('div', { className: 'flex items-center gap-3' }, [
        el('div', {
          style: {
            width: '2.4rem',
            height: '2.4rem',
            borderRadius: '0.8rem',
            background: 'rgba(255,255,255,0.2)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          },
        }, icon('Languages', 20)),
        el('div', null, [
          el('h3', { className: 'text-base font-black', style: { margin: 0 } }, t('مترجم المذكرة الفوري ⚡', 'Instant Booklet Translator ⚡')),
          el('div', { className: 'text-xs', style: { opacity: '0.9' } }, docTitle ? `${docTitle} • Powered by OpenAI Gemini` : 'Powered by OpenAI Gemini'),
        ]),
      ]),
      el('button', {
        type: 'button',
        className: 'btn btn-icon',
        style: { background: 'rgba(255,255,255,0.18)', color: '#ffffff' },
        onClick: closeModal,
      }, icon('X', 18)),
    ]));

    const body = el('div', { className: 'q-modal-body flex flex-col gap-3' });

    // Language selector bar
    srcSelectEl = el('select', {
      className: 'q-select flex-1',
      onChange: (e) => {
        sourceLang = e.target.value;
        runTranslate({ instant: true });
      },
    }, SOURCE_LANGUAGES.map((l) => el('option', { value: l.code, selected: sourceLang === l.code }, lang === 'ar' ? l.nameAr : l.nameEn)));

    swapBtnEl = el('button', {
      type: 'button',
      className: 'btn btn-outline btn-icon translator-swap-btn',
      title: t('تبديل اللغتين', 'Swap languages'),
      onClick: () => {
        swapRotated = !swapRotated;
        swapBtnEl.classList.toggle('is-rotated', swapRotated);
        const prevSrc = sourceLang === 'auto' ? (detectedLang || (targetLang === 'ar' ? 'en' : 'ar')) : sourceLang;
        sourceLang = targetLang;
        targetLang = prevSrc;
        if (translatedText && !errorMsg) {
          inputText = translatedText;
          if (srcAreaEl) srcAreaEl.value = inputText;
        }
        updateUI();
        runTranslate({ instant: true });
      },
    }, icon('ArrowUpDown', 16));

    tgtSelectEl = el('select', {
      className: 'q-select flex-1',
      onChange: (e) => {
        targetLang = e.target.value;
        runTranslate({ instant: true });
      },
    }, TARGET_LANGUAGES.map((l) => el('option', { value: l.code, selected: targetLang === l.code }, lang === 'ar' ? l.nameAr : l.nameEn)));

    const langBar = el('div', { className: 'flex flex-wrap items-center gap-2' }, [
      srcSelectEl,
      swapBtnEl,
      tgtSelectEl,
    ]);
    if (typeof getImagesPayload === 'function') {
      pageTranslateBtnEl = el('button', {
        type: 'button',
        className: 'btn btn-soft-indigo btn-sm',
        onClick: handleTranslateCurrentPage,
      }, [icon('FileText', 14), el('span', null, t('ترجمة الصفحة الحالية 📄', 'Translate Current Page 📄'))]);
      langBar.appendChild(pageTranslateBtnEl);
    }
    body.appendChild(langBar);

    const panels = el('div', { className: 'grid-2' });

    // Source input panel (DOM stays mounted for zero cursor/focus jump!)
    srcAreaEl = el('textarea', {
      rows: '6',
      className: 'q-textarea',
      maxLength: '5000',
      placeholder: t('اكتب أو الصق النص هنا للترجمة الفورية...', 'Type or paste text here for instant translation...'),
      onInput: (e) => {
        inputText = e.target.value;
        if (charCountEl) charCountEl.textContent = `${inputText.length} / 5000`;
        if (clearBtnEl) clearBtnEl.classList.toggle('hidden', !inputText);
        if (speakSrcBtnEl) speakSrcBtnEl.disabled = !inputText.trim();
        if (translateBtnEl) translateBtnEl.disabled = !inputText.trim() || isStreaming;
        if (!inputText.trim()) {
          runTranslate();
          return;
        }
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => runTranslate(), 170);
      },
      onPaste: () => {
        setTimeout(() => runTranslate({ instant: true }), 10);
      },
      onKeyDown: (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          runTranslate({ instant: true });
        }
      },
    });

    speakSrcBtnEl = el('button', {
      type: 'button',
      className: 'btn btn-ghost btn-sm',
      title: t('نطق النص الأصلي', 'Listen'),
      onClick: () => speakText('source', inputText, sourceLang),
    }, icon('Volume2', 14));

    clearBtnEl = el('button', {
      type: 'button',
      className: 'btn btn-ghost btn-sm hidden',
      title: t('مسح النص', 'Clear'),
      onClick: () => {
        inputText = '';
        translatedText = '';
        pronunciation = '';
        errorMsg = null;
        statusNote = '';
        if (srcAreaEl) {
          srcAreaEl.value = '';
          srcAreaEl.focus();
        }
        controller?.abort();
        isStreaming = false;
        updateUI();
      },
    }, icon('X', 14));

    charCountEl = el('span', { className: 'text-xs text-muted' }, '0 / 5000');
    translateBtnEl = el('button', {
      type: 'button',
      className: 'btn btn-indigo btn-sm',
      onClick: () => runTranslate({ instant: true }),
    }, t('ترجمة فورية ⚡', 'Translate ⚡'));

    const srcPanel = el('div', { className: 'q-panel p-3 flex flex-col gap-2' }, [
      el('div', { className: 'flex items-center justify-between text-xs font-black text-muted' }, [
        el('span', null, t('النص الأصلي', 'Source Text')),
        el('div', { className: 'flex items-center gap-1' }, [speakSrcBtnEl, clearBtnEl]),
      ]),
      srcAreaEl,
      el('div', { className: 'flex items-center justify-between' }, [
        charCountEl,
        translateBtnEl,
      ]),
    ]);

    // Target output panel
    statusBadgeEl = el('span', { className: 'q-badge badge-emerald hidden', style: { fontSize: '0.68rem', padding: '0.12rem 0.5rem' } });

    speakTgtBtnEl = el('button', {
      type: 'button',
      className: 'btn btn-ghost btn-sm',
      title: t('نطق الترجمة', 'Listen'),
      onClick: () => speakText('target', translatedText, targetLang),
    }, icon('Volume2', 14));

    copyBtnEl = el('button', {
      type: 'button',
      className: 'btn btn-ghost btn-sm',
      title: t('نسخ الترجمة', 'Copy translation'),
      onClick: async () => {
        if (!translatedText) return;
        try {
          await navigator.clipboard.writeText(translatedText);
          copied = true;
          updateUI();
          if (copiedTimer) clearTimeout(copiedTimer);
          copiedTimer = setTimeout(() => {
            copied = false;
            updateUI();
          }, 1600);
        } catch {}
      },
    }, icon('Copy', 14));

    tgtTextEl = el('span', { className: 'translator-output-text is-placeholder' });
    tgtCursorEl = el('span', { className: 'translator-cursor hidden', 'aria-hidden': 'true' });

    tgtBoxEl = el('div', {
      className: 'translator-output-box p-3 rounded-xl border',
    }, [tgtTextEl, tgtCursorEl]);

    pronEl = el('div', { className: 'text-xs text-muted font-bold hidden' });

    const tgtPanel = el('div', {
      className: 'q-panel p-3 flex flex-col gap-2',
      style: { background: 'var(--bg-surface)' },
    }, [
      el('div', { className: 'flex items-center justify-between text-xs font-black text-muted' }, [
        el('div', { className: 'flex items-center gap-2' }, [
          el('span', null, t('الترجمة', 'Translation')),
          statusBadgeEl,
        ]),
        el('div', { className: 'flex items-center gap-1' }, [speakTgtBtnEl, copyBtnEl]),
      ]),
      tgtBoxEl,
      pronEl,
    ]);

    panels.appendChild(srcPanel);
    panels.appendChild(tgtPanel);
    body.appendChild(panels);

    dialog.appendChild(body);
    backdrop.appendChild(dialog);
    updateUI();
    setTimeout(() => srcAreaEl?.focus(), 40);
  }

  buildModalOnce();

  return {
    el: backdrop,
    destroy() {
      cleanupResources();
      clearEl(backdrop);
    },
  };
}
