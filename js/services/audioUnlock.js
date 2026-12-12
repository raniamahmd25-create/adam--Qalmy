let sharedAudioCtx = null;
let silentPrimed = false;
let gestureListenersInstalled = false;
let gestureActivated = false;

export function hasUserGestureActivated() {
  if (gestureActivated) return true;
  if (typeof navigator !== 'undefined') {
    const userActivation = navigator.userActivation;
    if (userActivation?.hasBeenActive) {
      gestureActivated = true;
      return true;
    }
  }
  return false;
}

export function getSharedAudioContext(options) {
  if (typeof window === 'undefined') return null;
  if (sharedAudioCtx && sharedAudioCtx.state !== 'closed') return sharedAudioCtx;
  if (!options?.allowCreateBeforeGesture && !hasUserGestureActivated()) return null;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    sharedAudioCtx = new AudioCtx();
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export async function unlockAudioNow() {
  if (typeof window === 'undefined' || !hasUserGestureActivated()) return false;
  let unlocked = false;

  const ctx = getSharedAudioContext();
  if (ctx) {
    try {
      if (ctx.state === 'suspended') await ctx.resume();
      if (ctx.state === 'running' && !silentPrimed) {
        const buffer = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(ctx.destination);
        src.start(0);
        silentPrimed = true;
      }
      unlocked = ctx.state === 'running';
    } catch {}
  }

  try {
    if ('speechSynthesis' in window) window.speechSynthesis.getVoices();
  } catch {}

  return unlocked;
}

export function installGlobalAudioUnlockListeners() {
  if (typeof window === 'undefined' || gestureListenersInstalled) return;
  gestureListenersInstalled = true;
  const onGesture = () => {
    gestureActivated = true;
    void unlockAudioNow();
  };
  window.addEventListener('pointerdown', onGesture, { passive: true, capture: true });
  window.addEventListener('touchstart', onGesture, { passive: true, capture: true });
  window.addEventListener('click', onGesture, { passive: true, capture: true });
  window.addEventListener('keydown', onGesture, { passive: true, capture: true });
}

if (typeof window !== 'undefined') {
  installGlobalAudioUnlockListeners();
}

export function isNotAllowedError(err) {
  if (!err) return false;
  const name = String(err?.name || '');
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    name === 'NotAllowedError' ||
    msg.includes('notallowed') ||
    msg.includes('not allowed') ||
    msg.includes('user didn') ||
    msg.includes('gesture') ||
    msg.includes('autoplay')
  );
}

function decodeBase64ToArrayBuffer(base64) {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').trim();
  const binaryString = window.atob(clean);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function waitForSpeechVoices(timeoutMs = 120) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const synth = window.speechSynthesis;
  const existing = synth.getVoices();
  if (existing && existing.length > 0) return existing;

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      synth.removeEventListener?.('voiceschanged', onChanged);
      resolve(synth.getVoices() || []);
    };
    const onChanged = () => {
      const voices = synth.getVoices();
      if (voices && voices.length > 0) finish();
    };
    synth.addEventListener?.('voiceschanged', onChanged);
    setTimeout(finish, timeoutMs);
  });
}

export function playAiAudioOrSpeech(options) {
  const {
    text,
    audioBase64,
    audioMimeType,
    playbackRate = 1,
    lang,
    onStart,
    onEnd: rawOnEnd,
    onEnded,
    onBlocked,
    onTimeUpdate,
    onModeChange,
  } = options;
  const onEnd = rawOnEnd || onEnded;

  let stopped = false;
  let currentRate = playbackRate;
  let activeSource = null;
  let activeHtmlAudio = null;
  let progressInterval = null;
  let speechTimer = null;
  let playbackStartedAt = 0;
  let accumulatedTime = 0;

  const clearTimers = () => {
    if (progressInterval) {
      clearInterval(progressInterval);
      progressInterval = null;
    }
    if (speechTimer) {
      clearTimeout(speechTimer);
      speechTimer = null;
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimers();
    if (activeSource) {
      try {
        activeSource.onended = null;
        activeSource.stop();
        activeSource.disconnect();
      } catch {}
      activeSource = null;
    }
    if (activeHtmlAudio) {
      try {
        activeHtmlAudio.onended = null;
        activeHtmlAudio.onerror = null;
        activeHtmlAudio.pause();
        activeHtmlAudio.currentTime = 0;
      } catch {}
      activeHtmlAudio = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
  };

  const setRate = (nextRate) => {
    const safeRate = Math.max(0.5, Math.min(2.0, nextRate));
    if (activeSource) {
      const now = performance.now();
      accumulatedTime += ((now - playbackStartedAt) / 1000) * currentRate;
      playbackStartedAt = now;
      try { activeSource.playbackRate.value = safeRate; } catch {}
    }
    if (activeHtmlAudio) {
      activeHtmlAudio.playbackRate = safeRate;
    }
    currentRate = safeRate;
  };

  const speakWithWebSpeech = async () => {
    if (stopped) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      onEnd?.();
      return;
    }
    onModeChange?.('speech');
    const cleanSpeech = String(text || '').replace(/[*_#`~[\]]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleanSpeech) {
      onEnd?.();
      return;
    }

    try { window.speechSynthesis.cancel(); } catch {}
    const voices = await waitForSpeechVoices(350);
    if (stopped) return;

    const rawChunks = cleanSpeech.split(/(?<=[.!?\u061F\u060C\n])\s+/).map((c) => c.trim()).filter(Boolean);
    const chunks = rawChunks.length > 0 ? rawChunks : [cleanSpeech];
    const hasArabic = lang ? String(lang).toLowerCase().startsWith('ar') : /[\u0600-\u06FF]/.test(cleanSpeech);

    const langVoices = hasArabic
      ? voices.filter((v) => v.lang.toLowerCase().startsWith('ar') || v.name.toLowerCase().includes('arabic'))
      : voices.filter((v) => v.lang.toLowerCase().startsWith('en') || v.name.toLowerCase().includes('english'));
    const bestVoice = langVoices.find((v) => /natural|google|microsoft|neural/i.test(v.name)) || langVoices[0] || null;

    let idx = 0;
    let startedNotified = false;
    let blockedNotified = false;

    const speakNext = () => {
      if (stopped) return;
      if (idx >= chunks.length) {
        clearTimers();
        onEnd?.();
        return;
      }

      const chunkText = chunks[idx++];
      const utterance = new SpeechSynthesisUtterance(chunkText);
      utterance.lang = hasArabic ? 'ar-EG' : 'en-US';
      utterance.rate = currentRate;
      utterance.pitch = 1.02;
      utterance.volume = 1;
      if (bestVoice) utterance.voice = bestVoice;

      let chunkSettled = false;
      const settleChunk = () => {
        if (chunkSettled || stopped) return;
        chunkSettled = true;
        if (speechTimer) {
          clearTimeout(speechTimer);
          speechTimer = null;
        }
        speakNext();
      };

      utterance.onstart = () => {
        if (!startedNotified && !stopped) {
          startedNotified = true;
          onStart?.();
        }
      };
      utterance.onend = settleChunk;
      utterance.onerror = (ev) => {
        const errCode = ev?.error;
        if (errCode === 'not-allowed') {
          stopped = true;
          clearTimers();
          if (!blockedNotified) {
            blockedNotified = true;
            onBlocked?.();
          }
          return;
        }
        settleChunk();
      };

      const estMs = Math.max(4500, Math.round((chunkText.length * 145) / Math.max(0.5, currentRate)));
      speechTimer = setTimeout(settleChunk, estMs);

      try {
        if (!startedNotified) {
          startedNotified = true;
          onStart?.();
        }
        window.speechSynthesis.speak(utterance);
      } catch (err) {
        if (isNotAllowedError(err)) {
          stopped = true;
          clearTimers();
          onBlocked?.();
        } else {
          settleChunk();
        }
      }
    };

    speechTimer = setTimeout(speakNext, 45);
  };

  const playWithHtmlAudio = async (base64, mime) => {
    if (stopped) return false;
    return new Promise((resolve) => {
      try {
        const audio = new Audio(`data:${mime};base64,${base64}`);
        audio.volume = 1;
        audio.muted = false;
        audio.playbackRate = currentRate;
        activeHtmlAudio = audio;

        audio.onloadedmetadata = () => {
          if (!stopped) onTimeUpdate?.(0, audio.duration || 0);
        };
        audio.ontimeupdate = () => {
          if (!stopped) onTimeUpdate?.(audio.currentTime || 0, audio.duration || 0);
        };
        audio.onended = () => {
          if (stopped) return;
          activeHtmlAudio = null;
          onTimeUpdate?.(0, audio.duration || 0);
          onEnd?.();
        };
        audio.onerror = () => {
          activeHtmlAudio = null;
          resolve(false);
        };

        onModeChange?.('native');
        audio.play()
          .then(() => {
            if (stopped) {
              audio.pause();
              resolve(true);
              return;
            }
            onStart?.();
            resolve(true);
          })
          .catch((err) => {
            activeHtmlAudio = null;
            if (isNotAllowedError(err)) {
              onBlocked?.();
              resolve(true);
              return;
            }
            resolve(false);
          });
      } catch {
        resolve(false);
      }
    });
  };

  const startPlayback = async () => {
    if (stopped) return;
    if (audioBase64) {
      const mime = audioMimeType || 'audio/wav';
      const ctx = getSharedAudioContext();
      if (ctx) {
        try {
          if (ctx.state === 'suspended' && hasUserGestureActivated()) {
            await ctx.resume().catch(() => {});
          }
          if (ctx.state === 'running' && !stopped) {
            const arrayBuf = decodeBase64ToArrayBuffer(audioBase64);
            const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
            if (stopped) return;

            const gainNode = ctx.createGain();
            gainNode.gain.value = 1;
            const source = ctx.createBufferSource();
            source.buffer = audioBuf;
            source.playbackRate.value = currentRate;
            source.connect(gainNode);
            gainNode.connect(ctx.destination);

            activeSource = source;
            playbackStartedAt = performance.now();
            accumulatedTime = 0;

            onModeChange?.('native');
            onTimeUpdate?.(0, audioBuf.duration);
            onStart?.();

            progressInterval = setInterval(() => {
              if (stopped || !activeSource) return;
              const elapsed = accumulatedTime + ((performance.now() - playbackStartedAt) / 1000) * currentRate;
              onTimeUpdate?.(Math.min(audioBuf.duration, elapsed), audioBuf.duration);
            }, 120);

            source.onended = () => {
              if (stopped) return;
              clearTimers();
              activeSource = null;
              onTimeUpdate?.(0, audioBuf.duration);
              onEnd?.();
            };

            source.start(0);
            return;
          }
        } catch {}
      }

      const htmlWorked = await playWithHtmlAudio(audioBase64, mime);
      if (htmlWorked || stopped) return;
    }

    await speakWithWebSpeech();
  };

  void startPlayback();
  return { stop, setRate };
}

export function createStreamingPcmPlayer({ onStart, onEnd, onBlocked } = {}) {
  let stopped = false;
  let streamFinished = false;
  let startedNotified = false;
  let endedNotified = false;
  let nextStartTime = 0;
  let trailingByte = null;
  let totalSamplesScheduled = 0;
  const activeSources = new Set();

  function maybeNotifyEnd() {
    if (stopped || endedNotified) return;
    if (streamFinished && activeSources.size === 0) {
      endedNotified = true;
      onEnd?.();
    }
  }

  function decodeBase64Bytes(base64) {
    const clean = String(base64 || '').replace(/\s+/g, '');
    if (!clean) return new Uint8Array(0);
    const bin = window.atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  async function enqueuePcmBase64(base64) {
    if (stopped || !base64) return false;
    const ctx = getSharedAudioContext();
    if (!ctx) {
      onBlocked?.();
      return false;
    }
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
    } catch {}
    if (stopped || ctx.state !== 'running') {
      if (!stopped && ctx.state !== 'running') onBlocked?.();
      return false;
    }

    const rawBytes = decodeBase64Bytes(base64);
    if (rawBytes.length === 0) return true;

    let combined = rawBytes;
    if (trailingByte !== null) {
      combined = new Uint8Array(rawBytes.length + 1);
      combined[0] = trailingByte;
      combined.set(rawBytes, 1);
      trailingByte = null;
    }
    if (combined.length % 2 === 1) {
      trailingByte = combined[combined.length - 1];
      combined = combined.subarray(0, combined.length - 1);
    }
    const sampleCount = combined.length >> 1;
    if (sampleCount === 0) return true;

    const float32 = new Float32Array(sampleCount);
    const view = new DataView(combined.buffer, combined.byteOffset, combined.byteLength);
    for (let i = 0; i < sampleCount; i++) {
      float32[i] = view.getInt16(i * 2, true) / 32768;
    }

    const audioBuf = ctx.createBuffer(1, sampleCount, 24000);
    audioBuf.copyToChannel(float32, 0);

    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(ctx.destination);

    const startAt = Math.max(ctx.currentTime + 0.015, nextStartTime);
    nextStartTime = startAt + audioBuf.duration;
    totalSamplesScheduled += sampleCount;

    activeSources.add(src);
    src.onended = () => {
      activeSources.delete(src);
      maybeNotifyEnd();
    };

    if (!startedNotified && !stopped) {
      startedNotified = true;
      onStart?.();
    }
    src.start(startAt);
    return true;
  }

  function finish() {
    streamFinished = true;
    maybeNotifyEnd();
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    streamFinished = true;
    trailingByte = null;
    nextStartTime = 0;
    for (const src of activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {}
    }
    activeSources.clear();
  }

  return {
    enqueuePcmBase64,
    finish,
    stop,
    hasPlayedAudio: () => totalSamplesScheduled > 0,
  };
}

export function createStreamingSpeechFallbackQueue({ lang, playbackRate = 1, onStart, onEnd, onBlocked } = {}) {
  const queue = [];
  let stopped = false;
  let finished = false;
  let speaking = false;
  let startedNotified = false;
  let endedNotified = false;
  let timer = null;
  let cachedVoices = null;

  const maybeNotifyEnd = () => {
    if (stopped || endedNotified) return;
    if (finished && !speaking && queue.length === 0) {
      endedNotified = true;
      onEnd?.();
    }
  };

  const pump = async () => {
    if (stopped || speaking) return;
    if (queue.length === 0) {
      maybeNotifyEnd();
      return;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      queue.length = 0;
      finished = true;
      maybeNotifyEnd();
      return;
    }

    speaking = true;
    if (!cachedVoices) {
      try { window.speechSynthesis.cancel(); } catch {}
      cachedVoices = await waitForSpeechVoices(120);
      if (stopped) {
        speaking = false;
        return;
      }
    }

    const rawText = queue.shift() || '';
    const cleanSpeech = String(rawText).replace(/[*_#`~[\]]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleanSpeech) {
      speaking = false;
      void pump();
      return;
    }

    const hasArabic = lang ? String(lang).toLowerCase().startsWith('ar') : /[\u0600-\u06FF]/.test(cleanSpeech);
    const langVoices = hasArabic
      ? cachedVoices.filter((v) => v.lang.toLowerCase().startsWith('ar') || v.name.toLowerCase().includes('arabic'))
      : cachedVoices.filter((v) => v.lang.toLowerCase().startsWith('en') || v.name.toLowerCase().includes('english'));
    const bestVoice = langVoices.find((v) => /natural|google|microsoft|neural/i.test(v.name)) || langVoices[0] || null;

    const utterance = new SpeechSynthesisUtterance(cleanSpeech);
    utterance.lang = hasArabic ? 'ar-EG' : 'en-US';
    utterance.rate = Math.max(0.5, Math.min(2.0, playbackRate));
    utterance.pitch = 1.02;
    utterance.volume = 1;
    if (bestVoice) utterance.voice = bestVoice;

    let settled = false;
    const settle = () => {
      if (settled || stopped) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      speaking = false;
      void pump();
    };

    utterance.onstart = () => {
      if (!startedNotified && !stopped) {
        startedNotified = true;
        onStart?.();
      }
    };
    utterance.onend = settle;
    utterance.onerror = (ev) => {
      if (ev?.error === 'not-allowed') {
        stopped = true;
        speaking = false;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        onBlocked?.();
        return;
      }
      settle();
    };

    const estMs = Math.max(3500, Math.round((cleanSpeech.length * 140) / Math.max(0.5, utterance.rate)));
    timer = setTimeout(settle, estMs);

    try {
      if (!startedNotified) {
        startedNotified = true;
        onStart?.();
      }
      window.speechSynthesis.speak(utterance);
    } catch (err) {
      if (isNotAllowedError(err)) {
        stopped = true;
        speaking = false;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        onBlocked?.();
      } else {
        settle();
      }
    }
  };

  return {
    enqueue(text) {
      if (stopped || !text) return;
      queue.push(text);
      void pump();
    },
    finish() {
      finished = true;
      maybeNotifyEnd();
    },
    stop() {
      if (stopped) return;
      stopped = true;
      finished = true;
      speaking = false;
      queue.length = 0;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch {}
      }
    },
    hasEnqueued: () => startedNotified || speaking || queue.length > 0,
  };
}


