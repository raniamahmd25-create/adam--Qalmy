import { el, clearEl, setSafeImageSrc, getLanguage, t, SUBJECTS, EDUCATIONAL_GRADES } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { StorageService } from '../services/storage.js';
import { VideoService } from '../services/videoService.js';
import { auth, uploadVideoMediaToPublicServer } from '../services/firebase.js';
import { storeVideoBlob, captureVideoThumbnail } from '../services/videoStorage.js';

const CAMERA_FILTERS = [
  { id: 'none', labelAr: 'طبيعي', labelEn: 'Normal', css: 'none' },
  { id: 'warm', labelAr: 'دافئ', labelEn: 'Warm', css: 'sepia(0.25) saturate(1.3)' },
  { id: 'vivid', labelAr: 'حيوي', labelEn: 'Vivid', css: 'contrast(1.15) saturate(1.4)' },
  { id: 'cool', labelAr: 'بارد', labelEn: 'Cool', css: 'hue-rotate(15deg) saturate(1.1)' },
  { id: 'bw', labelAr: 'أبيض وأسود', labelEn: 'B&W', css: 'grayscale(1) contrast(1.1)' },
];

export function createPublishVideoModal({ initialType = 'shorts', onClose, onPublished } = {}) {
  const activeProfile = StorageService.getActiveProfile();
  let videoType = initialType;
  let sourceMode = 'upload'; // 'upload' | 'camera'
  let title = '';
  let description = '';
  let subject = 'arabic';
  let grade = activeProfile.grade || 'الصف الخامس الابتدائي';
  let durationSeconds = 30;
  let selectedFile = null;
  let previewObjectUrl = '';
  let thumbnailUrl = '';
  let isSaving = false;
  let errorMsg = '';

  // Camera state
  let stream = null;
  let recorder = null;
  let recordedChunks = [];
  let isRecording = false;
  let recordTimer = 0;
  let timerInterval = null;
  let facingMode = 'user';
  let filterIdx = 0;
  let isDestroyed = false;

  const backdrop = el('div', {
    className: 'q-modal-backdrop anim-fade-in',
    onClick: (e) => { if (e.target === backdrop) closeClean(); },
  });

  function stopCamera() {
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.stop();
      } catch {}
    }
    recorder = null;
    if (stream) {
      stream.getTracks().forEach((tr) => tr.stop());
      stream = null;
    }
    isRecording = false;
  }

  function closeClean() {
    stopCamera();
    if (previewObjectUrl) {
      try { URL.revokeObjectURL(previewObjectUrl); } catch {}
      previewObjectUrl = '';
    }
    onClose?.();
  }

  async function startCamera() {
    stopCamera();
    errorMsg = '';
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode },
        audio: true,
      });
      if (isDestroyed) {
        nextStream.getTracks().forEach((tr) => tr.stop());
        return;
      }
      stream = nextStream;
      render();
    } catch {
      if (isDestroyed) return;
      errorMsg = t('تعذر الوصول للكاميرا أو الميكروفون. يمكنك رفع فيديو من جهازك.', 'Unable to access camera/microphone. You can upload a video file instead.');
      sourceMode = 'upload';
      render();
    }
  }

  function toggleRecord() {
    if (!stream) return;
    if (isRecording) {
      if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
      isRecording = false;
      if (recorder && recorder.state !== 'inactive') {
        try { recorder.stop(); } catch { stopCamera(); }
      } else {
        stopCamera();
      }
      return;
    }
    recordedChunks = [];
    try {
      recorder = new MediaRecorder(stream);
    } catch {
      errorMsg = t('المتصفح لا يدعم تسجيل الفيديو المباشر.', 'Live recording is not supported by this browser.');
      render();
      return;
    }
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
    };
    recorder.onstop = async () => {
      const chunks = recordedChunks.slice();
      recordedChunks = [];
      recorder = null;
      isRecording = false;
      if (stream) {
        stream.getTracks().forEach((tr) => tr.stop());
        stream = null;
      }
      if (isDestroyed) return;
      if (chunks.length > 0) {
        const blob = new Blob(chunks, { type: chunks[0].type || 'video/webm' });
        selectedFile = blob;
        durationSeconds = Math.max(2, recordTimer);
        if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
        previewObjectUrl = URL.createObjectURL(blob);
        thumbnailUrl = await captureVideoThumbnail(blob, title || 'فيديو تعليمي', subject).catch(() => '');
        if (isDestroyed) {
          if (previewObjectUrl) {
            try { URL.revokeObjectURL(previewObjectUrl); } catch {}
            previewObjectUrl = '';
          }
          return;
        }
        sourceMode = 'upload';
      }
      render();
    };
    recordTimer = 0;
    isRecording = true;
    recorder.start(500);
    timerInterval = setInterval(() => {
      recordTimer += 1;
      const badge = backdrop.querySelector('#rec-timer-lbl');
      if (badge) badge.textContent = `${recordTimer}s`;
    }, 1000);
    render();
  }

  async function handleFilePicked(file) {
    if (!file) return;
    errorMsg = '';
    selectedFile = file;
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = URL.createObjectURL(file);
    if (!title.trim()) {
      title = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ');
    }
    try {
      thumbnailUrl = await captureVideoThumbnail(file, title || 'فيديو تعليمي', subject);
    } catch {}
    if (isDestroyed) return;
    render();
  }

  async function handlePublish() {
    if (!title.trim()) {
      errorMsg = t('يرجى كتابة عنوان الفيديو أولاً', 'Please enter video title');
      render();
      return;
    }
    if (!selectedFile) {
      errorMsg = t('يرجى رفع ملف فيديو أو تسجيل فيديو أولاً', 'Please select or record a video first');
      render();
      return;
    }
    isSaving = true;
    errorMsg = '';
    render();

    try {
      const videoId = `vid_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      await storeVideoBlob(videoId, selectedFile);
      const uploadedMediaUrl = await uploadVideoMediaToPublicServer(videoId, selectedFile).catch(() => '');

      const finalThumb = thumbnailUrl || (await captureVideoThumbnail(selectedFile, title, subject).catch(() => ''));
      const uid = auth.currentUser?.uid || activeProfile.id || 'guest_user';
      const authorName = (auth.currentUser && activeProfile.id === uid ? activeProfile.name : '') || auth.currentUser?.displayName || activeProfile.name || 'ناشر';

      const newVideo = {
        id: videoId,
        title: title.trim(),
        description: description.trim(),
        videoUrl: uploadedMediaUrl || `idb:${videoId}`,
        thumbnailUrl: finalThumb,
        durationSeconds: Math.max(1, Number(durationSeconds) || 30),
        type: videoType,
        subject,
        grade,
        userId: uid,
        author: authorName,
        authorPhoto: activeProfile.photoURL || auth.currentUser?.photoURL || '',
        likesCount: 0,
        likedByUser: false,
        sharesCount: 0,
        commentsCount: 0,
        comments: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      VideoService.saveVideo(newVideo);
      onPublished?.(newVideo);
      closeClean();
    } catch {
      if (isDestroyed) return;
      errorMsg = t('حدث خطأ أثناء حفظ الفيديو', 'Error saving video');
      isSaving = false;
      render();
    }
  }

  function render() {
    clearEl(backdrop);
    const lang = getLanguage();
    const activeFilter = CAMERA_FILTERS[filterIdx] || CAMERA_FILTERS[0];

    const fileInput = el('input', {
      type: 'file',
      accept: 'video/*',
      style: { display: 'none' },
      onChange: (e) => {
        const f = e.target.files?.[0];
        if (f) handleFilePicked(f);
        e.target.value = '';
      },
    });

    let mediaArea;
    if (sourceMode === 'camera') {
      const camVideo = el('video', {
        autoplay: true,
        muted: true,
        playsInline: true,
        style: {
          width: '100%',
          maxHeight: '16rem',
          borderRadius: '1rem',
          background: '#000',
          objectFit: 'cover',
          filter: activeFilter.css,
        },
      });
      if (stream) camVideo.srcObject = stream;

      mediaArea = el('div', { className: 'flex flex-col gap-3' }, [
        camVideo,
        el('div', { className: 'flex flex-wrap items-center justify-between gap-2' }, [
          el('div', { className: 'flex flex-wrap gap-1' }, CAMERA_FILTERS.map((f, idx) =>
            el('button', {
              type: 'button',
              className: `btn btn-sm ${idx === filterIdx ? 'btn-primary' : 'btn-outline'}`,
              onClick: () => { filterIdx = idx; render(); },
            }, lang === 'ar' ? f.labelAr : f.labelEn)
          )),
          el('div', { className: 'flex items-center gap-2' }, [
            el('button', {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              onClick: () => { facingMode = facingMode === 'user' ? 'environment' : 'user'; startCamera(); },
            }, [icon('SwitchCamera', 15), el('span', null, t('تبديل', 'Flip'))]),
            el('button', {
              type: 'button',
              className: `btn btn-sm ${isRecording ? 'btn-rose' : 'btn-emerald'}`,
              onClick: toggleRecord,
            }, [
              icon(isRecording ? 'Square' : 'Video', 15),
              el('span', { id: 'rec-timer-lbl' }, isRecording ? `${recordTimer}s` : t('ابدأ التسجيل', 'Record')),
            ]),
          ]),
        ]),
      ]);
    } else {
      mediaArea = el('div', { className: 'flex flex-col gap-3' }, [
        el('div', { className: 'flex flex-wrap gap-2' }, [
          el('button', {
            type: 'button',
            className: 'btn btn-primary',
            onClick: () => fileInput.click(),
          }, [icon('Upload', 16), el('span', null, selectedFile ? t('تغيير ملف الفيديو', 'Change Video File') : t('اختيار فيديو من الجهاز 🎥', 'Pick Video File 🎥'))]),
          el('button', {
            type: 'button',
            className: 'btn btn-outline',
            onClick: () => { sourceMode = 'camera'; startCamera(); },
          }, [icon('Camera', 16), el('span', null, t('تصوير بالكاميرا مباشرة 📸', 'Record Live Camera 📸'))]),
        ]),
        previewObjectUrl ? el('div', { className: 'grid-2 items-center' }, [
          el('video', {
            src: previewObjectUrl,
            controls: true,
            playsInline: true,
            style: { width: '100%', maxHeight: '13rem', borderRadius: '0.85rem', background: '#000' },
          }),
          thumbnailUrl ? (() => {
            const thumb = el('img', {
              alt: 'Thumbnail',
              style: { width: '100%', maxHeight: '13rem', objectFit: 'cover', borderRadius: '0.85rem', border: '1px solid var(--border-color)' },
            });
            setSafeImageSrc(thumb, thumbnailUrl);
            return thumb;
          })() : null,
        ]) : null,
      ]);
    }

    const dialog = el('div', { className: 'q-modal-dialog modal-lg' }, [
      el('div', { className: 'q-modal-header' }, [
        el('div', { className: 'flex items-center gap-2' }, [
          el('div', { className: 'q-brand-logo', style: { background: 'linear-gradient(135deg, #f43f5e, #e11d48)', color: '#fff' } }, icon('Film', 18)),
          el('div', null, [
            el('h2', { className: 'text-base font-black', style: { margin: 0 } }, t('نشر فيديو تعليمي جديد 🎬', 'Publish Educational Video 🎬')),
            el('p', { className: 'text-xs text-muted', style: { margin: 0 } }, t('يدعم التشغيل الفوري والمشاهدة دون انتظار', 'Instant playback & cross-device cloud sync')),
          ]),
        ]),
        el('button', { type: 'button', className: 'btn btn-outline btn-icon', onClick: closeClean }, icon('X', 18)),
      ]),
      el('div', { className: 'q-modal-body flex flex-col gap-4' }, [
        fileInput,
        errorMsg ? el('div', { className: 'btn-soft-rose p-3 rounded-xl text-xs font-black' }, errorMsg) : null,

        // Type Toggle
        el('div', { className: 'flex gap-2' }, [
          el('button', {
            type: 'button',
            className: `btn flex-1 ${videoType === 'shorts' ? 'btn-rose' : 'btn-outline'}`,
            onClick: () => { videoType = 'shorts'; render(); },
          }, [icon('Film', 16), el('span', null, t('شورتس سريع (Shorts)', 'Quick Short'))]),
          el('button', {
            type: 'button',
            className: `btn flex-1 ${videoType === 'lesson' ? 'btn-indigo' : 'btn-outline'}`,
            onClick: () => { videoType = 'lesson'; render(); },
          }, [icon('Video', 16), el('span', null, t('درس شرح كامل (Lesson)', 'Full Lesson'))]),
        ]),

        mediaArea,

        el('div', null, [
          el('label', { className: 'q-label' }, t('عنوان الفيديو *', 'Video Title *')),
          el('input', {
            type: 'text',
            className: 'q-input',
            value: title,
            placeholder: t('مثال: شرح درس الكسور العشرية في دقيقة', 'e.g., Fractions explained quickly'),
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

        el('div', null, [
          el('label', { className: 'q-label' }, t('وصف مختصر', 'Description')),
          el('textarea', {
            className: 'q-textarea',
            rows: '2',
            value: description,
            onInput: (e) => { description = e.target.value; },
          }),
        ]),
      ]),
      el('div', { className: 'q-modal-footer' }, [
        el('button', { type: 'button', className: 'btn btn-outline', onClick: closeClean }, t('إلغاء', 'Cancel')),
        el('button', {
          type: 'button',
          className: 'btn btn-primary btn-lg',
          disabled: isSaving,
          onClick: handlePublish,
        }, [icon('Check', 18), el('span', null, isSaving ? t('جاري النشر...', 'Publishing...') : t('نشر الفيديو الآن 🚀', 'Publish Video Now 🚀'))]),
      ]),
    ]);

    backdrop.appendChild(dialog);
  }

  render();

  return {
    el: backdrop,
    destroy() {
      isDestroyed = true;
      stopCamera();
      if (previewObjectUrl) {
        try { URL.revokeObjectURL(previewObjectUrl); } catch {}
        previewObjectUrl = '';
      }
      clearEl(backdrop);
    },
  };
}
