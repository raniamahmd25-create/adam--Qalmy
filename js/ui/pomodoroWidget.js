import confetti from 'canvas-confetti';
import { el, clearEl, t } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { GamificationService, StudyProgressService } from '../services/gamificationService.js';

const PRESETS = [
  { id: 'focus', minutes: 25, labelAr: 'تركيز 25د', labelEn: 'Focus 25m' },
  { id: 'short', minutes: 5, labelAr: 'راحة 5د', labelEn: 'Break 5m' },
  { id: 'long', minutes: 15, labelAr: 'استراحة 15د', labelEn: 'Long 15m' },
];

export function createPomodoroBar({ subjectId = 'custom', onClose } = {}) {
  let mode = 'focus';
  let remainingSec = 25 * 60;
  let running = false;
  let intervalId = null;
  let soundMode = 'off'; // 'off' | 'rain' | 'brown'
  let audioCtx = null;
  let noiseNode = null;
  let gainNode = null;
  let isDestroyed = false;

  const root = el('div', { className: 'pomodoro-bar' });

  function stopAmbientAudio() {
    if (noiseNode) {
      try { noiseNode.stop(); noiseNode.disconnect(); } catch {}
      noiseNode = null;
    }
    if (gainNode) {
      try { gainNode.disconnect(); } catch {}
      gainNode = null;
    }
    if (audioCtx) {
      try { audioCtx.close(); } catch {}
      audioCtx = null;
    }
  }

  function startAmbientAudio(kind) {
    stopAmbientAudio();
    if (kind === 'off' || typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      audioCtx = new AudioCtx();
      const bufferSize = audioCtx.sampleRate * 2;
      const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
      const output = buffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        if (kind === 'brown') {
          output[i] = (lastOut + 0.02 * white) / 1.02;
          lastOut = output[i];
          output[i] *= 2.5;
        } else {
          // Soft rain texture
          output[i] = white * (Math.random() > 0.985 ? 0.45 : 0.14);
        }
      }
      const src = audioCtx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;

      const filter = audioCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = kind === 'rain' ? 1400 : 420;

      gainNode = audioCtx.createGain();
      gainNode.gain.value = kind === 'rain' ? 0.12 : 0.16;

      src.connect(filter);
      filter.connect(gainNode);
      gainNode.connect(audioCtx.destination);
      src.start(0);
      noiseNode = src;
    } catch {
      stopAmbientAudio();
    }
  }

  function playGentleChime() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.25);
      g.gain.setValueAtTime(0.18, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.7);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.75);
      setTimeout(() => ctx.close().catch(() => {}), 900);
    } catch {}
  }

  function formatSec(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function clearTicker() {
    if (intervalId) {
      clearInterval(intervalId);
      intervalId = null;
    }
  }

  function handleSessionComplete() {
    clearTicker();
    running = false;
    playGentleChime();
    if (mode === 'focus') {
      StudyProgressService.logStudyTime(subjectId || 'custom', 25);
      GamificationService.recordPomodoroCompletion(25);
      try { confetti({ particleCount: 45, spread: 55, origin: { y: 0.3 } }); } catch {}
    }
    const nextPreset = mode === 'focus' ? PRESETS[1] : PRESETS[0];
    mode = nextPreset.id;
    remainingSec = nextPreset.minutes * 60;
    render();
  }

  function toggleRun() {
    if (running) {
      running = false;
      clearTicker();
    } else {
      running = true;
      intervalId = setInterval(() => {
        if (isDestroyed) return;
        remainingSec = Math.max(0, remainingSec - 1);
        if (remainingSec === 0) {
          handleSessionComplete();
        } else {
          const timeNode = root.querySelector('[data-pomo-time]');
          if (timeNode) timeNode.textContent = formatSec(remainingSec);
        }
      }, 1000);
    }
    render();
  }

  function selectMode(preset) {
    clearTicker();
    running = false;
    mode = preset.id;
    remainingSec = preset.minutes * 60;
    render();
  }

  function render() {
    clearEl(root);
    const left = el('div', { style: { display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' } },
      el('span', { className: 'q-badge badge-amber' }, icon('Timer', 15), t('بومودورو', 'Pomodoro')),
      el('span', { className: 'pomodoro-time', dataset: { pomoTime: '1' } }, formatSec(remainingSec)),
      ...PRESETS.map((p) =>
        el('button', {
          type: 'button',
          className: `btn btn-xs ${mode === p.id ? 'btn-primary' : 'btn-outline'}`,
          onClick: () => selectMode(p),
        }, t(p.labelAr, p.labelEn))
      )
    );

    const soundOptions = [
      { id: 'off', label: t('صامت', 'Mute') },
      { id: 'rain', label: t('مطر هادئ 🌧️', 'Rain 🌧️') },
      { id: 'brown', label: t('تركيز عميق 🎧', 'Focus 🎧') },
    ];

    const right = el('div', { style: { display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' } },
      el('button', {
        type: 'button',
        className: `btn btn-xs ${running ? 'btn-amber' : 'btn-emerald'}`,
        onClick: toggleRun,
      }, icon(running ? 'Pause' : 'Play', 13), running ? t('إيقاف', 'Pause') : t('ابدأ', 'Start')),
      el('button', {
        type: 'button',
        className: 'btn btn-outline btn-xs',
        onClick: () => {
          const cur = PRESETS.find((p) => p.id === mode) || PRESETS[0];
          selectMode(cur);
        },
      }, icon('RotateCcw', 13)),
      ...soundOptions.map((s) =>
        el('button', {
          type: 'button',
          className: `btn btn-xs ${soundMode === s.id ? 'btn-indigo' : 'btn-ghost'}`,
          onClick: () => {
            soundMode = s.id;
            startAmbientAudio(soundMode);
            render();
          },
        }, s.label)
      ),
      onClose
        ? el('button', { type: 'button', className: 'btn btn-ghost btn-xs', onClick: () => { destroy(); onClose(); } }, icon('X', 14))
        : null
    );

    root.append(left, right);
  }

  render();

  function destroy() {
    isDestroyed = true;
    clearTicker();
    stopAmbientAudio();
    root.remove();
  }

  return { el: root, destroy };
}
