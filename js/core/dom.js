// Browser compatibility polyfill for Promise.try (required by pdfjs-dist v6.x in older WebViews)
if (typeof Promise !== 'undefined' && typeof Promise.try !== 'function') {
  const promiseTryPolyfill = function promiseTry(fn, ...args) {
    return new Promise((resolve) => {
      resolve(fn(...args));
    });
  };
  Promise.try = promiseTryPolyfill;
  if (typeof globalThis !== 'undefined' && globalThis.Promise) {
    globalThis.Promise.try = promiseTryPolyfill;
  }
  if (typeof window !== 'undefined' && window.Promise) {
    window.Promise.try = promiseTryPolyfill;
  }
}

// Safe DOM construction helpers (prevents XSS by never using innerHTML for user content)

export function clearEl(node) {
  if (!node) return node;
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
  return node;
}

export function appendChildren(parent, children) {
  if (children === null || children === undefined || children === false || children === true) return;
  if (Array.isArray(children)) {
    for (const child of children) {
      appendChildren(parent, child);
    }
    return;
  }
  if (children instanceof Node) {
    parent.appendChild(children);
    return;
  }
  parent.appendChild(document.createTextNode(String(children)));
}

export function el(tag, attrs = null, ...children) {
  const node = document.createElement(tag);
  if (attrs && typeof attrs === 'object') {
    for (const [key, val] of Object.entries(attrs)) {
      if (val === undefined || val === null || val === false) continue;
      if (key === 'className' || key === 'class') {
        node.className = String(val);
      } else if (key === 'style' && typeof val === 'object') {
        Object.assign(node.style, val);
      } else if (key === 'style' && typeof val === 'string') {
        node.setAttribute('style', val);
      } else if (key === 'dataset' && typeof val === 'object') {
        for (const [dk, dv] of Object.entries(val)) {
          if (dv !== undefined && dv !== null) node.dataset[dk] = String(dv);
        }
      } else if (key.startsWith('on') && typeof val === 'function') {
        const eventName = key.slice(2).toLowerCase();
        node.addEventListener(eventName, val);
      } else if (key === 'checked' || key === 'disabled' || key === 'selected' || key === 'readOnly' || key === 'required' || key === 'multiple' || key === 'autoplay' || key === 'muted' || key === 'loop' || key === 'playsInline' || key === 'controls' || key === 'open') {
        node[key] = Boolean(val);
      } else if (key === 'value') {
        node.value = String(val);
      } else if (key === 'textContent') {
        node.textContent = String(val);
      } else {
        node.setAttribute(key, val === true ? '' : String(val));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

export function isSafeMediaUrl(url, allowAudioData = false) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  if (trimmed.startsWith('blob:')) return true;
  if (trimmed.startsWith('data:image/')) return true;
  if (allowAudioData && (trimmed.startsWith('data:audio/') || trimmed.startsWith('data:video/'))) return true;
  if (trimmed.startsWith('data:video/')) return true;
  try {
    const parsed = new URL(trimmed, typeof window !== 'undefined' ? window.location.origin : 'https://localhost');
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function setSafeImageSrc(img, url, fallbackUrl = '') {
  if (isSafeMediaUrl(url, false)) {
    img.src = url.trim();
  } else if (fallbackUrl && isSafeMediaUrl(fallbackUrl, false)) {
    img.src = fallbackUrl;
  } else {
    img.removeAttribute('src');
  }
  return img;
}

export function setSafeMediaSrc(mediaEl, url) {
  if (isSafeMediaUrl(url, true)) {
    mediaEl.src = url.trim();
  } else {
    mediaEl.removeAttribute('src');
  }
  return mediaEl;
}

export function createAvatarEl({ photoURL, name, sizePx = 36, fontSize = '0.85rem' } = {}) {
  const initial = ((name || '؟').trim()[0] || '؟').toUpperCase();
  if (photoURL && isSafeMediaUrl(photoURL, false)) {
    const img = el('img', {
      alt: name || 'User',
      className: 'q-avatar',
      style: { width: `${sizePx}px`, height: `${sizePx}px` },
    });
    setSafeImageSrc(img, photoURL);
    img.addEventListener('error', () => {
      const parent = img.parentNode;
      if (!parent) return;
      const fallback = el('span', {
        className: 'q-avatar',
        style: { width: `${sizePx}px`, height: `${sizePx}px`, fontSize },
      }, initial);
      parent.replaceChild(fallback, img);
    }, { once: true });
    return img;
  }
  return el('span', {
    className: 'q-avatar',
    style: { width: `${sizePx}px`, height: `${sizePx}px`, fontSize },
  }, initial);
}

export function formatRelativeDate(dateStr, lang = 'ar') {
  if (!dateStr) return '';
  try {
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

// ── i18n (Language & RTL helpers) ───────────────────────────────────────────
const LANG_STORAGE_KEY = 'qalami_language_v1';

let currentLanguage = (() => {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === 'en' || saved === 'ar') return saved;
  } catch {
    // ignore storage errors
  }
  return 'ar';
})();

const languageListeners = new Set();

function applyDocumentDirection(lang) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.title =
    lang === 'ar'
      ? 'منصة قلمي التعليمية - الصف الخامس الابتدائي'
      : 'Qalami Educational Platform - Grade 5';
}

applyDocumentDirection(currentLanguage);

export function getLanguage() {
  return currentLanguage;
}

export function isRTL() {
  return currentLanguage === 'ar';
}

export function t(ar, en) {
  return currentLanguage === 'ar' ? ar : en;
}

export function setLanguage(lang) {
  const next = lang === 'en' ? 'en' : 'ar';
  if (next === currentLanguage) return;
  currentLanguage = next;
  try {
    localStorage.setItem(LANG_STORAGE_KEY, next);
  } catch {
    // ignore
  }
  applyDocumentDirection(next);
  languageListeners.forEach((fn) => {
    try {
      fn(next);
    } catch {
      // ignore listener errors
    }
  });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('qalami_language_changed', { detail: { lang: next } }));
  }
}

export function toggleLanguage() {
  setLanguage(currentLanguage === 'ar' ? 'en' : 'ar');
}

export function subscribeLanguage(callback) {
  languageListeners.add(callback);
  return () => languageListeners.delete(callback);
}

// ── Educational Constants ───────────────────────────────────────────────────
export const SUBJECTS = [
  { id: 'arabic', nameAr: 'اللغة العربية', nameEn: 'Arabic', badgeClass: 'badge-emerald', bgLight: '#10b981', iconName: 'BookOpen' },
  { id: 'social_studies', nameAr: 'الدراسات الاجتماعية', nameEn: 'Social Studies', badgeClass: 'badge-amber', bgLight: '#f59e0b', iconName: 'Globe' },
  { id: 'islamic_studies', nameAr: 'التربية الدينية', nameEn: 'Islamic Studies', badgeClass: 'badge-teal', bgLight: '#14b8a6', iconName: 'Moon' },
  { id: 'connect_plus', nameAr: 'Connect Plus', nameEn: 'Connect Plus', badgeClass: 'badge-blue', bgLight: '#3b82f6', iconName: 'Sparkles' },
  { id: 'connect', nameAr: 'Connect', nameEn: 'Connect', badgeClass: 'badge-cyan', bgLight: '#06b6d4', iconName: 'Languages' },
  { id: 'science', nameAr: 'Science / العلوم', nameEn: 'Science', badgeClass: 'badge-purple', bgLight: '#a855f7', iconName: 'FlaskConical' },
  { id: 'math', nameAr: 'Math / الرياضيات', nameEn: 'Math', badgeClass: 'badge-rose', bgLight: '#f43f5e', iconName: 'Calculator' },
  { id: 'ict', nameAr: 'تكنولوجيا المعلومات ICT', nameEn: 'ICT', badgeClass: 'badge-indigo', bgLight: '#6366f1', iconName: 'Laptop' },
  { id: 'custom', nameAr: 'مادة أخرى', nameEn: 'Other Subject', badgeClass: 'badge-slate', bgLight: '#475569', iconName: 'Folder' },
];

export const DOC_TYPES = [
  {
    id: 'solution',
    label: 'حل',
    labelEn: 'Solution',
    badgeLabel: 'حل وإجابات نموذجية',
    badgeLabelEn: 'Solutions & Model Answers',
    description: 'حلول الدروس والتمارين ونماذج الإجابة لجميع المواد',
    descriptionEn: 'Lesson solutions, exercises, and answer keys for all subjects',
    icon: 'CheckCircle2',
    badgeClass: 'badge-emerald',
  },
  {
    id: 'revision',
    label: 'مراجعة',
    labelEn: 'Revision',
    badgeLabel: 'مراجعة وامتحانات',
    badgeLabelEn: 'Revision & Exams',
    description: 'مراجعات ليلة الامتحان، اختبارات شهرية وتوقعات نهائية',
    descriptionEn: 'Final night revisions, monthly tests, and exam expectations',
    icon: 'Sparkles',
    badgeClass: 'badge-purple',
  },
  {
    id: 'book',
    label: 'كتاب كامل',
    labelEn: 'Full Book',
    badgeLabel: 'كتاب كامل',
    badgeLabelEn: 'Full Book',
    description: 'كتاب الوزارة المدرسي أو كتاب خارجي كامل (سلاح التلميذ / الأضواء / الامتحان)',
    descriptionEn: 'Official textbook or complete external study guide',
    icon: 'Book',
    badgeClass: 'badge-blue',
  },
];

export function getDocTypeInfo(docType) {
  if (docType === 'solution') return DOC_TYPES[0];
  if (docType === 'revision') return DOC_TYPES[1];
  if (docType === 'book') return DOC_TYPES[2];
  return DOC_TYPES[1];
}

export function getSubjectInfo(subjectId) {
  return SUBJECTS.find((s) => s.id === subjectId) || SUBJECTS[SUBJECTS.length - 1];
}

export const EDUCATIONAL_GRADES = [
  { id: 'kg', nameAr: 'مرحلة رياض الأطفال (KG1 - KG2)', nameEn: 'Kindergarten (KG1 - KG2)', stage: 'kindergarten', stageAr: 'رياض الأطفال', stageEn: 'Kindergarten' },
  { id: 'pri_1', nameAr: 'الصف الأول الابتدائي', nameEn: 'Grade 1 Primary', stage: 'primary', stageAr: 'المرحلة الابتدائية', stageEn: 'Primary Stage' },
  { id: 'pri_2', nameAr: 'الصف الثاني الابتدائي', nameEn: 'Grade 2 Primary', stage: 'primary', stageAr: 'المرحلة الابتدائية', stageEn: 'Primary Stage' },
  { id: 'pri_3', nameAr: 'الصف الثالث الابتدائي', nameEn: 'Grade 3 Primary', stage: 'primary', stageAr: 'المرحلة الابتدائية', stageEn: 'Primary Stage' },
  { id: 'pri_4', nameAr: 'الصف الرابع الابتدائي', nameEn: 'Grade 4 Primary', stage: 'primary', stageAr: 'المرحلة الابتدائية', stageEn: 'Primary Stage' },
  { id: 'pri_5', nameAr: 'الصف الخامس الابتدائي', nameEn: 'Grade 5 Primary', stage: 'primary', stageAr: 'المرحلة الابتدائية', stageEn: 'Primary Stage' },
  { id: 'pri_6', nameAr: 'الصف السادس الابتدائي', nameEn: 'Grade 6 Primary', stage: 'primary', stageAr: 'المرحلة الابتدائية', stageEn: 'Primary Stage' },
  { id: 'prep_1', nameAr: 'الصف الأول الإعدادي', nameEn: 'Grade 1 Preparatory', stage: 'preparatory', stageAr: 'المرحلة الإعدادية', stageEn: 'Preparatory Stage' },
  { id: 'prep_2', nameAr: 'الصف الثاني الإعدادي', nameEn: 'Grade 2 Preparatory', stage: 'preparatory', stageAr: 'المرحلة الإعدادية', stageEn: 'Preparatory Stage' },
  { id: 'prep_3', nameAr: 'الصف الثالث الإعدادي', nameEn: 'Grade 3 Preparatory', stage: 'preparatory', stageAr: 'المرحلة الإعدادية', stageEn: 'Preparatory Stage' },
  { id: 'sec_1', nameAr: 'الصف الأول الثانوي', nameEn: 'Grade 1 Secondary', stage: 'secondary', stageAr: 'المرحلة الثانوية', stageEn: 'Secondary Stage' },
  { id: 'sec_2', nameAr: 'الصف الثاني الثانوي', nameEn: 'Grade 2 Secondary', stage: 'secondary', stageAr: 'المرحلة الثانوية', stageEn: 'Secondary Stage' },
  { id: 'sec_3', nameAr: 'الصف الثالث الثانوي (الثانوية العامة)', nameEn: 'Grade 3 Secondary (High School)', stage: 'secondary', stageAr: 'المرحلة الثانوية', stageEn: 'Secondary Stage' },
  { id: 'university', nameAr: 'المرحلة الجامعية والمعاهد العليا', nameEn: 'University & Higher Institutes', stage: 'university_general', stageAr: 'الجامعة والعام', stageEn: 'University & General' },
  { id: 'general', nameAr: 'مذكرات عامة وتدريب مهني', nameEn: 'General Notes & Training', stage: 'university_general', stageAr: 'الجامعة والعام', stageEn: 'University & General' },
];

export function getGradeLabel(gradeName, lang = 'ar') {
  if (!gradeName) return lang === 'ar' ? 'الصف الخامس الابتدائي' : 'Grade 5 Primary';
  if (lang === 'ar') return gradeName;
  const matched = EDUCATIONAL_GRADES.find((g) => g.nameAr === gradeName || g.id === gradeName);
  return matched ? matched.nameEn : gradeName;
}

export function normalizeGradeValue(rawGrade) {
  if (!rawGrade) return 'الصف الخامس الابتدائي';
  const trimmed = String(rawGrade).trim();
  const matched = EDUCATIONAL_GRADES.find((g) => g.id === trimmed || g.nameAr === trimmed || g.nameEn === trimmed);
  return matched ? matched.nameAr : trimmed;
}

export const SUBJECT_PRESET_TASKS = {
  arabic: [
    'مراجعة القواعد النحوية والإعراب',
    'حل تدريبات درس القراءة والنصوص',
    'كتابة موضوع التعبير والخط العربي',
    'مراجعة الإملاء والظواهر اللغوية',
  ],
  math: [
    'مراجعة ضرب وقسمة الكسور العشرية',
    'حل تدريبات سلاح التلميذ والأضواء',
    'مراجعة الهندسة وحساب المساحات والمحيط',
    'حل اختبار الفصل والمسائل اللفظية',
  ],
  science: [
    'مراجعة أجهزة الجسم والتكيف في الكائنات الحية',
    'مذاكرة المفاهيم العلمية والمصطلحات',
    'حل أنشطة كتاب العلوم وتجارب المنهج',
    'مراجعة اختبار المفهوم للوحدة الأولى',
  ],
  social_studies: [
    'مراجعة خريطة مصر التفاعلية والتضاريس',
    'مذاكرة شخصيات مصرية مؤثرة عبر التاريخ',
    'حل أسئلة المحافظات ونماذج الامتحانات',
    'مراجعة الموارد الطبيعية والبيئية في مصر',
  ],
  connect_plus: [
    'Connect Plus: Review Unit Vocabulary & Phonics',
    'Connect Plus: Grammar exercises & writing tasks',
    'Connect Plus: Practice reading comprehension',
  ],
  connect: [
    'Connect: Review English Vocabulary & Spelling',
    'Connect: Solve workbook exercises',
    'Connect: Practice speaking and dialogue',
  ],
  islamic_studies: [
    'مراجعة السور القرآنية المقررة وأحكام التلاوة',
    'حفظ ومذاكرة الأحاديث النبوية الشريفة',
    'مراجعة سيرة النبي صلى الله عليه وسلم والصحابة',
  ],
  ict: [
    'مراجعة أدوات التكنولوجيا والاتصالات الرقمية',
    'مذاكرة درس الأمان الرقمي وكلمات المرور',
    'حل تدريبات كتاب تكنولوجيا المعلومات والاتصالات',
  ],
  french: [
    'Révision du vocabulaire et dialogues',
    'Exercices de grammaire et conjugaison',
  ],
  custom: [
    'مراجعة عامة وحل تدريبات',
    'تلخيص الدرس وكتابة الملاحظات',
    'حل اختبار تقييم ذاتي',
  ],
};
