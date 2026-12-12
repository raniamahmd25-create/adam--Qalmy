import confetti from 'canvas-confetti';
import { el, clearEl, setSafeImageSrc, getLanguage, isRTL, t, getSubjectInfo } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { StorageService } from '../services/storage.js';
import { CommentService } from '../services/commentService.js';
import { isRealImageUrl } from '../services/firebase.js';
import { createBlankPage, ensurePdfPageRendered, warmPdfPages } from '../services/fileProcessor.js';
import { unlockAudioNow, createStreamingPcmPlayer, createStreamingSpeechFallbackQueue } from '../services/audioUnlock.js';
import { createInteractiveCanvas } from './interactiveCanvas.js';
import { createAiTutorSidebar } from './aiTutorSidebar.js';
import { createAiVoiceCompanionWidget } from './aiVoiceCompanionWidget.js';
import {
  createDocumentSettingsModal,
  createMovablePenToolbar,
  createQuickNotesSidebar,
  createDocumentPrintModal,
} from './documentSettingsModal.js';
import { createDocumentTranslatorModal } from './documentTranslatorModal.js';
import { createInteractiveCommentsSection } from './interactiveCommentsSection.js';
import { createPomodoroBar } from './pomodoroWidget.js';
import { StudyProgressService } from '../services/gamificationService.js';

const voicePageImageCache = new Map();

export function createDocumentViewer({
  initialDocument,
  openDocuments = [],
  activeDocId,
  darkMode = false,
  onSelectDocument,
  onCloseDocument,
  onBackToLibrary,
  onToggleDarkMode,
  onOpenReminderForDoc,
} = {}) {
  let state = {
    currentDoc: initialDocument,
    openDocuments: Array.isArray(openDocuments) ? openDocuments : [],
    activeDocId: activeDocId || initialDocument?.id,
    darkMode,
  };

  let currentPageIndex = 0;
  let currentTool = typeof window !== 'undefined' && window.innerWidth < 768 ? 'hand' : 'pen';
  let currentColor = '#dc2626';
  let strokeWidth = 3;
  let zoom = 1.0;
  let isGatheredView = true;
  let showThumbnails = false;
  let showAiTutor = false;
  let isVoiceAiOpen = false;
  let showQuickNotes = false;
  let isTranslatorOpen = false;
  let isSettingsOpen = false;
  let isPrintOpen = false;
  let isCommentsOpen = false;
  let showPomodoro = false;
  let isSepiaMode = false;
  try { isSepiaMode = localStorage.getItem('qalami_sepia_mode') === 'true'; } catch {}
  let isExporting = false;
  let canUndo = false;
  let canRedo = false;
  let jumpInput = '';
  let isExplainingAudio = false;
  let isAudioGuideActive = false;
  let explainAudioPhase = 'idle'; // 'idle' | 'loading' | 'speaking'
  let audioGuideNotice = '';
  let audioHandle = null;
  let explainAbortCtrl = null;
  let explainReader = null;
  let explainPcmPlayer = null;
  let explainSpeechQueue = null;
  let explainRequestSeq = 0;
  let explainAudioBtnEl = null;
  let isViewerDestroyed = false;

  let canvasInst = null;
  let penToolbarInst = null;
  let aiTutorInst = null;
  let voiceAiInst = null;
  let quickNotesInst = null;
  let settingsModalInst = null;
  let translatorModalInst = null;
  let printModalInst = null;
  let pomodoroBarInst = null;
  let commentsModalEl = null;
  let commentsInst = null;
  let likeBtnEl = null;
  let commentsCountBadgeEl = null;
  let titleTextEl = null;
  let gatheredObserver = null;
  const gatheredImageSlots = new Map();
  const gatheredAnnOverlays = new Map();
  let lastSurfaceScrollTop = 0;
  let pendingScrollToActive = false;
  let activeSurfaceEl = null;

  const root = el('div', { className: 'viewer-shell print-viewer-root' });

  function syncFromStorage() {
    const docId = state.currentDoc?.id;
    if (!docId) return;
    const freshDoc = StorageService.getDocumentById(docId);
    if (!freshDoc) return;

    const currentPages = Array.isArray(state.currentDoc.pages) ? state.currentDoc.pages : [];
    const freshPages = Array.isArray(freshDoc.pages) ? freshDoc.pages : [];
    let pagesHydrated = false;
    if (freshPages.length > 0 && currentPages.length === freshPages.length) {
      for (let i = 0; i < freshPages.length; i++) {
        if (!isRealImageUrl(currentPages[i]?.imageUrl) && isRealImageUrl(freshPages[i]?.imageUrl)) {
          pagesHydrated = true;
        }
      }
    }

    const titleChanged = Boolean(freshDoc.title && freshDoc.title !== state.currentDoc.title);
    const nextBookmarks = Array.isArray(freshDoc.bookmarks)
      ? freshDoc.bookmarks
      : Array.isArray(freshDoc.bookmarkedPages)
        ? freshDoc.bookmarkedPages
        : undefined;

    const mergedHydratedPages = pagesHydrated
      ? freshPages.map((fp, i) => ({
          ...fp,
          annotations: Array.isArray(currentPages[i]?.annotations)
            ? currentPages[i].annotations
            : Array.isArray(fp.annotations)
              ? fp.annotations
              : [],
        }))
      : null;

    state.currentDoc = {
      ...state.currentDoc,
      ...(freshDoc.title ? { title: freshDoc.title } : {}),
      ...(nextBookmarks ? { bookmarks: nextBookmarks, bookmarkedPages: nextBookmarks } : {}),
      ...(mergedHydratedPages ? { pages: mergedHydratedPages } : {}),
      likesCount: freshDoc.likesCount || 0,
      likedByUser: Boolean(freshDoc.likedByUser),
      comments: freshDoc.comments || state.currentDoc.comments || [],
    };

    if (titleChanged && titleTextEl) {
      titleTextEl.textContent = freshDoc.title;
    }

    if (pagesHydrated) {
      const updatedActivePage = getSafePages()[currentPageIndex];
      if (updatedActivePage && isRealImageUrl(updatedActivePage.imageUrl)) {
        canvasInst?.update({
          page: updatedActivePage,
          applyRemoteAnnotations: false,
        });
      }
      if (isGatheredView && gatheredImageSlots.size > 0) {
        for (const p of mergedHydratedPages || freshPages) {
          const pNum = p.pageNumber;
          const slot = gatheredImageSlots.get(pNum);
          if (slot && isRealImageUrl(p.imageUrl) && !slot.dataset.hydrated) {
            slot.dataset.hydrated = '1';
            clearEl(slot);
            const img = el('img', {
              alt: `Page ${pNum}`,
              style: { width: '100%', height: 'auto', display: 'block', userSelect: 'none', pointerEvents: 'none' },
            });
            setSafeImageSrc(img, p.imageUrl);
            slot.appendChild(img);
          }
        }
      }
      if (isVoiceAiOpen && voiceAiInst && updatedActivePage) {
        voiceAiInst.update({
          document: state.currentDoc,
          currentPage: updatedActivePage,
          currentPageNumber: updatedActivePage.pageNumber,
          totalPages: getSafePages().length,
        });
      }
      if (showAiTutor && aiTutorInst && updatedActivePage) {
        aiTutorInst.update({
          document: state.currentDoc,
          currentPage: updatedActivePage,
        });
      }
    }

    if (likeBtnEl) {
      likeBtnEl.className = `btn btn-sm ${state.currentDoc.likedByUser ? 'btn-soft-rose' : 'btn-outline'}`;
      clearEl(likeBtnEl);
      likeBtnEl.appendChild(icon('Heart', 14, { fill: state.currentDoc.likedByUser ? 'currentColor' : 'none' }));
      likeBtnEl.appendChild(el('span', null, String(state.currentDoc.likesCount || 0)));
    }
    if (commentsCountBadgeEl) {
      const totalComments = (state.currentDoc.comments?.length || 0) + CommentService.getCommentsCount(docId);
      commentsCountBadgeEl.textContent = String(totalComments);
    }
  }

  function syncEngagementBadges() {
    syncFromStorage();
  }

  const unsubStorage = StorageService.subscribe(() => {
    syncFromStorage();
  });

  const handleCommentsUpdated = (ev) => {
    if (!ev?.detail?.targetId || ev.detail.targetId === state.currentDoc?.id) {
      syncEngagementBadges();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('qalami_comments_updated', handleCommentsUpdated);
  }

  function stopAndCloseAllAi() {
    explainRequestSeq += 1;
    isExplainingAudio = false;
    isAudioGuideActive = false;
    audioGuideNotice = '';
    isVoiceAiOpen = false;
    showAiTutor = false;
    if (explainReader) {
      try { explainReader.cancel(); } catch {}
      explainReader = null;
    }
    if (explainAbortCtrl) {
      try { explainAbortCtrl.abort(); } catch {}
      explainAbortCtrl = null;
    }
    if (explainPcmPlayer) {
      try { explainPcmPlayer.stop(); } catch {}
      explainPcmPlayer = null;
    }
    if (explainSpeechQueue) {
      try { explainSpeechQueue.stop(); } catch {}
      explainSpeechQueue = null;
    }
    explainAudioPhase = 'idle';
    if (audioHandle) {
      try { audioHandle.stop?.(); } catch {}
      audioHandle = null;
    }
    if (voiceAiInst) {
      try { voiceAiInst.destroy(); } catch {}
      voiceAiInst = null;
    }
    if (aiTutorInst) {
      try { aiTutorInst.destroy(); } catch {}
      aiTutorInst = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
  }

  const handlePageHide = () => stopAndCloseAllAi();
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', handlePageHide);
  }

  // Track study minutes
  const studyTimer = setInterval(() => {
    if (state.currentDoc?.subject && !document.hidden) {
      StudyProgressService.logStudyTime(state.currentDoc.subject, 1);
    }
  }, 60000);

  function getSafePages() {
    const pages = state.currentDoc?.pages;
    if (Array.isArray(pages) && pages.length > 0) return pages;
    return [createBlankPage(1)];
  }

  function getVoiceCacheKey(docId, pageNum, rawUrl) {
    const sig = typeof rawUrl === 'string' ? `${rawUrl.length}_${rawUrl.slice(-24)}` : '';
    return `${docId || 'doc'}_${pageNum || 1}_${sig}`;
  }

  function prewarmActiveVoicePage() {
    const doc = state.currentDoc;
    const pages = getSafePages();
    const page = pages[currentPageIndex];
    if (!doc || !page || typeof window === 'undefined') return;
    const pageNum = page.pageNumber || currentPageIndex + 1;
    setTimeout(async () => {
      if (isViewerDestroyed) return;
      let raw = isRealImageUrl(page.imageUrl) ? page.imageUrl : '';
      if (!raw && doc.pdfFileId) {
        raw = await ensurePdfPageRendered(doc.pdfFileId, pageNum, 1.0).catch(() => '');
      }
      if (!raw || isViewerDestroyed) return;
      const key = getVoiceCacheKey(doc.id, pageNum, raw);
      if (voicePageImageCache.has(key)) return;
      const comp = await compressPageForFastVoice(raw, 640, 0.65);
      if (comp && !isViewerDestroyed) {
        if (voicePageImageCache.size > 30) {
          const oldest = voicePageImageCache.keys().next().value;
          if (oldest) voicePageImageCache.delete(oldest);
        }
        voicePageImageCache.set(key, comp);
      }
    }, 60);
  }

  function warmAroundPage() {
    const pages = getSafePages();
    const pageNum = pages[currentPageIndex]?.pageNumber || currentPageIndex + 1;
    if (state.currentDoc?.pdfFileId) {
      const totalPages = pages.length;
      const nearby = [];
      for (let offset = -2; offset <= 3; offset++) {
        const candidate = pageNum + offset;
        if (candidate >= 1 && candidate <= totalPages) nearby.push(candidate);
      }
      Promise.resolve(warmPdfPages(state.currentDoc.pdfFileId, nearby, 1.2))
        .then(() => prewarmActiveVoicePage())
        .catch(() => {});
    } else if (state.currentDoc?.id) {
      StorageService.ensureDocumentPagesLoaded(state.currentDoc.id, pageNum)
        .then(() => prewarmActiveVoicePage())
        .catch(() => {});
    } else {
      prewarmActiveVoicePage();
    }
  }

  function goToPageIndex(nextIdx, { scrollIntoView = true } = {}) {
    const pages = getSafePages();
    const clamped = Math.max(0, Math.min(pages.length - 1, Number(nextIdx) || 0));
    if (clamped === currentPageIndex) return;
    currentPageIndex = clamped;
    pendingScrollToActive = scrollIntoView;
    warmAroundPage();
    render();
    if (isAudioGuideActive) {
      startAudioGuideForCurrentPage();
    }
  }

  function saveAnnotations(nextAnnotations) {
    if (!state.currentDoc) return;
    const pages = getSafePages();
    const targetPage = pages[currentPageIndex];
    if (!targetPage) return;
    const updatedPages = pages.map((p, idx) =>
      idx === currentPageIndex ? { ...p, annotations: nextAnnotations, lastEdited: Date.now() } : p
    );
    state.currentDoc = { ...state.currentDoc, pages: updatedPages };
    StorageService.saveDocument(state.currentDoc, {
      syncPages: false,
      skipCloudSave: true,
      preserveUpdatedAt: true,
    });
  }

  async function handleExportPdf() {
    if (!state.currentDoc || isExporting) return;
    isExporting = true;
    render();
    try {
      await StorageService.exportAnnotatedPdf(state.currentDoc);
      confetti({ particleCount: 40, spread: 60, origin: { y: 0.7 } });
    } finally {
      isExporting = false;
      render();
    }
  }

  async function handleExportCurrentPage() {
    if (!state.currentDoc || isExporting) return;
    const page = getSafePages()[currentPageIndex];
    if (!page) return;
    isExporting = true;
    render();
    try {
      await StorageService.exportSinglePagePdf(state.currentDoc, page);
    } finally {
      isExporting = false;
      render();
    }
  }

  async function compressPageForFastVoice(rawUrl, maxDim = 640, quality = 0.65) {
    if (!rawUrl || typeof window === 'undefined') return '';
    return new Promise((resolve) => {
      const img = new Image();
      if (!rawUrl.startsWith('data:')) {
        img.crossOrigin = 'anonymous';
      }
      const timer = setTimeout(() => resolve(rawUrl.startsWith('data:image/') ? rawUrl : ''), 2000);
      img.onload = () => {
        clearTimeout(timer);
        try {
          const w = img.naturalWidth || maxDim;
          const h = img.naturalHeight || maxDim;
          const ratio = Math.min(1, maxDim / Math.max(w, h));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(w * ratio));
          canvas.height = Math.max(1, Math.round(h * ratio));
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve(rawUrl.startsWith('data:image/') ? rawUrl : '');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const out = canvas.toDataURL('image/jpeg', quality);
          canvas.width = 0;
          canvas.height = 0;
          resolve(out);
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

  function syncExplainAudioBtn() {
    if (!explainAudioBtnEl) return;
    const active = isAudioGuideActive || isExplainingAudio;
    explainAudioBtnEl.className = `btn btn-sm ${active ? 'btn-rose' : 'btn-soft-amber'}`;
    clearEl(explainAudioBtnEl);
    explainAudioBtnEl.appendChild(icon(active && explainAudioPhase === 'loading' ? 'Loader2' : 'Volume2', 15, active && explainAudioPhase === 'loading' ? { className: 'anim-spin' } : {}));
    const label = active
      ? (explainAudioPhase === 'loading' ? t('جاري البدء ⏹', 'Starting ⏹') : t('إيقاف الشرح ⏹', 'Stop Audio ⏹'))
      : t('اشرح صوتياً', 'Audio Guide');
    explainAudioBtnEl.title = t('الشرح الصوتي الفوري • Powered by OpenAI Gemini', 'Audio Guide • Powered by OpenAI Gemini');
    explainAudioBtnEl.appendChild(el('span', { className: 'hide-xs' }, label));
  }

  function stopAudioGuideStream() {
    if (explainReader) {
      try { explainReader.cancel(); } catch {}
      explainReader = null;
    }
    if (explainAbortCtrl) {
      try { explainAbortCtrl.abort(); } catch {}
      explainAbortCtrl = null;
    }
    if (explainPcmPlayer) {
      try { explainPcmPlayer.stop(); } catch {}
      explainPcmPlayer = null;
    }
    if (explainSpeechQueue) {
      try { explainSpeechQueue.stop(); } catch {}
      explainSpeechQueue = null;
    }
    audioHandle?.stop?.();
    audioHandle = null;
    isExplainingAudio = false;
    explainAudioPhase = 'idle';
  }

  function handleExplainAudio() {
    if (isAudioGuideActive || isExplainingAudio) {
      isAudioGuideActive = false;
      explainRequestSeq += 1;
      stopAudioGuideStream();
      syncExplainAudioBtn();
      return;
    }
    unlockAudioNow();
    isAudioGuideActive = true;
    startAudioGuideForCurrentPage();
  }

  async function startAudioGuideForCurrentPage() {
    if (isViewerDestroyed || !isAudioGuideActive) return;

    const pages = getSafePages();
    const page = pages[currentPageIndex];
    const reqId = ++explainRequestSeq;
    const hadNotice = Boolean(audioGuideNotice);
    stopAudioGuideStream();

    const controller = new AbortController();
    explainAbortCtrl = controller;
    isExplainingAudio = true;
    explainAudioPhase = 'loading';
    audioGuideNotice = '';
    if (hadNotice) {
      render();
    } else {
      syncExplainAudioBtn();
    }

    const fallbackTexts = [];
    let streamDone = false;

    const finishExplaining = (noticeText = '') => {
      if (isViewerDestroyed || reqId !== explainRequestSeq) return;
      isExplainingAudio = false;
      isAudioGuideActive = false;
      explainAudioPhase = 'idle';
      audioGuideNotice = noticeText;
      if (noticeText) {
        render();
      } else {
        syncExplainAudioBtn();
      }
    };

    const speechQueue = createStreamingSpeechFallbackQueue({
      lang: getLanguage() === 'en' ? 'en-US' : 'ar-EG',
      onStart: () => {
        if (isViewerDestroyed || reqId !== explainRequestSeq) return;
        explainAudioPhase = 'speaking';
        syncExplainAudioBtn();
      },
      onEnd: () => {
        if (isViewerDestroyed || reqId !== explainRequestSeq) return;
        if (explainSpeechQueue === speechQueue) explainSpeechQueue = null;
        finishExplaining();
      },
      onBlocked: () => {
        if (isViewerDestroyed || reqId !== explainRequestSeq) return;
        if (explainSpeechQueue === speechQueue) explainSpeechQueue = null;
        finishExplaining(t('اضغط على زر «اشرح صوتياً» مرة أخرى للسماح بتشغيل الصوت.', 'Tap Audio Guide again to allow sound playback.'));
      },
    });
    explainSpeechQueue = speechQueue;

    const pcmPlayer = createStreamingPcmPlayer({
      onStart: () => {
        if (isViewerDestroyed || reqId !== explainRequestSeq) return;
        explainAudioPhase = 'speaking';
        syncExplainAudioBtn();
      },
      onEnd: () => {
        if (isViewerDestroyed || reqId !== explainRequestSeq) return;
        if (explainPcmPlayer === pcmPlayer) explainPcmPlayer = null;
        if (fallbackTexts.length > 0) {
          while (fallbackTexts.length > 0) {
            speechQueue.enqueue(fallbackTexts.shift());
          }
          if (streamDone) speechQueue.finish();
        } else if (speechQueue.hasEnqueued()) {
          if (streamDone) speechQueue.finish();
        } else {
          finishExplaining();
        }
      },
      onBlocked: () => {
        if (isViewerDestroyed || reqId !== explainRequestSeq) return;
        if (explainPcmPlayer === pcmPlayer) explainPcmPlayer = null;
        finishExplaining(t('المتصفح منع تشغيل الصوت التلقائي — اضغط «اشرح صوتياً» للتشغيل.', 'Browser blocked audio — tap Audio Guide to play.'));
      },
    });
    explainPcmPlayer = pcmPlayer;

    try {
      let rawPageImg = isRealImageUrl(page?.imageUrl) ? page.imageUrl : '';
      if (!rawPageImg && state.currentDoc?.pdfFileId && page?.pageNumber) {
        rawPageImg = await ensurePdfPageRendered(state.currentDoc.pdfFileId, page.pageNumber, 1.0).catch(() => '');
      } else if (!rawPageImg && state.currentDoc?.id && page?.pageNumber) {
        await StorageService.ensureDocumentPagesLoaded(state.currentDoc.id, page.pageNumber).catch(() => {});
        const freshDoc = StorageService.getDocumentById(state.currentDoc.id);
        const freshPage = freshDoc?.pages?.find((p) => (p.pageNumber || 0) === page.pageNumber);
        if (freshPage && isRealImageUrl(freshPage.imageUrl)) {
          rawPageImg = freshPage.imageUrl;
        }
      }
      const cacheKey = rawPageImg ? getVoiceCacheKey(state.currentDoc?.id, page?.pageNumber || 1, rawPageImg) : '';
      let compactImg = cacheKey ? (voicePageImageCache.get(cacheKey) || '') : '';
      if (!compactImg && rawPageImg) {
        compactImg = await compressPageForFastVoice(rawPageImg, 640, 0.65);
        if (compactImg && cacheKey) {
          if (voicePageImageCache.size > 30) {
            const oldest = voicePageImageCache.keys().next().value;
            if (oldest) voicePageImageCache.delete(oldest);
          }
          voicePageImageCache.set(cacheKey, compactImg);
        }
      }
      if (isViewerDestroyed || reqId !== explainRequestSeq || controller.signal.aborted) {
        pcmPlayer.stop();
        speechQueue.stop();
        return;
      }

      const subj = getSubjectInfo(state.currentDoc?.subject);
      const res = await fetch('/api/ai-voice-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          mode: 'explain_page',
          docTitle: state.currentDoc?.title || '',
          docDescription: state.currentDoc?.description || '',
          docTags: Array.isArray(state.currentDoc?.tags) ? state.currentDoc.tags : [],
          subjectName: getLanguage() === 'en' ? subj.nameEn : subj.nameAr,
          grade: state.currentDoc?.grade || 'الصف الخامس الابتدائي',
          pageNumber: page?.pageNumber || 1,
          totalPages: pages.length,
          pageImage: compactImg,
          pageImages: compactImg ? [{ pageNumber: page?.pageNumber || 1, imageDataUrl: compactImg }] : [],
          language: getLanguage(),
          speechLang: getLanguage() === 'en' ? 'en-US' : 'ar-EG',
          voiceName: 'Zephyr',
        }),
      });
      if (isViewerDestroyed || reqId !== explainRequestSeq || controller.signal.aborted) {
        pcmPlayer.stop();
        speechQueue.stop();
        return;
      }
      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({}));
        pcmPlayer.stop();
        speechQueue.stop();
        finishExplaining(errData?.error || t('تعذر بدء الشرح الصوتي عبر OpenAI Gemini الآن. حاول مجدداً.', 'Could not start OpenAI Gemini Audio Guide right now.'));
        return;
      }

      const reader = res.body.getReader();
      explainReader = reader;
      const decoder = new TextDecoder();
      let sseBuffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (isViewerDestroyed || reqId !== explainRequestSeq || controller.signal.aborted) {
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

          if (ev.type === 'audio_pcm' && ev.data) {
            await pcmPlayer.enqueuePcmBase64(ev.data);
          } else if (ev.type === 'tts_fallback' && ev.text) {
            if (!pcmPlayer.hasPlayedAudio()) {
              speechQueue.enqueue(ev.text);
            } else {
              fallbackTexts.push(ev.text);
            }
          } else if (ev.type === 'error') {
            throw new Error(ev.error || t('تعذر توليد الشرح الصوتي عبر OpenAI Gemini', 'OpenAI Gemini Voice explain error'));
          }
        }
      }

      if (isViewerDestroyed || reqId !== explainRequestSeq || controller.signal.aborted) {
        pcmPlayer.stop();
        speechQueue.stop();
        return;
      }
      streamDone = true;
      if (pcmPlayer.hasPlayedAudio()) {
        pcmPlayer.finish();
      } else if (speechQueue.hasEnqueued()) {
        pcmPlayer.stop();
        if (explainPcmPlayer === pcmPlayer) explainPcmPlayer = null;
        speechQueue.finish();
      } else {
        pcmPlayer.finish();
      }
    } catch (err) {
      pcmPlayer.stop();
      speechQueue.stop();
      if (isViewerDestroyed || err?.name === 'AbortError' || controller.signal.aborted) return;
      finishExplaining(err?.message || t('حدث خطأ أثناء الشرح الصوتي. حاول مجدداً.', 'Audio Guide failed. Please try again.'));
    } finally {
      if (explainAbortCtrl === controller) explainAbortCtrl = null;
      explainReader = null;
    }
  }

  async function getCurrentPageImagesPayload() {
    const pages = getSafePages();
    const targetIndices = [currentPageIndex, currentPageIndex + 1, currentPageIndex + 2]
      .filter((i, idx, arr) => i >= 0 && i < pages.length && arr.indexOf(i) === idx);
    const compressedList = [];
    for (const i of targetIndices) {
      const p = pages[i];
      let rawUrl = isRealImageUrl(p?.imageUrl) ? p.imageUrl : '';
      if (!rawUrl && state.currentDoc?.pdfFileId && p?.pageNumber) {
        rawUrl = await ensurePdfPageRendered(state.currentDoc.pdfFileId, p.pageNumber, 1.1).catch(() => '');
      }
      if (rawUrl) {
        const comp = await compressPageForFastVoice(rawUrl, 860, 0.72);
        if (comp) compressedList.push(comp);
      }
    }
    return {
      pageImage: compressedList[0] || '',
      extraPageImages: compressedList.slice(1),
    };
  }

  function cleanupOverlays({ keepVoiceAi = false, keepAiTutor = false, keepPomodoro = false } = {}) {
    if (gatheredObserver) { gatheredObserver.disconnect(); gatheredObserver = null; }
    gatheredImageSlots.clear();
    gatheredAnnOverlays.clear();
    if (penToolbarInst) { const inst = penToolbarInst; penToolbarInst = null; inst.destroy(); }
    if (!keepAiTutor && aiTutorInst) { const inst = aiTutorInst; aiTutorInst = null; inst.destroy(); }
    if (!keepVoiceAi && voiceAiInst) { const inst = voiceAiInst; voiceAiInst = null; inst.destroy(); }
    if (!keepPomodoro && pomodoroBarInst) { const inst = pomodoroBarInst; pomodoroBarInst = null; inst.destroy(); }
    if (quickNotesInst) { const inst = quickNotesInst; quickNotesInst = null; inst.destroy(); }
    if (settingsModalInst) { const inst = settingsModalInst; settingsModalInst = null; inst.destroy(); }
    if (translatorModalInst) { const inst = translatorModalInst; translatorModalInst = null; inst.destroy(); }
    if (printModalInst) { const inst = printModalInst; printModalInst = null; inst.destroy(); }
    if (commentsInst) { const inst = commentsInst; commentsInst = null; inst.destroy(); }
    if (commentsModalEl) { const m = commentsModalEl; commentsModalEl = null; m.remove(); }
  }

  function drawStaticPageAnnotations(canvas, list) {
    const ctx = canvas.getContext('2d');
    if (!ctx || !Array.isArray(list) || list.length === 0) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const ann of list) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = ann.strokeWidth || 3;
      ctx.strokeStyle = ann.color || '#dc2626';
      ctx.fillStyle = ann.color || '#dc2626';
      ctx.globalAlpha = ann.type === 'highlighter' ? 0.38 : (ann.opacity || 1);
      if ((ann.type === 'pen' || ann.type === 'highlighter') && ann.points?.length > 1) {
        ctx.beginPath();
        ctx.moveTo(ann.points[0].x, ann.points[0].y);
        for (let i = 1; i < ann.points.length; i++) ctx.lineTo(ann.points[i].x, ann.points[i].y);
        ctx.stroke();
      } else if (ann.type === 'line' && ann.startPoint && ann.endPoint) {
        ctx.beginPath();
        ctx.moveTo(ann.startPoint.x, ann.startPoint.y);
        ctx.lineTo(ann.endPoint.x, ann.endPoint.y);
        ctx.stroke();
      } else if (ann.type === 'rect' && ann.box) {
        ctx.strokeRect(ann.box.x, ann.box.y, ann.box.width || 0, ann.box.height || 0);
      } else if (ann.type === 'circle' && ann.box) {
        const rx = (ann.box.width || 0) / 2;
        const ry = (ann.box.height || 0) / 2;
        ctx.beginPath();
        ctx.ellipse(ann.box.x + rx, ann.box.y + ry, Math.abs(rx), Math.abs(ry), 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function render() {
    if (isViewerDestroyed) return;
    if (activeSurfaceEl) {
      lastSurfaceScrollTop = activeSurfaceEl.scrollTop;
    }
    if (canvasInst) { canvasInst.destroy(); canvasInst = null; }
    cleanupOverlays({ keepVoiceAi: isVoiceAiOpen, keepAiTutor: showAiTutor, keepPomodoro: showPomodoro });
    clearEl(root);

    const doc = state.currentDoc;
    if (!doc) return;
    const pages = getSafePages();
    if (currentPageIndex >= pages.length) currentPageIndex = Math.max(0, pages.length - 1);
    const activePage = pages[currentPageIndex];
    const subj = getSubjectInfo(doc.subject);
    const lang = getLanguage();
    const bookmarkedPages = Array.isArray(doc.bookmarks)
      ? doc.bookmarks
      : Array.isArray(doc.bookmarkedPages)
        ? doc.bookmarkedPages
        : [];
    const isBookmarked = bookmarkedPages.includes(activePage.pageNumber);

    // 1. Google Chrome-like Tabs Strip
    const tabsStrip = el('div', { className: 'viewer-tabs-strip no-print' }, [
      ...state.openDocuments.map((tabDoc) => {
        const active = tabDoc.id === doc.id;
        return el('div', {
          className: `viewer-tab ${active ? 'is-active' : ''}`,
          onClick: () => {
            if (tabDoc.id !== doc.id) stopAndCloseAllAi();
            onSelectDocument?.(tabDoc.id);
          },
        }, [
          el('span', { className: 'truncate flex-1' }, tabDoc.title),
          el('button', {
            type: 'button',
            className: 'btn btn-ghost btn-icon',
            style: { width: '1.25rem', height: '1.25rem', padding: '0' },
            onClick: (e) => {
              e.stopPropagation();
              if (tabDoc.id === doc.id) stopAndCloseAllAi();
              onCloseDocument?.(tabDoc.id);
            },
          }, icon('X', 12)),
        ]);
      }),
      el('button', {
        type: 'button',
        className: 'btn btn-ghost btn-icon btn-sm',
        title: t('فتح مذكرة جديدة', 'Open New Note'),
        onClick: () => { stopAndCloseAllAi(); onBackToLibrary?.(); },
      }, icon('Plus', 15)),
    ]);
    root.appendChild(tabsStrip);

    // 2. Top Viewer Toolbar
    const topBar = el('header', { className: 'viewer-topbar no-print' }, [
      el('div', { className: 'flex items-center gap-2' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-outline btn-sm',
          onClick: () => { stopAndCloseAllAi(); onBackToLibrary?.(); },
        }, [icon(isRTL() ? 'ArrowRight' : 'ArrowLeft', 15), el('span', null, t('المكتبة', 'Library'))]),
        el('div', { style: { minWidth: '0' } }, [
          (titleTextEl = el('div', { className: 'text-sm font-black truncate', style: { maxWidth: '16rem' } }, doc.title)),
          el('span', { className: `q-badge ${subj.badgeClass || 'badge-amber'}`, style: { fontSize: '0.62rem' } }, lang === 'ar' ? subj.nameAr : subj.nameEn),
        ]),
      ]),

      // Page navigation + Quick actions
      el('div', { className: 'flex flex-wrap items-center gap-2' }, [
        el('div', { className: 'flex items-center gap-1' }, [
          el('button', {
            type: 'button',
            className: 'btn btn-outline btn-icon btn-sm',
            disabled: currentPageIndex <= 0,
            onClick: () => goToPageIndex(currentPageIndex - 1),
          }, icon(isRTL() ? 'ChevronRight' : 'ChevronLeft', 15)),
          el('span', { className: 'text-xs font-black', style: { paddingInline: '0.4rem' } }, `${currentPageIndex + 1} / ${pages.length}`),
          el('button', {
            type: 'button',
            className: 'btn btn-outline btn-icon btn-sm',
            disabled: currentPageIndex >= pages.length - 1,
            onClick: () => goToPageIndex(currentPageIndex + 1),
          }, icon(isRTL() ? 'ChevronLeft' : 'ChevronRight', 15)),
        ]),

        el('button', {
          type: 'button',
          className: `btn btn-sm ${isGatheredView ? 'btn-primary' : 'btn-outline'}`,
          title: t('تبديل بين العرض المتجمع والصفحة الواحدة', 'Toggle Gathered vs Single Page view'),
          onClick: () => {
            isGatheredView = !isGatheredView;
            pendingScrollToActive = true;
            render();
          },
        }, [
          icon(isGatheredView ? 'Layers' : 'FileText', 15),
          el('span', { className: 'hide-xs' }, isGatheredView ? t('متجمع', 'Gathered') : t('صفحة واحدة', 'Single')),
        ]),

        (() => {
          explainAudioBtnEl = el('button', {
            type: 'button',
            className: `btn btn-sm ${(isAudioGuideActive || isExplainingAudio) ? 'btn-rose' : 'btn-soft-amber'}`,
            onClick: handleExplainAudio,
          });
          syncExplainAudioBtn();
          return explainAudioBtnEl;
        })(),

        el('button', {
          type: 'button',
          className: `btn btn-sm ${isVoiceAiOpen ? 'btn-emerald' : 'btn-soft-emerald'}`,
          title: t('تحدث مع AI • Powered by OpenAI Gemini', 'Voice AI • Powered by OpenAI Gemini'),
          onClick: () => {
            unlockAudioNow();
            isVoiceAiOpen = !isVoiceAiOpen;
            if (!isVoiceAiOpen && voiceAiInst) {
              voiceAiInst.destroy();
              voiceAiInst = null;
            }
            render();
          },
        }, [icon('Mic', 15), el('span', { className: 'hide-xs' }, t('تحدث مع AI', 'Voice AI'))]),

        el('button', {
          type: 'button',
          className: `btn btn-sm ${showAiTutor ? 'btn-purple' : 'btn-outline'}`,
          title: t('المعلم الذكي • Powered by OpenAI Gemini', 'AI Tutor • Powered by OpenAI Gemini'),
          onClick: () => {
            showAiTutor = !showAiTutor;
            if (!showAiTutor && aiTutorInst) {
              aiTutorInst.destroy();
              aiTutorInst = null;
            }
            render();
          },
        }, [icon('Brain', 15), el('span', { className: 'hide-xs' }, t('المعلم الذكي', 'AI Tutor'))]),

        el('button', {
          type: 'button',
          className: `btn btn-sm ${showPomodoro ? 'btn-soft-amber' : 'btn-outline'}`,
          title: t('مؤقت التركيز بومودورو', 'Pomodoro Focus Timer'),
          onClick: () => {
            showPomodoro = !showPomodoro;
            if (!showPomodoro && pomodoroBarInst) {
              pomodoroBarInst.destroy();
              pomodoroBarInst = null;
            }
            render();
          },
        }, [icon('Timer', 15), el('span', { className: 'hide-sm' }, t('بومودورو', 'Focus'))]),

        el('button', {
          type: 'button',
          className: 'btn btn-soft-indigo btn-sm',
          title: t('مترجم المذكرة الفوري • Powered by OpenAI Gemini', 'Instant Translator • Powered by OpenAI Gemini'),
          onClick: () => { isTranslatorOpen = true; render(); },
        }, [icon('Languages', 15), el('span', { className: 'hide-xs' }, t('ترجمة', 'Translate'))]),

        el('button', {
          type: 'button',
          className: `btn btn-sm ${showQuickNotes ? 'btn-primary' : 'btn-outline'}`,
          onClick: () => { showQuickNotes = !showQuickNotes; render(); },
        }, [icon('StickyNote', 15), el('span', { className: 'hide-sm' }, t('ملاحظات', 'Notes'))]),

        (() => {
          const fresh = StorageService.getDocumentById(doc.id) || doc;
          const liked = Boolean(fresh.likedByUser);
          const likesCount = Math.max(0, Number(fresh.likesCount) || 0);
          likeBtnEl = el('button', {
            type: 'button',
            className: `btn btn-sm ${liked ? 'btn-soft-rose' : 'btn-outline'}`,
            title: t('إعجاب بالمذكرة', 'Like note'),
            onClick: () => {
              const nowLiked = StorageService.toggleDocumentLike(doc.id);
              if (nowLiked) confetti({ particleCount: 25, spread: 50, origin: { y: 0.25 } });
              syncEngagementBadges();
            },
          }, [
            icon('Heart', 14, { fill: liked ? 'currentColor' : 'none' }),
            el('span', null, String(likesCount)),
          ]);
          return likeBtnEl;
        })(),

        (() => {
          const totalComments = (doc.comments?.length || 0) + CommentService.getCommentsCount(doc.id);
          commentsCountBadgeEl = el('span', { className: 'text-xs font-black' }, String(totalComments));
          return el('button', {
            type: 'button',
            className: `btn btn-sm ${isCommentsOpen ? 'btn-primary' : 'btn-outline'}`,
            title: t('التعليقات والاستفسارات', 'Comments'),
            onClick: () => { isCommentsOpen = !isCommentsOpen; render(); },
          }, [icon('MessageCircle', 15), commentsCountBadgeEl]);
        })(),

        el('button', {
          type: 'button',
          className: 'btn btn-outline btn-icon btn-sm',
          title: t('إعدادات وخيارات المذكرة', 'Note Settings'),
          onClick: () => { isSettingsOpen = true; render(); },
        }, icon('Settings', 15)),
      ]),
    ]);
    root.appendChild(topBar);

    if (audioGuideNotice) {
      root.appendChild(el('div', {
        className: 'no-print px-4 py-2 flex items-center justify-between gap-2 text-xs font-bold',
        style: {
          background: 'rgba(244,63,94,0.1)',
          color: '#e11d48',
          borderBottom: '1px solid rgba(244,63,94,0.25)',
        },
      }, [
        el('span', null, audioGuideNotice),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-icon btn-sm',
          onClick: () => { audioGuideNotice = ''; render(); },
        }, icon('X', 14)),
      ]));
    }

    if (showPomodoro) {
      if (!pomodoroBarInst) {
        pomodoroBarInst = createPomodoroBar({
          subjectId: doc.subject || 'custom',
          onClose: () => {
            showPomodoro = false;
            pomodoroBarInst = null;
            render();
          },
        });
      }
      root.appendChild(pomodoroBarInst.el);
    }

    // 3. Main Workspace
    const workspace = el('div', { className: 'viewer-workspace' });

    // Left Thumbnails Sidebar
    if (showThumbnails) {
      const thumbAside = el('aside', {
        className: 'no-print p-3 flex flex-col gap-2',
        style: {
          width: '10rem',
          borderInlineEnd: '1px solid var(--border-color)',
          background: 'var(--bg-card)',
          overflowY: 'auto',
          flexShrink: '0',
        },
      }, [
        el('div', { className: 'flex items-center justify-between text-xs font-black mb-1' }, [
          el('span', null, t('الصفحات', 'Pages')),
          el('button', { type: 'button', className: 'btn btn-ghost btn-icon', style: { width: '1.5rem', height: '1.5rem' }, onClick: () => { showThumbnails = false; render(); } }, icon('X', 13)),
        ]),
        el('form', {
          className: 'flex gap-1 mb-2',
          onSubmit: (e) => {
            e.preventDefault();
            const n = parseInt(jumpInput, 10);
            if (n >= 1 && n <= pages.length) {
              jumpInput = '';
              goToPageIndex(n - 1);
            }
          },
        }, [
          el('input', {
            type: 'number',
            min: '1',
            max: String(pages.length),
            className: 'q-input',
            style: { padding: '0.3rem 0.45rem', fontSize: '0.72rem' },
            value: jumpInput,
            placeholder: t('انتقال إلى...', 'Go to...'),
            onInput: (e) => { jumpInput = e.target.value; },
          }),
        ]),
        ...pages.map((p, idx) =>
          el('button', {
            type: 'button',
            className: 'p-1 rounded-xl border flex flex-col items-center gap-1',
            style: {
              background: idx === currentPageIndex ? 'rgba(245,158,11,0.16)' : 'var(--bg-surface)',
              borderColor: idx === currentPageIndex ? '#f59e0b' : 'var(--border-color)',
            },
            onClick: () => goToPageIndex(idx),
          }, [
            isRealImageUrl(p.imageUrl)
              ? setSafeImageSrc(el('img', { alt: `Page ${p.pageNumber}`, style: { width: '100%', aspectRatio: '3/4', objectFit: 'cover', borderRadius: '0.5rem' } }), p.imageUrl)
              : el('div', { className: 'text-xs font-black p-4' }, `P.${p.pageNumber}`),
            el('span', { className: 'text-xs font-black' }, `${p.pageNumber}`),
          ])
        ),
      ]);
      workspace.appendChild(thumbAside);
    }

    // Center Reading Surface
    const themeCls = isSepiaMode ? 'theme-sepia' : (state.darkMode ? 'theme-dark' : 'theme-light');
    const surface = el('div', { className: `viewer-surface print-viewer-surface ${themeCls}` });
    activeSurfaceEl = surface;

    canvasInst = createInteractiveCanvas({
      page: activePage,
      pdfFileId: doc.pdfFileId,
      currentTool,
      currentColor,
      strokeWidth,
      zoom,
      onSaveAnnotations: saveAnnotations,
      onHistoryChange: ({ canUndo: u, canRedo: r }) => {
        canUndo = u;
        canRedo = r;
        penToolbarInst?.update({ canUndo, canRedo });
      },
    });

    if (isGatheredView && pages.length > 1) {
      const targetPx = Math.round(760 * (zoom || 1));
      const stack = el('div', {
        className: 'viewer-gathered-stack',
        style: { maxWidth: (zoom || 1) > 1 ? `${targetPx}px` : `min(100%, ${targetPx}px)` },
      });

      const lazyLoadQueue = new Set();
      if (typeof IntersectionObserver !== 'undefined') {
        gatheredObserver = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const pNum = Number(entry.target.dataset.pageNum);
            if (!pNum || lazyLoadQueue.has(pNum)) continue;
            lazyLoadQueue.add(pNum);
            if (doc.pdfFileId) {
              ensurePdfPageRendered(doc.pdfFileId, pNum, 1.2).then((imgUrl) => {
                const slot = gatheredImageSlots.get(pNum);
                if (slot && imgUrl && !slot.dataset.hydrated) {
                  slot.dataset.hydrated = '1';
                  clearEl(slot);
                  const img = el('img', {
                    alt: `Page ${pNum}`,
                    style: { width: '100%', height: 'auto', display: 'block', userSelect: 'none', pointerEvents: 'none' },
                  });
                  setSafeImageSrc(img, imgUrl);
                  slot.appendChild(img);
                }
              }).catch(() => {});
            } else if (doc.id) {
              StorageService.ensureDocumentPagesLoaded(doc.id, pNum).catch(() => {});
            }
          }
        }, { root: surface, rootMargin: '600px 0px' });
      }

      let activeItemEl = null;
      pages.forEach((p, idx) => {
        if (idx === currentPageIndex) {
          const itemWrap = el('div', {
            className: 'viewer-gathered-item is-active',
            dataset: { pageNum: String(p.pageNumber || idx + 1) },
          }, [
            el('span', { className: 'viewer-gathered-badge no-print' }, `${t('صفحة', 'Page')} ${p.pageNumber || idx + 1} / ${pages.length}`),
            canvasInst.el,
          ]);
          activeItemEl = itemWrap;
          stack.appendChild(itemWrap);
          return;
        }

        const imgSlot = el('div', {
          style: {
            width: '100%',
            minHeight: isRealImageUrl(p.imageUrl) ? 'auto' : '26rem',
            aspectRatio: isRealImageUrl(p.imageUrl) ? undefined : '3 / 4',
            background: '#ffffff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          },
        });
        gatheredImageSlots.set(p.pageNumber || idx + 1, imgSlot);

        if (isRealImageUrl(p.imageUrl)) {
          imgSlot.dataset.hydrated = '1';
          const img = el('img', {
            alt: `Page ${p.pageNumber}`,
            loading: 'lazy',
            style: { width: '100%', height: 'auto', display: 'block', userSelect: 'none', pointerEvents: 'none' },
          });
          setSafeImageSrc(img, p.imageUrl);
          imgSlot.appendChild(img);
        } else {
          imgSlot.appendChild(el('div', {
            className: 'text-xs font-black text-muted flex flex-col items-center gap-2 p-6',
          }, [
            icon('BookOpen', 28),
            el('span', null, `${t('جاري تحميل صفحة', 'Loading Page')} ${p.pageNumber || idx + 1}...`),
          ]));
        }

        const card = el('div', {
          className: 'viewer-gathered-card',
          dataset: { pageNum: String(p.pageNumber || idx + 1) },
          onClick: () => goToPageIndex(idx, { scrollIntoView: false }),
        }, [
          el('span', { className: 'viewer-gathered-badge no-print' }, `${t('صفحة', 'Page')} ${p.pageNumber || idx + 1} / ${pages.length}`),
          imgSlot,
        ]);

        let previewCanvas = null;
        if (Array.isArray(p.annotations) && p.annotations.length > 0) {
          previewCanvas = el('canvas', {
            width: '1000',
            height: '1414',
            style: { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' },
          });
          drawStaticPageAnnotations(previewCanvas, p.annotations);
          card.appendChild(previewCanvas);
        }
        gatheredAnnOverlays.set(p.pageNumber || idx + 1, { card, canvas: previewCanvas });

        const itemWrap = el('div', { className: 'viewer-gathered-item' }, card);
        stack.appendChild(itemWrap);
        if (gatheredObserver && !imgSlot.dataset.hydrated) {
          gatheredObserver.observe(card);
        }
      });

      surface.appendChild(stack);
      requestAnimationFrame(() => {
        if (pendingScrollToActive && activeItemEl) {
          pendingScrollToActive = false;
          activeItemEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } else if (lastSurfaceScrollTop > 0) {
          surface.scrollTop = lastSurfaceScrollTop;
        }
      });
    } else {
      pendingScrollToActive = false;
      surface.appendChild(canvasInst.el);
    }
    workspace.appendChild(surface);

    // Sidebars
    if (showAiTutor) {
      if (!aiTutorInst) {
        aiTutorInst = createAiTutorSidebar({
          document: doc,
          currentPage: activePage,
          onClose: () => {
            showAiTutor = false;
            if (aiTutorInst) {
              aiTutorInst.destroy();
              aiTutorInst = null;
            }
            render();
          },
        });
      } else {
        aiTutorInst.update({
          document: doc,
          currentPage: activePage,
        });
      }
      workspace.appendChild(aiTutorInst.el);
    }

    if (showQuickNotes) {
      quickNotesInst = createQuickNotesSidebar({
        document: doc,
        currentPageNumber: activePage.pageNumber,
        onNavigateToPage: (num) => {
          const idx = pages.findIndex((p) => p.pageNumber === num);
          if (idx >= 0) goToPageIndex(idx);
        },
        onClose: () => { showQuickNotes = false; render(); },
      });
      workspace.appendChild(quickNotesInst.el);
    }

    root.appendChild(workspace);

    // Floating Pen Toolbar
    penToolbarInst = createMovablePenToolbar({
      currentTool,
      currentColor,
      strokeWidth,
      canUndo,
      canRedo,
      onToolChange: (tl) => {
        currentTool = tl;
        canvasInst?.update({ currentTool: tl });
      },
      onColorChange: (c) => {
        currentColor = c;
        canvasInst?.update({ currentColor: c });
      },
      onStrokeChange: (w) => {
        strokeWidth = w;
        canvasInst?.update({ strokeWidth: w });
      },
      onUndo: () => canvasInst?.undo(),
      onRedo: () => canvasInst?.redo(),
      onClearPage: () => canvasInst?.clearPage(),
    });
    root.appendChild(penToolbarInst.el);

    if (isVoiceAiOpen) {
      if (!voiceAiInst) {
        voiceAiInst = createAiVoiceCompanionWidget({
          document: doc,
          currentPage: activePage,
          currentPageNumber: activePage.pageNumber,
          totalPages: pages.length,
          autoExplainOnOpen: true,
          onClose: () => {
            isVoiceAiOpen = false;
            if (voiceAiInst) {
              voiceAiInst.destroy();
              voiceAiInst = null;
            }
            render();
          },
        });
      } else {
        voiceAiInst.update({
          document: doc,
          currentPage: activePage,
          currentPageNumber: activePage.pageNumber,
          totalPages: pages.length,
        });
      }
      root.appendChild(voiceAiInst.el);
    }

    if (isSettingsOpen) {
      settingsModalInst = createDocumentSettingsModal({
        document: doc,
        currentPageIndex,
        showAiTutor,
        isVoiceAiOpen,
        showQuickNotes,
        zoom,
        showThumbnails,
        darkMode: state.darkMode,
        isSepiaMode,
        isBookmarked,
        isExporting,
        onClose: () => { isSettingsOpen = false; render(); },
        onToggleAiTutor: () => {
          showAiTutor = !showAiTutor;
          if (!showAiTutor && aiTutorInst) {
            aiTutorInst.destroy();
            aiTutorInst = null;
          }
          render();
        },
        onToggleVoiceAi: () => {
          unlockAudioNow();
          isVoiceAiOpen = !isVoiceAiOpen;
          if (!isVoiceAiOpen && voiceAiInst) {
            voiceAiInst.destroy();
            voiceAiInst = null;
          }
          render();
        },
        onToggleQuickNotes: () => { showQuickNotes = !showQuickNotes; render(); },
        onToggleTranslator: () => { isTranslatorOpen = true; render(); },
        onSetZoom: (updater) => { zoom = typeof updater === 'function' ? updater(zoom) : updater; render(); },
        onToggleThumbnails: () => { showThumbnails = !showThumbnails; render(); },
        onToggleDarkMode: () => { onToggleDarkMode?.(); },
        onToggleSepiaMode: () => {
          isSepiaMode = !isSepiaMode;
          try { localStorage.setItem('qalami_sepia_mode', String(isSepiaMode)); } catch {}
          render();
        },
        onAddBlankPage: () => {
          const newP = createBlankPage(pages.length + 1);
          state.currentDoc = { ...doc, pages: [...pages, newP], updatedAt: new Date().toISOString() };
          StorageService.saveDocument(state.currentDoc);
          goToPageIndex(pages.length);
        },
        onToggleBookmark: () => {
          const nextBm = isBookmarked
            ? bookmarkedPages.filter((n) => n !== activePage.pageNumber)
            : [...bookmarkedPages, activePage.pageNumber];
          state.currentDoc = { ...doc, bookmarks: nextBm, bookmarkedPages: nextBm, updatedAt: new Date().toISOString() };
          StorageService.saveDocument(state.currentDoc);
          render();
        },
        onExportPdf: handleExportPdf,
        onExportCurrentPage: handleExportCurrentPage,
        onPrint: () => { isPrintOpen = true; render(); },
        onOpenReminder: onOpenReminderForDoc ? () => onOpenReminderForDoc(doc) : undefined,
        showPomodoro,
        onTogglePomodoro: () => {
          showPomodoro = !showPomodoro;
          if (!showPomodoro && pomodoroBarInst) {
            pomodoroBarInst.destroy();
            pomodoroBarInst = null;
          }
          render();
        },
      });
      root.appendChild(settingsModalInst.el);
    }

    if (isTranslatorOpen) {
      translatorModalInst = createDocumentTranslatorModal({
        docTitle: doc.title,
        getImagesPayload: getCurrentPageImagesPayload,
        onClose: () => { isTranslatorOpen = false; render(); },
      });
      root.appendChild(translatorModalInst.el);
    }

    if (isPrintOpen) {
      printModalInst = createDocumentPrintModal({
        document: doc,
        initialPageIndex: currentPageIndex,
        onClose: () => { isPrintOpen = false; render(); },
      });
      root.appendChild(printModalInst.el);
    }

    if (isCommentsOpen) {
      commentsInst = createInteractiveCommentsSection({
        targetId: doc.id,
        targetType: 'document',
        isModal: true,
        onClose: () => { isCommentsOpen = false; render(); },
      });
      commentsModalEl = el('div', { className: 'q-modal-backdrop no-print' },
        el('div', { className: 'q-modal-dialog p-5' }, commentsInst.el)
      );
      commentsModalEl.addEventListener('click', (e) => {
        if (e.target === commentsModalEl) { isCommentsOpen = false; render(); }
      });
      root.appendChild(commentsModalEl);
    }
  }

  const handleViewerKeyDown = (e) => {
    if (isViewerDestroyed || isTranslatorOpen || isSettingsOpen || isPrintOpen || isCommentsOpen || document.querySelector('.q-modal-backdrop')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target;
    const tag = target?.tagName?.toUpperCase?.() || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;

    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      goToPageIndex(isRTL() ? currentPageIndex + 1 : currentPageIndex - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      goToPageIndex(isRTL() ? currentPageIndex - 1 : currentPageIndex + 1);
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      goToPageIndex(currentPageIndex + 1);
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      goToPageIndex(currentPageIndex - 1);
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', handleViewerKeyDown);
  }

  warmAroundPage();
  render();

  return {
    el: root,
    update(next = {}) {
      if (isViewerDestroyed) return;
      const incomingDoc = next.currentDoc || next.initialDocument;
      const docChanged = incomingDoc && incomingDoc.id !== state.currentDoc?.id;
      const tabsChanged = Array.isArray(next.openDocuments) && (
        next.openDocuments.length !== state.openDocuments.length ||
        next.openDocuments.some((d, i) => d.id !== state.openDocuments[i]?.id)
      );
      const darkModeChanged = typeof next.darkMode === 'boolean' && next.darkMode !== state.darkMode;
      const prevPagesLen = Array.isArray(state.currentDoc?.pages) ? state.currentDoc.pages.length : 0;
      const nextPagesLen = Array.isArray(incomingDoc?.pages) ? incomingDoc.pages.length : prevPagesLen;
      const pageCountChanged = Boolean(!docChanged && incomingDoc && nextPagesLen !== prevPagesLen);

      if (next.openDocuments) state.openDocuments = next.openDocuments;
      if (next.activeDocId) state.activeDocId = next.activeDocId;
      if (typeof next.darkMode === 'boolean') state.darkMode = next.darkMode;

      if (docChanged) {
        state.currentDoc = incomingDoc;
        stopAndCloseAllAi();
        currentPageIndex = 0;
        warmAroundPage();
        render();
        return;
      }

      if (tabsChanged || darkModeChanged || pageCountChanged) {
        if (incomingDoc) state.currentDoc = incomingDoc;
        render();
        return;
      }

      syncFromStorage();
    },
    destroy() {
      isViewerDestroyed = true;
      unsubStorage?.();
      if (typeof window !== 'undefined') {
        window.removeEventListener('qalami_comments_updated', handleCommentsUpdated);
        window.removeEventListener('pagehide', handlePageHide);
        window.removeEventListener('keydown', handleViewerKeyDown);
      }
      clearInterval(studyTimer);
      stopAndCloseAllAi();
      if (canvasInst) { canvasInst.destroy(); canvasInst = null; }
      cleanupOverlays();
      clearEl(root);
    },
  };
}
