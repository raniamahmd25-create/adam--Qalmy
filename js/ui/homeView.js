import { el, clearEl, setSafeImageSrc, getLanguage, isRTL, t, SUBJECTS } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { isRealImageUrl } from '../services/firebase.js';
import { GamificationService, MistakesService } from '../services/gamificationService.js';

export function createHomeView({
  documents = [],
  onNavigateTab,
  onOpenPublishModal,
  onOpenDocument,
  onSelectSubject,
  onOpenLeaderboard,
  onOpenMistakesBank,
  onOpenHomeworkGrader,
  onOpenAiSmartQuiz,
} = {}) {
  let state = { documents };
  const container = el('div', { className: 'container-max py-6 flex flex-col gap-6 anim-fade-in' });
  const unsubGam = GamificationService.subscribe(() => render());
  const unsubMis = MistakesService.subscribe(() => render());

  function render() {
    clearEl(container);

    const lang = getLanguage();
    const docs = Array.isArray(state.documents) ? state.documents : [];
    const latestDocs = docs.slice(0, 5);

    // 1. Hero Welcome Banner
    const hero = el('section', {
      style: {
        borderRadius: '1.75rem',
        padding: '2rem 1.5rem',
        background: 'linear-gradient(135deg, #f59e0b 0%, #f97316 55%, #d97706 100%)',
        color: '#020617',
        boxShadow: 'var(--shadow-lg)',
        border: '1px solid rgba(251, 191, 36, 0.45)',
      },
    }, [
      el('div', { style: { maxWidth: '48rem' } }, [
        el('div', {
          className: 'inline-flex items-center gap-2 mb-3',
          style: {
            padding: '0.3rem 0.85rem',
            borderRadius: '9999px',
            background: 'rgba(2, 6, 23, 0.14)',
            fontSize: '0.78rem',
            fontWeight: '900',
          },
        }, [
          icon('GraduationCap', 16),
          el('span', null, t('منصة قلمي التعليمية • الصف الخامس الابتدائي', 'Qalami Educational Platform • Grade 5 Primary')),
        ]),
        el('h1', {
          style: { fontSize: 'clamp(1.45rem, 3.2vw, 2.5rem)', fontWeight: '900', lineHeight: '1.25', margin: '0 0 0.75rem' },
        }, t('مرحباً بك في بوابتك الذكية للمذاكرة والحل بالقلم 🎓', 'Welcome to Your Smart Study & Pen Solving Hub 🎓')),
        el('p', {
          style: { fontSize: '0.95rem', fontWeight: '700', opacity: '0.9', lineHeight: '1.7', margin: '0 0 1.25rem' },
        }, t(
          'كل ما يحتاجه بطل الصف الخامس في مكان واحد: مذكرات كتب وامتحانات، قلم ذكي للحل المباشر، فيديوهات Shorts سريعة، واختبارات تفاعلية مصححة ذاتياً.',
          'Everything a Grade 5 champion needs in one place: study notes & exams, smart pen for live solving, quick educational Shorts, and self-graded quizzes.'
        )),
        el('div', { className: 'flex flex-wrap items-center gap-3' }, [
          el('button', {
            type: 'button',
            className: 'btn btn-dark btn-lg',
            onClick: () => onNavigateTab?.('documents'),
          }, [
            icon('BookOpen', 18),
            el('span', null, t('تصفح المذكرات والكتب', 'Browse Notes & Books')),
            icon(isRTL() ? 'ArrowLeft' : 'ArrowRight', 16),
          ]),
          el('button', {
            type: 'button',
            className: 'btn btn-lg',
            style: { background: 'rgba(255,255,255,0.92)', color: '#020617' },
            onClick: () => onNavigateTab?.('quizzes'),
          }, [
            icon('Sparkles', 18),
            el('span', null, t('حل الاختبارات التفاعلية 📝', 'Take Interactive Quizzes 📝')),
          ]),
          el('button', {
            type: 'button',
            className: 'btn btn-lg',
            style: { background: 'rgba(255,255,255,0.28)', color: '#020617', borderColor: 'rgba(2,6,23,0.2)' },
            onClick: () => onOpenPublishModal?.(),
          }, [
            icon('Plus', 18),
            el('span', null, t('نشر جديد ✨', 'Publish New ✨')),
          ]),
        ]),
      ]),
    ]);
    container.appendChild(hero);

    // 1.5 Compact XP / Streak / Level Strip
    const gam = GamificationService.getData();
    const mistakesCount = MistakesService.getCount();
    const xpStrip = el('section', { className: 'xp-strip' }, [
      el('div', { className: 'flex items-center gap-3 flex-wrap' }, [
        el('span', { className: 'q-badge badge-amber', style: { fontSize: '0.85rem', padding: '0.35rem 0.7rem' } }, [
          icon('Zap', 15),
          el('span', null, t(`المستوى ${gam.level} • ${gam.xp} XP`, `Level ${gam.level} • ${gam.xp} XP`)),
        ]),
        el('span', { className: 'q-badge badge-rose', style: { fontSize: '0.85rem', padding: '0.35rem 0.7rem' } }, [
          icon('Flame', 15),
          el('span', null, t(`سلسلة ${gam.streak} يوم`, `${gam.streak}d Streak`)),
        ]),
        el('span', { className: 'q-badge badge-emerald', style: { fontSize: '0.85rem', padding: '0.35rem 0.7rem' } }, [
          icon('Award', 15),
          el('span', null, t(`${gam.badges.length} أوسمة`, `${gam.badges.length} Badges`)),
        ]),
      ]),
      el('div', { className: 'flex items-center gap-2 flex-wrap' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          onClick: () => onOpenLeaderboard?.('leaderboard'),
        }, [icon('Trophy', 15), el('span', null, t('المتصدرين والشهادات 🏆', 'Leaderboard & Certs 🏆'))]),
      ]),
    ]);
    container.appendChild(xpStrip);

    // 2. Main 4 Platform Hubs
    const hubs = [
      {
        tab: 'documents',
        iconName: 'BookOpen',
        badgeBg: 'rgba(245,158,11,0.16)',
        badgeColor: '#d97706',
        title: t('1. مكتبة المذكرات والكتب 📚', '1. Notes & Books Library 📚'),
        desc: t('ملازم، ملخصات، وكتب الوزارة قابلة للقراءة والحل بالقلم والطباعة A4.', 'Summaries, booklets, and textbooks ready for reading, pen solving, and A4 printing.'),
        cta: t(`${docs.length} مذكرة متاحة`, `${docs.length} notes available`),
      },
      {
        tab: 'quizzes',
        iconName: 'Sparkles',
        badgeBg: 'rgba(16,185,129,0.15)',
        badgeColor: '#059669',
        title: t('2. الاختبارات التفاعلية 📝', '2. Interactive Quizzes 📝'),
        desc: t('امتحانات إلكترونية ذاتية التصحيح مع إظهار النتيجة واحتفال الفوز فوراً.', 'Self-grading electronic exams with instant scores and celebrations.'),
        cta: t('اختبر معلوماتك الآن', 'Test your knowledge'),
      },
      {
        tab: 'shorts',
        iconName: 'Film',
        badgeBg: 'rgba(244,63,94,0.15)',
        badgeColor: '#e11d48',
        title: t('3. شورتس تعليمية سريعة 🎬', '3. Educational Shorts 🎬'),
        desc: t('مقاطع فيديو رأسية قصيرة وسريعة تشرح أهم القواعد في أقل من دقيقة.', 'Short vertical videos explaining key rules in under a minute.'),
        cta: t('شاهد وتعلم سريعاً', 'Watch & learn fast'),
      },
      {
        tab: 'lessons',
        iconName: 'Video',
        badgeBg: 'rgba(99,102,241,0.15)',
        badgeColor: '#4f46e5',
        title: t('4. الدروس والشروحات 📺', '4. Video Lessons 📺'),
        desc: t('حصص وشروحات كاملة من أفضل المعلمين مرتبة حسب وحدات المنهج.', 'Full classes and explanations organized by curriculum units.'),
        cta: t('شاهد الحصص الكاملة', 'Watch full lessons'),
      },
    ];

    const hubSection = el('section', { className: 'flex flex-col gap-3' }, [
      el('div', { className: 'flex items-center justify-between' }, [
        el('h2', { className: 'text-xl font-black flex items-center gap-2', style: { margin: 0 } }, [
          el('span', null, t('أقسام المنصة الرئيسية', 'Main Platform Sections')),
          el('span', { className: 'q-badge badge-amber' }, t('4 أركان تعليمية', '4 Learning Hubs')),
        ]),
      ]),
      el('div', { className: 'grid-docs', style: { gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))' } }, hubs.map((h) =>
        el('div', {
          className: 'q-panel semantic-card p-5 flex flex-col justify-between gap-4',
          style: { cursor: 'pointer' },
          onClick: () => onNavigateTab?.(h.tab),
        }, [
          el('div', null, [
            el('div', {
              style: {
                width: '3rem',
                height: '3rem',
                borderRadius: '1rem',
                background: h.badgeBg,
                color: h.badgeColor,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: '0.85rem',
              },
            }, icon(h.iconName, 22)),
            el('h3', { className: 'text-base font-black mb-2', style: { margin: '0 0 0.4rem' } }, h.title),
            el('p', { className: 'text-xs text-muted', style: { margin: 0, lineHeight: '1.65' } }, h.desc),
          ]),
          el('div', {
            className: 'flex items-center justify-between text-xs font-black',
            style: { color: h.badgeColor, borderTop: '1px solid var(--border-subtle)', paddingTop: '0.75rem' },
          }, [
            el('span', null, h.cta),
            icon(isRTL() ? 'ArrowLeft' : 'ArrowRight', 15),
          ]),
        ])
      )),
    ]);
    container.appendChild(hubSection);

    // 2.5 Smart Tools Strip (AI Homework Grader, Mistakes Bank, Leaderboard & Certificates)
    const smartToolsSection = el('section', { className: 'flex flex-col gap-3' }, [
      el('h2', { className: 'text-xl font-black flex items-center gap-2', style: { margin: 0, flexWrap: 'wrap' } }, [
        el('span', null, t('أدوات التفوق الذكية ✨', 'Smart Study Tools ✨')),
        el('span', { className: 'q-badge badge-indigo' }, 'Powered by OpenAI Gemini'),
      ]),
      el('div', { className: 'smart-tools-grid' }, [
        el('button', {
          type: 'button',
          className: 'q-panel semantic-card p-4 flex items-center gap-3',
          style: { textAlign: 'start', cursor: 'pointer' },
          onClick: () => onOpenAiSmartQuiz?.(),
        }, [
          el('span', { className: 'q-badge badge-indigo', style: { padding: '0.6rem' } }, icon('Brain', 20)),
          el('div', null, [
            el('div', { className: 'font-black text-sm' }, t('اختبارات ذكية • OpenAI Gemini 🧠✨', 'OpenAI Gemini Smart Quizzes 🧠✨')),
            el('div', { className: 'text-xs text-muted' }, t('توليد أسئلة مخصصة لمنهج خامسة • Powered by OpenAI Gemini', 'Custom Grade 5 quizzes • Powered by OpenAI Gemini')),
          ]),
        ]),
        el('button', {
          type: 'button',
          className: 'q-panel semantic-card p-4 flex items-center gap-3',
          style: { textAlign: 'start', cursor: 'pointer' },
          onClick: () => onOpenHomeworkGrader?.(),
        }, [
          el('span', { className: 'q-badge badge-emerald', style: { padding: '0.6rem' } }, icon('Camera', 20)),
          el('div', null, [
            el('div', { className: 'font-black text-sm' }, t('تصحيح الواجب بالكاميرا 📸', 'AI Homework Grader 📸')),
            el('div', { className: 'text-xs text-muted' }, t('صوّر كراستك للتصحيح الفوري • Powered by OpenAI Gemini', 'Snap your page • Powered by OpenAI Gemini')),
          ]),
        ]),
        el('button', {
          type: 'button',
          className: 'q-panel semantic-card p-4 flex items-center gap-3',
          style: { textAlign: 'start', cursor: 'pointer' },
          onClick: () => onOpenMistakesBank?.(),
        }, [
          el('span', { className: 'q-badge badge-rose', style: { padding: '0.6rem' } }, icon('Target', 20)),
          el('div', null, [
            el('div', { className: 'font-black text-sm' }, t(`بنك الأخطاء (${mistakesCount}) 🎯`, `Mistakes Bank (${mistakesCount}) 🎯`)),
            el('div', { className: 'text-xs text-muted' }, t('تدرب على أسئلتك الصعبة وأتقنها', 'Practice missed questions until mastered')),
          ]),
        ]),
        el('button', {
          type: 'button',
          className: 'q-panel semantic-card p-4 flex items-center gap-3',
          style: { textAlign: 'start', cursor: 'pointer' },
          onClick: () => onOpenLeaderboard?.('certificates'),
        }, [
          el('span', { className: 'q-badge badge-amber', style: { padding: '0.6rem' } }, icon('GraduationCap', 20)),
          el('div', null, [
            el('div', { className: 'font-black text-sm' }, t('شهادات التقدير والأوسمة 🎓', 'Certificates & Badges 🎓')),
            el('div', { className: 'text-xs text-muted' }, t('حمّل شهادة تفوقك باسمك PNG', 'Download your achievement certificate')),
          ]),
        ]),
      ]),
    ]);
    container.appendChild(smartToolsSection);

    // 4. Subjects Quick Grid
    const subjectsSection = el('section', { className: 'flex flex-col gap-3' }, [
      el('div', null, [
        el('h2', { className: 'text-xl font-black', style: { margin: 0 } }, t('المواد الدراسية المقررة للصف الخامس', 'Grade 5 Subjects')),
        el('p', { className: 'text-xs text-muted mt-1', style: { margin: '0.2rem 0 0' } }, t(
          'اختر المادة لتصفح كافة مذكراتها وفيديوهاتها واختباراتها مباشرة',
          'Pick a subject to browse all its notes, videos, and quizzes directly'
        )),
      ]),
      el('div', { className: 'grid-subjects' }, SUBJECTS.filter((s) => s.id !== 'custom').map((subj) =>
        el('button', {
          type: 'button',
          className: 'q-panel semantic-card p-4 flex flex-col items-center justify-center gap-2',
          style: { textAlign: 'center', cursor: 'pointer' },
          onClick: () => {
            onSelectSubject?.(subj.id);
            onNavigateTab?.('documents');
          },
        }, [
          el('div', {
            style: {
              width: '2.5rem',
              height: '2.5rem',
              borderRadius: '0.85rem',
              background: subj.bgLight || '#f59e0b',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            },
          }, icon(subj.iconName || 'BookOpen', 20)),
          el('span', { className: 'text-xs font-black truncate w-full' }, lang === 'ar' ? subj.nameAr : subj.nameEn),
        ])
      )),
    ]);
    container.appendChild(subjectsSection);

    // 5. Latest Added Notes
    if (latestDocs.length > 0) {
      const latestSection = el('section', { className: 'flex flex-col gap-3' }, [
        el('div', { className: 'flex flex-wrap items-center justify-between gap-2' }, [
          el('h2', { className: 'text-xl font-black flex items-center gap-2', style: { margin: 0 } }, [
            el('span', null, t('أحدث المذكرات المضافة', 'Latest Added Notes')),
            el('span', { className: 'q-badge badge-amber' }, t('جديد المكتبة', 'Library New')),
          ]),
          el('button', {
            type: 'button',
            className: 'btn btn-ghost btn-sm',
            style: { color: '#d97706' },
            onClick: () => onNavigateTab?.('documents'),
          }, [
            el('span', null, t(`عرض جميع المذكرات (${docs.length})`, `View All Notes (${docs.length})`)),
            icon(isRTL() ? 'ArrowLeft' : 'ArrowRight', 15),
          ]),
        ]),
        el('div', { className: 'grid-docs-compact' }, latestDocs.map((doc) => {
          const firstPage = doc.pages?.[0];
          const cover = el('figure', {
            className: 'semantic-figure doc-thumb-compact',
          });
          if (isRealImageUrl(firstPage?.imageUrl)) {
            const img = el('img', { alt: doc.title });
            setSafeImageSrc(img, firstPage.imageUrl);
            cover.appendChild(img);
          } else {
            cover.appendChild(el('div', {
              className: 'flex items-center justify-center text-muted',
              style: { width: '100%', height: '100%' },
            }, icon('BookOpen', 30)));
          }
          cover.appendChild(el('span', {
            style: {
              position: 'absolute',
              bottom: '0.4rem',
              insetInlineStart: '0.4rem',
              padding: '0.14rem 0.4rem',
              borderRadius: '0.4rem',
              background: 'rgba(2,6,23,0.75)',
              color: '#ffffff',
              fontSize: '0.6rem',
              fontWeight: '800',
            },
          }, t(`${doc.pages?.length || 1} صفحات`, `${doc.pages?.length || 1} pages`)));

          return el('article', {
            className: 'doc-card doc-card-compact',
            style: { cursor: 'pointer' },
            onClick: () => onOpenDocument?.(doc),
          }, [
            cover,
            el('div', { className: 'p-2-5 flex flex-col justify-between gap-2 flex-1' }, [
              el('div', null, [
                el('h4', { className: 'doc-card-title-compact' }, doc.title),
                el('p', { className: 'doc-card-desc-compact' }, doc.description || doc.author || ''),
              ]),
              el('div', {
                className: 'flex items-center justify-between font-black',
                style: { fontSize: '0.7rem', color: '#d97706', borderTop: '1px solid var(--border-subtle)', paddingTop: '0.4rem' },
              }, [
                el('span', null, t('فتح المذكرة 📖', 'Open Note 📖')),
                icon(isRTL() ? 'ArrowLeft' : 'ArrowRight', 13),
              ]),
            ]),
          ]);
        })),
      ]);
      container.appendChild(latestSection);
    }
  }

  render();

  return {
    el: container,
    update(nextState) {
      state = { ...state, ...nextState };
      render();
    },
    destroy() {
      unsubGam();
      unsubMis();
      clearEl(container);
    },
  };
}
