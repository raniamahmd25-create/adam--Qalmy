import { el, clearEl, getLanguage, t, getSubjectInfo } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { ensurePdfPageRendered } from '../services/fileProcessor.js';
import { StorageService } from '../services/storage.js';
import { unlockAudioNow, createStreamingPcmPlayer, createStreamingSpeechFallbackQueue } from '../services/audioUnlock.js';

const compressedPageCache = new Map();

async function compressImageForVoice(rawUrl, maxDim = 480, quality = 0.5) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  if (rawUrl.startsWith('data:image/svg+xml')) return '';
  return new Promise((resolve) => {
    const img = new Image();
    if (!rawUrl.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      try {
        let w = img.naturalWidth || 480;
        let h = img.naturalHeight || 640;
        if (w > maxDim || h > maxDim) {
          if (w > h) {
            h = Math.max(1, Math.round((h * maxDim) / w));
            w = maxDim;
          } else {
            w = Math.max(1, Math.round((w * maxDim) / h));
            h = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const out = canvas.toDataURL('image/jpeg', quality);
          canvas.width = 0;
          canvas.height = 0;
          resolve(out);
          return;
        }
      } catch {
        // Fallback below
      }
      resolve(rawUrl.startsWith('data:image/') ? rawUrl : '');
    };
    img.onerror = () => resolve(rawUrl.startsWith('data:image/') ? rawUrl : '');
    img.src = rawUrl;
  });
}

export function createAiVoiceCompanionWidget({
  document: currentDoc,
  currentPage,
  currentPageNumber = 1,
  totalPages = 1,
  autoExplainOnOpen = true,
  onClose,
} = {}) {
  let state = { currentDoc, currentPage, currentPageNumber, totalPages };
  let voiceState = 'idle'; // idle | listening | thinking | speaking | error
  let speechLang = getLanguage() === 'en' ? 'en-US' : 'ar-EG';
  let isSpeakerMuted = false;
  let isMinimized = false;
  let typedQuestion = '';
  let lastUserQuestion = '';
  let lastAiReply = '';
  let errorMsg = null;
  let activeAudioHandle = null;
  let activePcmPlayer = null;
  let activeSpeechQueue = null;
  let activeAbortCtrl = null;
  let activeReader = null;
  let recognition = null;
  let mediaRecorder = null;
  let micStream = null;
  let micSilenceTimer = null;
  let micMaxTimer = null;
  let micMonitorRaf = null;
  let micAudioCtx = null;
  let micAudioSource = null;
  let micChunks = [];
  let chatHistory = [];
  let isContinuousPageExplain = true;
  let isDestroyed = false;
  let latestRequestId = 0;
  let replyBoxEl = null;
  let statusBadgeEl = null;

  const root = el('div', {
    className: 'voice-ai-widget q-panel no-print anim-zoom-in',
    style: {
      position: 'fixed',
      bottom: '5.5rem',
      insetInlineEnd: '1rem',
      zIndex: '65',
      width: 'min(92vw, 23rem)',
      boxShadow: 'var(--shadow-xl)',
      border: '2px solid rgba(16, 185, 129, 0.5)',
      overflow: 'hidden',
    },
  });

  function stopPlayback() {
    try { activePcmPlayer?.stop?.(); } catch {}
    activePcmPlayer = null;
    try { activeSpeechQueue?.stop?.(); } catch {}
    activeSpeechQueue = null;
    try { activeAudioHandle?.stop?.(); } catch {}
    activeAudioHandle = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
  }

  function stopRecognition({ submitAudio = false } = {}) {
    if (micSilenceTimer) {
      clearTimeout(micSilenceTimer);
      micSilenceTimer = null;
    }
    if (micMaxTimer) {
      clearTimeout(micMaxTimer);
      micMaxTimer = null;
    }
    if (micMonitorRaf) {
      cancelAnimationFrame(micMonitorRaf);
      micMonitorRaf = null;
    }
    if (micAudioSource) {
      try { micAudioSource.disconnect(); } catch {}
      micAudioSource = null;
    }
    if (micAudioCtx) {
      try { micAudioCtx.close(); } catch {}
      micAudioCtx = null;
    }
    if (mediaRecorder) {
      try {
        if (!submitAudio) {
          mediaRecorder.ondataavailable = null;
          mediaRecorder.onstop = null;
        }
        if (mediaRecorder.state !== 'inactive') {
          mediaRecorder.stop();
        }
      } catch {}
      if (!submitAudio) {
        mediaRecorder = null;
        micChunks = [];
      }
    }
    if (!submitAudio && micStream) {
      try { micStream.getTracks().forEach((tr) => tr.stop()); } catch {}
      micStream = null;
    }
    try { recognition?.abort?.(); } catch {}
    recognition = null;
  }

  function abortPendingRequest() {
    if (activeReader) {
      try { activeReader.cancel(); } catch {}
      activeReader = null;
    }
    if (activeAbortCtrl) {
      try { activeAbortCtrl.abort(); } catch {}
      activeAbortCtrl = null;
    }
  }

  function shutdownAll() {
    abortPendingRequest();
    stopPlayback();
    stopRecognition();
  }

  async function resolvePageImageDataUrl(pageObj, fallbackPageNumber, { highQuality = false } = {}) {
    const pNum = pageObj?.pageNumber || fallbackPageNumber || 1;
    const tier = highQuality ? 'hq' : 'fast';
    const cacheKey = `${state.currentDoc?.id || 'doc'}_${pNum}_${tier}`;
    const cached = compressedPageCache.get(cacheKey);
    if (cached) return cached;

    let raw = pageObj?.imageUrl || '';
    if (!raw && state.currentDoc?.pdfFileId) {
      raw = await ensurePdfPageRendered(state.currentDoc.pdfFileId, pNum, highQuality ? 1.0 : 0.6).catch(() => '');
    } else if (!raw && state.currentDoc?.id) {
      await StorageService.ensureDocumentPagesLoaded(state.currentDoc.id, pNum).catch(() => {});
      const freshDoc = StorageService.getDocumentById(state.currentDoc.id);
      const freshPage = freshDoc?.pages?.find((p) => (p.pageNumber || 0) === pNum);
      raw = freshPage?.imageUrl || '';
      if (freshDoc) state.currentDoc = freshDoc;
      if (freshPage && pNum === state.currentPageNumber) state.currentPage = freshPage;
    }
    if (!raw) return '';
    const compressed = await compressImageForVoice(raw, highQuality ? 640 : 420, highQuality ? 0.65 : 0.48);
    if (compressed) {
      if (compressedPageCache.size > 40) {
        const oldest = compressedPageCache.keys().next().value;
        if (oldest) compressedPageCache.delete(oldest);
      }
      compressedPageCache.set(cacheKey, compressed);
    }
    return compressed;
  }

  async function collectBookletPages(includeAllPages = true) {
    const doc = state.currentDoc;
    const allPages = Array.isArray(doc?.pages) ? doc.pages : [];
    if (allPages.length === 0) return [];

    const targetPageObj = state.currentPage || allPages.find((p) => (p.pageNumber || 0) === state.currentPageNumber) || allPages[0];
    const activeImg = await resolvePageImageDataUrl(targetPageObj, state.currentPageNumber, { highQuality: true });
    const out = activeImg ? [{ pageNumber: state.currentPageNumber || 1, imageDataUrl: activeImg }] : [];

    // Optionally attach cover/first page ONLY if already loaded in memory (never block on extra PDF renders)
    if (includeAllPages && allPages.length > 1 && state.currentPageNumber !== 1) {
      const firstObj = allPages[0];
      const firstNum = firstObj?.pageNumber || 1;
      const cachedFirst = compressedPageCache.get(`${doc?.id || 'doc'}_${firstNum}_fast`);
      if (cachedFirst) {
        out.push({ pageNumber: firstNum, imageDataUrl: cachedFirst });
      } else if (firstObj?.imageUrl) {
        const comp = await compressImageForVoice(firstObj.imageUrl, 420, 0.48);
        if (comp) {
          compressedPageCache.set(`${doc?.id || 'doc'}_${firstNum}_fast`, comp);
          out.push({ pageNumber: firstNum, imageDataUrl: comp });
        }
      }
    }
    return out;
  }

  function updateLiveTextUi(nextReply) {
    lastAiReply = nextReply;
    if (replyBoxEl && !isMinimized) {
      replyBoxEl.textContent = nextReply;
      replyBoxEl.classList.remove('hidden');
      replyBoxEl.scrollTop = replyBoxEl.scrollHeight;
    } else {
      render();
    }
  }

  function getStatusLabel(st) {
    const map = {
      idle: isContinuousPageExplain
        ? t(`صفحة ${state.currentPageNumber} • اقلب أي صفحة للشرح التلقائي 🔊`, `Page ${state.currentPageNumber} • Flip any page to explain 🔊`)
        : t(`متوقف بواسطتك • اضغط صفحة ${state.currentPageNumber} للمتابعة`, `Paused • Tap Page ${state.currentPageNumber} to resume`),
      listening: t('جاري الاستماع لصوتك الآن...', 'Listening...'),
      thinking: t(`جاري قراءة صفحة ${state.currentPageNumber} بالكامل...`, `Reading full page ${state.currentPageNumber}...`),
      speaking: t(`يشرح صفحة ${state.currentPageNumber} بالكامل 🔊`, `Explaining full page ${state.currentPageNumber} 🔊`),
      error: t('حدث تنبيه', 'Notice'),
    };
    return map[st] || map.idle;
  }

  function setVoiceStateUi(nextState) {
    voiceState = nextState;
    if (statusBadgeEl && !isMinimized) {
      statusBadgeEl.textContent = getStatusLabel(nextState);
    } else {
      render();
    }
  }

  async function runVoiceRequest({
    mode = 'chat',
    question = '',
    displayLabel = '',
    includeBookletPages = true,
  } = {}) {
    if (isDestroyed) return;
    const q = (question || '').trim();
    if (mode === 'chat' && !q) return;

    unlockAudioNow();
    abortPendingRequest();
    stopPlayback();

    const reqId = ++latestRequestId;
    const controller = new AbortController();
    activeAbortCtrl = controller;

    voiceState = 'thinking';
    lastUserQuestion = displayLabel || q;
    lastAiReply = '';
    errorMsg = null;
    render();

    const fallbackTexts = [];
    let streamDone = false;

    const speechQueue = createStreamingSpeechFallbackQueue({
      lang: speechLang,
      onStart: () => {
        if (isDestroyed || reqId !== latestRequestId) return;
        if (voiceState !== 'speaking') {
          voiceState = 'speaking';
          render();
        }
      },
      onEnd: () => {
        if (isDestroyed || reqId !== latestRequestId) return;
        if (activeSpeechQueue === speechQueue) activeSpeechQueue = null;
        voiceState = 'idle';
        render();
      },
      onBlocked: () => {
        if (isDestroyed || reqId !== latestRequestId) return;
        if (activeSpeechQueue === speechQueue) activeSpeechQueue = null;
        setVoiceStateUi('idle');
      },
    });
    activeSpeechQueue = speechQueue;

    const pcmPlayer = createStreamingPcmPlayer({
      onStart: () => {
        if (isDestroyed || reqId !== latestRequestId) return;
        if (voiceState !== 'speaking') {
          voiceState = 'speaking';
          render();
        }
      },
      onEnd: () => {
        if (isDestroyed || reqId !== latestRequestId) return;
        if (activePcmPlayer === pcmPlayer) activePcmPlayer = null;
        if (fallbackTexts.length > 0 && !isSpeakerMuted) {
          while (fallbackTexts.length > 0) {
            speechQueue.enqueue(fallbackTexts.shift());
          }
          if (streamDone) speechQueue.finish();
        } else if (speechQueue.hasEnqueued() && !isSpeakerMuted) {
          if (streamDone) speechQueue.finish();
        } else {
          voiceState = 'idle';
          render();
        }
      },
      onBlocked: () => {
        if (isDestroyed || reqId !== latestRequestId) return;
        setVoiceStateUi('idle');
      },
    });
    activePcmPlayer = pcmPlayer;

    try {
      const pageImages = await collectBookletPages(includeBookletPages);
      if (isDestroyed || reqId !== latestRequestId || controller.signal.aborted) {
        pcmPlayer.stop();
        speechQueue.stop();
        return;
      }

      const currentPageEntry = pageImages.find((p) => p.pageNumber === state.currentPageNumber) || pageImages[0];
      const subj = getSubjectInfo(state.currentDoc?.subject);

      const res = await fetch('/api/ai-voice-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          mode,
          question: q,
          docTitle: state.currentDoc?.title || '',
          docDescription: state.currentDoc?.description || '',
          docTags: Array.isArray(state.currentDoc?.tags) ? state.currentDoc.tags : [],
          subjectName: getLanguage() === 'en' ? subj.nameEn : subj.nameAr,
          grade: state.currentDoc?.grade || 'الصف الخامس الابتدائي',
          pageNumber: state.currentPageNumber,
          totalPages: state.totalPages,
          pageImage: currentPageEntry?.imageDataUrl || '',
          pageImages,
          chatHistory: chatHistory.slice(-4),
          language: getLanguage(),
          speechLang,
          voiceName: 'Zephyr',
        }),
      });

      if (isDestroyed || reqId !== latestRequestId || controller.signal.aborted) {
        pcmPlayer.stop();
        speechQueue.stop();
        return;
      }

      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData?.error || t('تعذر بدء الصوت السريع', 'Voice stream failed'));
      }

      const reader = res.body.getReader();
      activeReader = reader;
      const decoder = new TextDecoder();
      let sseBuffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (isDestroyed || reqId !== latestRequestId || controller.signal.aborted) {
          try { reader.cancel(); } catch {}
          pcmPlayer.stop();
          speechQueue.stop();
          return;
        }

        sseBuffer += decoder.decode(value, { stream: true });
        const events = sseBuffer.split('\n\n');
        sseBuffer = events.pop() || '';

        for (const rawEv of events) {
          const dataLine = rawEv
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trim())
            .join('');
          if (!dataLine) continue;

          let ev;
          try {
            ev = JSON.parse(dataLine);
          } catch {
            continue;
          }

          if (ev.type === 'text' && ev.delta) {
            updateLiveTextUi((lastAiReply + ev.delta).replace(/\s+/g, ' ').trimStart());
          } else if (ev.type === 'audio_pcm' && ev.data && !isSpeakerMuted) {
            await pcmPlayer.enqueuePcmBase64(ev.data);
          } else if (ev.type === 'tts_fallback' && ev.text && !isSpeakerMuted) {
            if (!pcmPlayer.hasPlayedAudio()) {
              speechQueue.enqueue(ev.text);
            } else {
              fallbackTexts.push(ev.text);
            }
          } else if (ev.type === 'done' && ev.reply) {
            updateLiveTextUi(ev.reply);
          } else if (ev.type === 'error') {
            throw new Error(ev.error || t('تعذر توليد الصوت', 'Voice error'));
          }
        }
      }

      if (isDestroyed || reqId !== latestRequestId || controller.signal.aborted) {
        pcmPlayer.stop();
        speechQueue.stop();
        return;
      }

      if (lastUserQuestion || lastAiReply) {
        chatHistory.push(
          { role: 'user', text: lastUserQuestion || t('اشرح المذكرة', 'Explain booklet') },
          { role: 'assistant', text: lastAiReply }
        );
      }

      streamDone = true;
      if (isSpeakerMuted) {
        pcmPlayer.stop();
        speechQueue.stop();
        voiceState = 'idle';
        render();
      } else if (pcmPlayer.hasPlayedAudio()) {
        pcmPlayer.finish();
      } else if (speechQueue.hasEnqueued()) {
        pcmPlayer.stop();
        if (activePcmPlayer === pcmPlayer) activePcmPlayer = null;
        speechQueue.finish();
      } else {
        pcmPlayer.finish();
      }
    } catch (err) {
      pcmPlayer.stop();
      speechQueue.stop();
      if (isDestroyed || err?.name === 'AbortError' || controller.signal.aborted) return;
      voiceState = 'error';
      errorMsg = err?.message || t('حدث خطأ في المساعد الصوتي', 'Voice error');
      render();
    } finally {
      if (activeAbortCtrl === controller) activeAbortCtrl = null;
      activeReader = null;
    }
  }

  function explainBooklet() {
    isContinuousPageExplain = true;
    runVoiceRequest({
      mode: 'explain_booklet',
      question: t(
        `اشرح لي هذه المذكرة (${state.currentDoc?.title || ''}) كاملة بصوتك بأسلوب سهل ومبسط بدون أن أرسل لك أي صفحات.`,
        `Explain this whole study booklet (${state.currentDoc?.title || ''}) aloud clearly and simply.`
      ),
      displayLabel: t('📖 اشرح المذكرة كاملة بصوتك', '📖 Explain full booklet aloud'),
      includeBookletPages: true,
    });
  }

  function explainCurrentPage() {
    isContinuousPageExplain = true;
    runVoiceRequest({
      mode: 'explain_page',
      question: t(
        `اشرح لي الصفحة رقم ${state.currentPageNumber} كلها بالكامل من أولها لآخرها بالتفصيل الميسر بدون ترك أي جزء منها.`,
        `Explain the ENTIRE page ${state.currentPageNumber} from top to bottom completely without skipping any part.`
      ),
      displayLabel: t(`📄 شرح صفحة ${state.currentPageNumber} بالكامل`, `📄 Full explanation of page ${state.currentPageNumber}`),
      includeBookletPages: false,
    });
  }

  function askVoiceTeacher(question) {
    const q = (question || '').trim();
    if (!q) return;
    isContinuousPageExplain = true;
    runVoiceRequest({
      mode: 'chat',
      question: q,
      displayLabel: q,
      includeBookletPages: true,
    });
  }

  function blobToBase64DataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read audio'));
      reader.onload = () => resolve(String(reader.result || ''));
      reader.readAsDataURL(blob);
    });
  }

  function startLegacySpeechRecognition() {
    const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Rec) {
      errorMsg = t('المتصفح لا يدعم الميكروفون هنا، اكتب سؤالك بالأسفل أو اضغط «اشرح المذكرة»!', 'Mic recording is unavailable here. Type below or tap Explain Booklet!');
      voiceState = 'idle';
      render();
      return;
    }
    stopRecognition();
    recognition = new Rec();
    recognition.lang = speechLang;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    let finalTranscript = '';
    voiceState = 'listening';
    errorMsg = null;
    render();

    recognition.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) {
          finalTranscript += e.results[i][0].transcript;
        }
      }
    };
    recognition.onerror = (ev) => {
      if (isDestroyed) return;
      voiceState = 'idle';
      if (ev.error === 'not-allowed') {
        errorMsg = t('يرجى السماح بالوصول للميكروفون أو كتابة سؤالك.', 'Please allow mic access or type below.');
      }
      render();
    };
    recognition.onend = () => {
      if (isDestroyed) return;
      if (finalTranscript.trim()) {
        askVoiceTeacher(finalTranscript.trim());
      } else if (voiceState === 'listening') {
        voiceState = 'idle';
        render();
      }
    };
    try {
      recognition.start();
    } catch {
      voiceState = 'idle';
      render();
    }
  }

  async function startListening() {
    if (isDestroyed) return;
    unlockAudioNow();
    abortPendingRequest();
    stopPlayback();
    stopRecognition();

    const canRecord = Boolean(
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices?.getUserMedia &&
      typeof window !== 'undefined' &&
      typeof window.MediaRecorder !== 'undefined'
    );
    if (!canRecord) {
      startLegacySpeechRecognition();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (isDestroyed) {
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
      voiceState = 'listening';
      errorMsg = null;
      render();

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) micChunks.push(ev.data);
      };

      rec.onstop = async () => {
        const capturedChunks = micChunks.slice();
        const usedMime = rec.mimeType || supportedMime || 'audio/webm';
        mediaRecorder = null;
        micChunks = [];
        if (micStream) {
          try { micStream.getTracks().forEach((tr) => tr.stop()); } catch {}
          micStream = null;
        }
        if (micSilenceTimer) { clearTimeout(micSilenceTimer); micSilenceTimer = null; }
        if (micMaxTimer) { clearTimeout(micMaxTimer); micMaxTimer = null; }
        if (micMonitorRaf) { cancelAnimationFrame(micMonitorRaf); micMonitorRaf = null; }

        if (isDestroyed || capturedChunks.length === 0) {
          if (!isDestroyed && voiceState === 'listening') {
            voiceState = 'idle';
            render();
          }
          return;
        }

        const audioBlob = new Blob(capturedChunks, { type: usedMime });
        if (audioBlob.size < 400) {
          voiceState = 'idle';
          render();
          return;
        }

        voiceState = 'thinking';
        lastUserQuestion = t('🎙️ جاري فهم سؤالك الصوتي عبر OpenAI Gemini...', '🎙️ Transcribing your voice with OpenAI Gemini...');
        render();

        try {
          const dataUrl = await blobToBase64DataUrl(audioBlob);
          const transRes = await fetch('/api/ai-transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64: dataUrl,
              mimeType: usedMime,
              language: getLanguage(),
            }),
          });
          const transData = await transRes.json().catch(() => ({}));
          if (isDestroyed) return;
          if (!transRes.ok) {
            throw new Error(transData?.error || t('تعذر فهم التسجيل الصوتي', 'Voice transcription failed'));
          }
          const spokenText = String(transData?.text || '').trim();
          if (!spokenText) {
            voiceState = 'idle';
            lastUserQuestion = '';
            errorMsg = t('لم أسمع صوتاً واضحاً، حاول التحدث قرب الميكروفون أو اكتب سؤالك.', 'No clear speech heard. Please try again or type your question.');
            render();
            return;
          }
          askVoiceTeacher(spokenText);
        } catch (err) {
          if (isDestroyed) return;
          voiceState = 'error';
          errorMsg = err?.message || t('تعذر معالجة الصوت عبر OpenAI Gemini.', 'Could not transcribe voice.');
          render();
        }
      };

      rec.start(250);

      // Voice activity silence detection using shared AudioContext when available
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          const actx = new AudioCtx();
          const source = actx.createMediaStreamSource(stream);
          micAudioCtx = actx;
          micAudioSource = source;
          const analyser = actx.createAnalyser();
          analyser.fftSize = 512;
          source.connect(analyser);
          const dataArr = new Uint8Array(analyser.frequencyBinCount);
          let spokeOnce = false;
          let quietSince = Date.now();
          const startedAt = Date.now();

          const closeMicAnalyser = () => {
            if (micAudioSource === source) micAudioSource = null;
            if (micAudioCtx === actx) micAudioCtx = null;
            try { source.disconnect(); } catch {}
            try { actx.close(); } catch {}
          };

          const checkLevel = () => {
            if (isDestroyed || !mediaRecorder || mediaRecorder.state !== 'recording') {
              closeMicAnalyser();
              return;
            }
            analyser.getByteTimeDomainData(dataArr);
            let maxDev = 0;
            for (let i = 0; i < dataArr.length; i++) {
              const dev = Math.abs(dataArr[i] - 128);
              if (dev > maxDev) maxDev = dev;
            }
            if (maxDev > 8) {
              spokeOnce = true;
              quietSince = Date.now();
            } else if (spokeOnce && Date.now() - quietSince > 1700 && Date.now() - startedAt > 1200) {
              closeMicAnalyser();
              stopRecognition({ submitAudio: true });
              return;
            }
            micMonitorRaf = requestAnimationFrame(checkLevel);
          };
          micMonitorRaf = requestAnimationFrame(checkLevel);
        }
      } catch {
        // User can tap Stop & Send anytime
      }

      micMaxTimer = setTimeout(() => {
        if (!isDestroyed && mediaRecorder && mediaRecorder.state === 'recording') {
          stopRecognition({ submitAudio: true });
        }
      }, 20000);
    } catch (err) {
      if (isDestroyed) return;
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        voiceState = 'idle';
        errorMsg = t('يرجى السماح بالوصول للميكروفون أو كتابة سؤالك.', 'Please allow mic access or type below.');
        render();
        return;
      }
      startLegacySpeechRecognition();
    }
  }

  function render() {
    if (isDestroyed) return;
    clearEl(root);
    replyBoxEl = null;
    statusBadgeEl = null;

    root.appendChild(el('div', {
      className: 'p-3 flex items-center justify-between gap-2',
      style: { background: 'linear-gradient(135deg, #059669, #0d9488)', color: '#ffffff' },
    }, [
      el('div', { className: 'flex items-center gap-2' }, [
        icon('Mic', 16),
        el('div', { className: 'flex flex-col' }, [
          el('span', { className: 'text-xs font-black', style: { lineHeight: '1.15' } }, t('تحدث مع AI • شرح سريع 🎙️', 'Voice AI • Fast Tutor 🎙️')),
          el('span', { style: { fontSize: '0.64rem', opacity: '0.9', fontWeight: 700, lineHeight: '1.15' } }, 'Powered by OpenAI Gemini'),
        ]),
      ]),
      el('div', { className: 'flex items-center gap-1' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-icon btn-sm',
          style: { background: 'rgba(255,255,255,0.18)', color: '#fff', width: '1.7rem', height: '1.7rem' },
          title: isSpeakerMuted ? t('تشغيل الصوت', 'Unmute') : t('كتم الصوت', 'Mute'),
          onClick: () => { isSpeakerMuted = !isSpeakerMuted; if (isSpeakerMuted) stopPlayback(); render(); },
        }, icon(isSpeakerMuted ? 'VolumeX' : 'Volume2', 14)),
        el('button', {
          type: 'button',
          className: 'btn btn-icon btn-sm',
          style: { background: 'rgba(255,255,255,0.18)', color: '#fff', width: '1.7rem', height: '1.7rem' },
          onClick: () => { isMinimized = !isMinimized; render(); },
        }, icon(isMinimized ? 'Maximize2' : 'Minimize2', 14)),
        el('button', {
          type: 'button',
          className: 'btn btn-icon btn-sm',
          style: { background: 'rgba(0,0,0,0.2)', color: '#fff', width: '1.7rem', height: '1.7rem' },
          title: t('إغلاق الذكاء الاصطناعي', 'Close Voice AI'),
          onClick: () => { shutdownAll(); onClose?.(); },
        }, icon('X', 14)),
      ]),
    ]));

    if (isMinimized) return;

    const body = el('div', { className: 'p-3 flex flex-col gap-2-5' });

    statusBadgeEl = el('span', { className: 'q-badge badge-emerald' }, getStatusLabel(voiceState));
    body.appendChild(el('div', { className: 'flex items-center justify-between gap-2' }, [
      statusBadgeEl,
      el('button', {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        style: { fontSize: '0.68rem' },
        onClick: () => { speechLang = speechLang === 'ar-EG' ? 'en-US' : 'ar-EG'; render(); },
      }, speechLang === 'ar-EG' ? 'عربي' : 'English'),
    ]));

    body.appendChild(el('div', { className: 'flex items-center gap-2' }, [
      el('button', {
        type: 'button',
        className: 'btn btn-soft-amber btn-sm flex-1',
        onClick: explainBooklet,
      }, [icon('BookOpen', 14), el('span', null, t('اشرح المذكرة بصوتك 🔊', 'Explain Booklet 🔊'))]),
      el('button', {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        onClick: explainCurrentPage,
      }, [icon('Volume2', 14), el('span', null, t(`صفحة ${state.currentPageNumber}`, `Page ${state.currentPageNumber}`))]),
    ]));

    if (lastUserQuestion) {
      body.appendChild(el('div', { className: 'p-2 rounded-xl border text-xs', style: { background: 'var(--bg-surface)' } }, lastUserQuestion));
    }

    replyBoxEl = el('div', {
      className: `p-2 rounded-xl border text-xs font-bold ${lastAiReply ? '' : 'hidden'}`,
      style: {
        background: 'rgba(16,185,129,0.1)',
        borderColor: 'rgba(16,185,129,0.3)',
        maxHeight: '8rem',
        overflowY: 'auto',
        lineHeight: '1.6',
      },
    }, lastAiReply || '');
    body.appendChild(replyBoxEl);

    if (errorMsg) {
      body.appendChild(el('div', { className: 'text-xs font-bold', style: { color: '#e11d48' } }, errorMsg));
    }

    const micRow = el('div', { className: 'flex items-center gap-2' }, [
      el('button', {
        type: 'button',
        className: `btn flex-1 ${voiceState === 'listening' || voiceState === 'speaking' || voiceState === 'thinking' ? 'btn-rose' : 'btn-emerald'}`,
        onClick: () => {
          if (voiceState === 'listening') {
            if (mediaRecorder && mediaRecorder.state === 'recording') {
              stopRecognition({ submitAudio: true });
            } else {
              stopRecognition();
              voiceState = 'idle';
              render();
            }
          }
          else if (voiceState === 'speaking' || voiceState === 'thinking') {
            isContinuousPageExplain = false;
            abortPendingRequest();
            stopPlayback();
            voiceState = 'idle';
            render();
          }
          else startListening();
        },
      }, [
        icon(voiceState === 'listening' ? 'MicOff' : voiceState === 'speaking' || voiceState === 'thinking' ? 'Square' : 'Mic', 17),
        el('span', null, voiceState === 'listening'
          ? t('إرسال السؤال الصوتي ⏹', 'Send Voice ⏹')
          : voiceState === 'speaking' || voiceState === 'thinking'
            ? t('إيقاف الذكاء الاصطناعي', 'Stop AI')
            : t('تحدث واسأل AI 🎤', 'Speak to AI 🎤')),
      ]),
      el('button', {
        type: 'button',
        className: `btn btn-sm ${isContinuousPageExplain ? 'btn-soft-rose' : 'btn-soft-emerald'}`,
        title: isContinuousPageExplain ? t('إيقاف الشرح التلقائي عند تقليب الصفحات', 'Pause auto-explain on page flip') : t('تشغيل الشرح التلقائي عند تقليب الصفحات', 'Resume auto-explain on page flip'),
        onClick: () => {
          if (isContinuousPageExplain) {
            isContinuousPageExplain = false;
            abortPendingRequest();
            stopPlayback();
            voiceState = 'idle';
            render();
          } else {
            isContinuousPageExplain = true;
            explainCurrentPage();
          }
        },
      }, isContinuousPageExplain ? t('إيقاف التلقائي ⏹', 'Stop Auto ⏹') : t('تشغيل تلقائي ▶', 'Auto Flip ▶')),
    ]);
    body.appendChild(micRow);

    body.appendChild(el('form', {
      className: 'flex items-center gap-2',
      onSubmit: (e) => {
        e.preventDefault();
        const q = typedQuestion.trim();
        typedQuestion = '';
        askVoiceTeacher(q);
      },
    }, [
      el('input', {
        type: 'text',
        className: 'q-input flex-1',
        style: { padding: '0.45rem 0.7rem', fontSize: '0.78rem' },
        value: typedQuestion,
        placeholder: t('أو اكتب أي سؤال عن المذكرة...', 'Or ask anything about this note...'),
        onInput: (e) => { typedQuestion = e.target.value; },
      }),
      el('button', { type: 'submit', className: 'btn btn-primary btn-icon btn-sm' }, icon('Send', 14)),
    ]));

    root.appendChild(body);
  }

  render();

  if (autoExplainOnOpen) {
    queueMicrotask(() => {
      if (!isDestroyed && isContinuousPageExplain) explainCurrentPage();
    });
  }

  return {
    el: root,
    update(next = {}) {
      if (isDestroyed) return;
      const prevDocId = state.currentDoc?.id;
      const prevPageNum = state.currentPageNumber;
      const prevTotalPages = state.totalPages;
      const docChanged = next.document && next.document.id !== prevDocId;
      state = {
        ...state,
        currentDoc: next.document || state.currentDoc,
        currentPage: next.currentPage || state.currentPage,
        currentPageNumber: next.currentPageNumber || state.currentPageNumber,
        totalPages: next.totalPages || state.totalPages,
      };
      const pageChanged = Boolean(next.currentPageNumber && next.currentPageNumber !== prevPageNum);
      if (docChanged) {
        shutdownAll();
        chatHistory = [];
        lastUserQuestion = '';
        lastAiReply = '';
        voiceState = 'idle';
        isContinuousPageExplain = true;
        render();
      } else if (pageChanged && isContinuousPageExplain) {
        queueMicrotask(() => {
          if (!isDestroyed && isContinuousPageExplain) explainCurrentPage();
        });
      } else if (pageChanged || (next.totalPages && next.totalPages !== prevTotalPages)) {
        render();
      }
    },
    destroy() {
      isDestroyed = true;
      isContinuousPageExplain = false;
      latestRequestId++;
      shutdownAll();
      clearEl(root);
    },
  };
}
