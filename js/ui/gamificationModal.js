import confetti from 'canvas-confetti';
import { el, clearEl, createAvatarEl, getLanguage, isRTL, t, getSubjectInfo } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { createBarChart, createAreaChart, createDonutChart } from '../core/charts.js';
import { auth } from '../services/firebase.js';
import { StorageService } from '../services/storage.js';
import { GamificationService, BADGE_DEFINITIONS, MistakesService, StudyProgressService } from '../services/gamificationService.js';

export function createGamificationModal({ initialTab = 'overview', onClose } = {}) {
  let activeTab = initialTab;
  let leaderboardRows = [];
  let loadingLb = false;
  let isDestroyed = false;

  const backdrop = el('div', {
    className: 'q-modal-backdrop',
    onClick: (e) => { if (e.target === backdrop) close(); },
  });
  const dialog = el('div', { className: 'q-modal-dialog modal-lg' });
  const header = el('div', { className: 'q-modal-header' });
  const body = el('div', { className: 'q-modal-body' });

  const tabsBar = el('div', { style: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' } });

  function close() {
    if (isDestroyed) return;
    destroy();
    onClose?.();
  }

  async function loadLeaderboard() {
    loadingLb = true;
    renderBody();
    leaderboardRows = await GamificationService.fetchLeaderboard();
    loadingLb = false;
    if (!isDestroyed) renderBody();
  }

  function renderHeader() {
    clearEl(header);
    const titleWrap = el('div', { style: { display: 'flex', alignItems: 'center', gap: '0.6rem' } },
      el('div', { className: 'q-badge badge-amber', style: { padding: '0.5rem' } }, icon('Trophy', 20)),
      el('div', {},
        el('h3', { style: { margin: 0, fontSize: '1.1rem', fontWeight: 800 } }, t('التفوق والأوسمة والمتصدرين 🏆', 'XP, Badges & Leaderboard 🏆')),
        el('div', { style: { fontSize: '0.78rem', color: 'var(--text-muted)' } }, t('اجمع نقاط الخبرة XP وافتح الأوسمة وشهادات التفوق', 'Earn XP, unlock badges, and climb the live ranks'))
      )
    );
    const closeBtn = el('button', {
      type: 'button',
      className: 'btn btn-ghost btn-icon',
      'aria-label': t('إغلاق', 'Close'),
      onClick: close,
    }, icon('X', 20));
    header.append(titleWrap, closeBtn);
  }

  function renderTabs() {
    clearEl(tabsBar);
    const defs = [
      { id: 'overview', label: t('نقاطي وأوسمتي 🏅', 'My XP & Badges 🏅'), iconName: 'Award' },
      { id: 'leaderboard', label: t('لوحة المتصدرين 🏆', 'Leaderboard 🏆'), iconName: 'Crown' },
      { id: 'certificates', label: t('شهادات التقدير 🎓', 'Certificates 🎓'), iconName: 'GraduationCap' },
    ];
    for (const d of defs) {
      const btn = el('button', {
        type: 'button',
        className: `btn btn-sm ${activeTab === d.id ? 'btn-primary' : 'btn-outline'}`,
        onClick: () => {
          activeTab = d.id;
          renderTabs();
          if (d.id === 'leaderboard' && leaderboardRows.length === 0) {
            void loadLeaderboard();
          } else {
            renderBody();
          }
        },
      }, icon(d.iconName, 15), el('span', {}, d.label));
      tabsBar.appendChild(btn);
    }
  }

  function renderOverview(data) {
    const xpInLevel = data.xp % 100;
    const pct = Math.min(100, Math.max(0, xpInLevel));
    const user = auth.currentUser;
    const profile = StorageService.getActiveProfile();
    const studentName = profile?.name || profile?.displayName || user?.displayName || t('طالب متميز', 'Outstanding Student');

    const topStats = el('div', { className: 'q-panel', style: { padding: '1.1rem', marginBottom: '1rem', background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.14), rgba(16, 185, 129, 0.08))' } },
      el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.85rem' } },
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '0.75rem' } },
          createAvatarEl({ photoURL: profile?.photoURL || user?.photoURL, name: studentName, sizePx: 48 }),
          el('div', {},
            el('div', { style: { fontWeight: 800, fontSize: '1.05rem' } }, studentName),
            el('div', { style: { fontSize: '0.82rem', color: 'var(--text-secondary)' } },
              t(`المستوى ${data.level} • ${data.xp} نقطة XP`, `Level ${data.level} • ${data.xp} XP`)
            )
          )
        ),
        el('div', { style: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap' } },
          el('span', { className: 'q-badge badge-amber', style: { fontSize: '0.85rem' } }, icon('Flame', 15), t(`سلسلة ${data.streak} يوم`, `${data.streak}-Day Streak`)),
          el('span', { className: 'q-badge badge-emerald', style: { fontSize: '0.85rem' } }, icon('Zap', 15), `${data.xp} XP`)
        )
      ),
      el('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', marginBottom: '0.35rem', color: 'var(--text-muted)' } },
        el('span', {}, t(`التقدم للمستوى ${data.level + 1}`, `Progress to Level ${data.level + 1}`)),
        el('span', {}, `${xpInLevel} / 100 XP`)
      ),
      el('progress', { className: 'semantic-progress', max: 100, value: pct, style: { width: '100%' } })
    );

    const kpis = el('div', { className: 'grid-3', style: { marginBottom: '1rem' } },
      el('div', { className: 'q-panel', style: { padding: '0.85rem', textAlign: 'center' } },
        el('div', { style: { fontSize: '1.35rem', fontWeight: 900, color: 'var(--accent-indigo)' } }, String(data.quizzesCompleted)),
        el('div', { style: { fontSize: '0.78rem', color: 'var(--text-muted)' } }, t('اختبارات مكتملة', 'Quizzes Completed'))
      ),
      el('div', { className: 'q-panel', style: { padding: '0.85rem', textAlign: 'center' } },
        el('div', { style: { fontSize: '1.35rem', fontWeight: 900, color: 'var(--accent-emerald)' } }, String(data.perfectScores || 0)),
        el('div', { style: { fontSize: '0.78rem', color: 'var(--text-muted)' } }, t('علامات كاملة', 'Perfect Scores'))
      ),
      el('div', { className: 'q-panel', style: { padding: '0.85rem', textAlign: 'center' } },
        el('div', { style: { fontSize: '1.35rem', fontWeight: 900, color: 'var(--accent-amber)' } }, `${data.studyMinutes} ${t('د', 'm')}`),
        el('div', { style: { fontSize: '0.78rem', color: 'var(--text-muted)' } }, t('دقائق التركيز', 'Focus Minutes'))
      )
    );

    const badgesTitle = el('h4', { style: { margin: '0 0 0.65rem 0', fontSize: '0.98rem', fontWeight: 800 } }, t('الأوسمة والإنجازات', 'Badges & Achievements'));
    const badgesGrid = el('div', { className: 'grid-2' });
    const unlockedSet = new Set(data.badges || []);

    for (const b of BADGE_DEFINITIONS) {
      const unlocked = unlockedSet.has(b.id);
      badgesGrid.appendChild(
        el('div', {
          className: 'q-panel',
          style: {
            padding: '0.85rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
            opacity: unlocked ? '1' : '0.48',
            borderColor: unlocked ? 'rgba(245, 158, 11, 0.5)' : 'var(--border-color)',
          },
        },
          el('div', { style: { fontSize: '1.75rem', lineHeight: 1 } }, b.emoji),
          el('div', { style: { minWidth: 0, flex: 1 } },
            el('div', { style: { fontWeight: 800, fontSize: '0.9rem' } }, t(b.nameAr, b.nameEn)),
            el('div', { style: { fontSize: '0.76rem', color: 'var(--text-muted)' } }, t(b.descAr, b.descEn))
          ),
          unlocked ? el('span', { className: 'q-badge badge-emerald' }, icon('Check', 13)) : null
        )
      );
    }

    return el('div', {}, topStats, kpis, badgesTitle, badgesGrid);
  }

  function renderLeaderboard() {
    const wrap = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.75rem' } });
    const topBar = el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
      el('div', { style: { fontSize: '0.85rem', color: 'var(--text-secondary)' } }, t('الترتيب المباشر لأبطال منصة قلمي حسب نقاط الخبرة', 'Live ranking of top Qalami students by XP')),
      el('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => void loadLeaderboard() }, icon('RefreshCw', 14), t('تحديث', 'Refresh'))
    );
    wrap.appendChild(topBar);

    if (loadingLb) {
      wrap.appendChild(el('div', { className: 'q-panel', style: { padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' } }, t('جاري تحميل لوحة المتصدرين...', 'Loading live leaderboard...')));
      return wrap;
    }

    if (leaderboardRows.length === 0) {
      wrap.appendChild(el('div', { className: 'q-panel', style: { padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' } },
        t('لا يوجد متصدرون مسجلون بعد — سجّل دخولك وحل اختباراً لتكون الأول في الصدارة! 🚀', 'No leaderboard entries yet — sign in and complete a quiz to claim #1!')
      ));
      return wrap;
    }

    const myUid = auth.currentUser?.uid;
    const list = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.55rem' } });
    leaderboardRows.forEach((row, idx) => {
      const rank = idx + 1;
      const isMe = myUid && row.uid === myUid;
      const medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `#${rank}`;
      list.appendChild(
        el('div', {
          className: 'q-panel',
          style: {
            padding: '0.75rem 1rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
            borderColor: isMe ? 'var(--accent-amber)' : undefined,
            background: isMe ? 'rgba(245, 158, 11, 0.1)' : undefined,
          },
        },
          el('div', { style: { fontWeight: 900, fontSize: rank <= 3 ? '1.3rem' : '0.95rem', minWidth: '2rem', textAlign: 'center' } }, medal),
          createAvatarEl({ photoURL: row.photoURL, name: row.displayName, sizePx: 38 }),
          el('div', { style: { flex: 1, minWidth: 0 } },
            el('div', { style: { fontWeight: 800, fontSize: '0.92rem' } }, row.displayName || t('طالب متميز', 'Student'), isMe ? ` (${t('أنت', 'You')})` : ''),
            el('div', { style: { fontSize: '0.75rem', color: 'var(--text-muted)' } },
              t(`المستوى ${row.level || 1} • سلسلة ${row.streak || 0} يوم`, `Level ${row.level || 1} • ${row.streak || 0}d streak`)
            )
          ),
          el('span', { className: 'q-badge badge-amber', style: { fontWeight: 800 } }, `${row.xp || 0} XP`)
        )
      );
    });
    wrap.appendChild(list);
    return wrap;
  }

  function renderCertificates(data) {
    const user = auth.currentUser;
    const profile = StorageService.getActiveProfile();
    const studentName = profile?.name || profile?.displayName || user?.displayName || t('طالب متميز', 'Outstanding Student');

    const wrap = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.85rem' } });
    const instantCard = el('div', { className: 'q-panel', style: { padding: '1rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' } },
      el('div', {},
        el('div', { style: { fontWeight: 800, fontSize: '0.96rem' } }, t('شهادة تفوق باسمك ومستواك الحالي 🎓', 'Official Achievement Certificate 🎓')),
        el('div', { style: { fontSize: '0.8rem', color: 'var(--text-muted)' } },
          t(`المستوى ${data.level} بإجمالي ${data.xp} نقطة خبرة`, `Level ${data.level} with ${data.xp} Total XP`)
        )
      ),
      el('button', {
        type: 'button',
        className: 'btn btn-emerald btn-sm',
        onClick: () => {
          GamificationService.downloadCertificatePng({
            studentName,
            title: t(`التفوق الدراسي — المستوى ${data.level}`, `Academic Excellence — Level ${data.level}`),
            scoreText: `${data.xp} XP`,
            dateStr: new Date().toISOString().slice(0, 10),
            lang: document.documentElement.lang === 'en' ? 'en' : 'ar',
          });
        },
      }, icon('Download', 16), t('تحميل الشهادة PNG', 'Download PNG Certificate'))
    );
    wrap.appendChild(instantCard);

    const certs = Array.isArray(data.certificates) ? data.certificates : [];
    if (certs.length === 0) {
      wrap.appendChild(el('div', { className: 'q-panel', style: { padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)' } },
        t('احصل على 70% فأكثر في أي اختبار لتحصل على شهادة تفوق خاصة بالاختبار!', 'Score 70% or higher on any quiz to unlock quiz-specific certificates!')
      ));
      return wrap;
    }

    for (const c of certs) {
      wrap.appendChild(
        el('div', { className: 'q-panel', style: { padding: '0.85rem 1rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' } },
          el('div', {},
            el('div', { style: { fontWeight: 800, fontSize: '0.92rem' } }, c.title || t('شهادة اختبار', 'Quiz Certificate')),
            el('div', { style: { fontSize: '0.78rem', color: 'var(--text-muted)' } }, `${c.scoreText || ''} • ${c.dateStr || ''}`)
          ),
          el('button', {
            type: 'button',
            className: 'btn btn-outline btn-sm',
            onClick: () => {
              GamificationService.downloadCertificatePng({
                studentName,
                title: c.title,
                scoreText: c.scoreText,
                dateStr: c.dateStr,
                lang: document.documentElement.lang === 'en' ? 'en' : 'ar',
              });
            },
          }, icon('Download', 15), t('تنزيل', 'Download'))
        )
      );
    }
    return wrap;
  }

  function renderBody() {
    clearEl(body);
    body.appendChild(tabsBar);
    const data = GamificationService.getData();
    if (activeTab === 'overview') body.appendChild(renderOverview(data));
    else if (activeTab === 'leaderboard') body.appendChild(renderLeaderboard());
    else body.appendChild(renderCertificates(data));
  }

  const unsub = GamificationService.subscribe(() => {
    if (!isDestroyed && activeTab === 'overview') renderBody();
  });

  renderHeader();
  renderTabs();
  renderBody();
  if (activeTab === 'leaderboard') void loadLeaderboard();

  dialog.append(header, body);
  backdrop.appendChild(dialog);

  function destroy() {
    isDestroyed = true;
    unsub();
    backdrop.remove();
  }

  return { el: backdrop, destroy };
}

export function createWeeklyProgressWidget({ onOpenFullAnalytics } = {}) {
  const section = el('section', { className: 'q-panel p-5 mb-6' });

  function render() {
    clearEl(section);
    const lang = getLanguage();
    const data = StudyProgressService.getData();
    const subjectStats = StudyProgressService.getSubjectStats();
    const localized = subjectStats.map((s) => {
      const subj = getSubjectInfo(s.subjectId);
      return {
        ...s,
        displayName: lang === 'en' && subj ? subj.nameEn : s.subjectName,
      };
    });

    const totalHours = subjectStats.reduce((acc, s) => acc + (Number(s.hours) || 0), 0);
    const goalHours = data.weeklyGoalHours || 21;
    const goalPct = Math.min(100, Math.round((totalHours / goalHours) * 100));

    const header = el('div', { className: 'flex flex-wrap items-center justify-between gap-3 mb-4' }, [
      el('div', { className: 'flex items-center gap-3' }, [
        el('div', { className: 'q-brand-logo' }, icon('BarChart3', 18)),
        el('div', null, [
          el('div', { className: 'flex flex-wrap items-center gap-2' }, [
            el('h3', { className: 'text-base font-black', style: { margin: 0 } }, t('معدل تقدم المذاكرة الأسبوعي', 'Weekly Study Progress')),
            el('span', { className: 'q-badge badge-amber' }, `${totalHours.toFixed(1)} / ${goalHours} ${t('ساعة', 'hrs')}`),
          ]),
          el('p', { className: 'text-xs text-muted mt-1', style: { margin: '0.2rem 0 0' } }, t(
            'إحصائيات تفاعلية لساعات المذاكرة لكل مادة دراسية',
            'Interactive study-hour statistics for every subject'
          )),
        ]),
      ]),
      el('button', {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        onClick: () => onOpenFullAnalytics?.(),
      }, [
        el('span', null, t('عرض التحليلات الكاملة 📊', 'View Full Analytics 📊')),
        icon(isRTL() ? 'ChevronLeft' : 'ChevronRight', 15),
      ]),
    ]);

    const bodyGrid = el('div', { className: 'grid-2', style: { alignItems: 'center' } });

    const chartBox = el('div', {
      dir: 'ltr',
      className: 'p-3 rounded-2xl border',
      style: { background: 'var(--bg-surface)' },
    }, createBarChart(
      localized.slice(0, 6).map((s) => ({
        label: s.displayName,
        value: s.hours,
        color: s.color || '#f59e0b',
      })),
      { height: 175, unitLabel: t('ساعة', 'hrs') }
    ));

    const rightCol = el('div', { className: 'flex flex-col gap-3' }, [
      el('div', { className: 'p-3 rounded-2xl border', style: { background: 'var(--bg-surface)' } }, [
        el('div', { className: 'flex items-center justify-between text-xs font-bold mb-2' }, [
          el('span', null, t('نسبة إنجاز هدف الأسبوع', 'Weekly Goal Progress')),
          el('span', { className: 'font-black', style: { color: '#d97706', fontFamily: 'monospace' } }, `${goalPct}%`),
        ]),
        el('progress', { className: 'semantic-progress', value: goalPct, max: 100 }, `${goalPct}%`),
      ]),
      el('div', { className: 'grid-2' }, localized.slice(0, 4).map((s) =>
        el('button', {
          type: 'button',
          className: 'btn btn-outline justify-between w-full',
          style: { padding: '0.55rem 0.75rem' },
          onClick: () => onOpenFullAnalytics?.(),
        }, [
          el('span', { className: 'flex items-center gap-2 truncate text-xs font-bold' }, [
            el('span', { style: { width: '0.55rem', height: '0.55rem', borderRadius: '9999px', background: s.color || '#f59e0b', flexShrink: '0' } }),
            el('span', { className: 'truncate' }, s.displayName),
          ]),
          el('span', { className: 'text-xs font-black', style: { fontFamily: 'monospace' } }, `${s.hours}${t('س', 'h')}`),
        ])
      )),
    ]);

    bodyGrid.appendChild(chartBox);
    bodyGrid.appendChild(rightCol);

    section.appendChild(header);
    section.appendChild(bodyGrid);
  }

  const onProgressUpdate = () => render();
  window.addEventListener('qalami_study_progress_updated', onProgressUpdate);
  render();

  return {
    el: section,
    update: render,
    destroy() {
      window.removeEventListener('qalami_study_progress_updated', onProgressUpdate);
      clearEl(section);
    },
  };
}

export function createStudyProgressModal({ onClose } = {}) {
  let activeTab = 'overview';
  let selectedSubjectForLog = 'arabic';
  let confirmReset = false;

  const backdrop = el('div', {
    className: 'q-modal-backdrop anim-fade-in',
    onClick: (e) => { if (e.target === backdrop) onClose?.(); },
  });

  const onUpdate = () => render();
  window.addEventListener('qalami_study_progress_updated', onUpdate);

  function render() {
    clearEl(backdrop);
    const lang = getLanguage();
    const data = StudyProgressService.getData();
    const totalHours = StudyProgressService.getTotalWeeklyHours();
    const goal = data.weeklyGoalHours || 21;
    const pct = Math.min(100, Math.round((totalHours / goal) * 100));
    const subjectStats = StudyProgressService.getSubjectStats();

    const dayChartData = (data.dailyProgress || []).map((d) => ({
      label: lang === 'ar' ? d.dayShort : String(d.dateStr || d.dayShort).toUpperCase(),
      value: Number(d.actualHours || 0),
    }));

    const subjectChartData = subjectStats.map((s) => ({
      label: lang === 'ar' ? s.subjectName : s.subjectNameEn,
      value: s.hours,
      color: s.color,
    }));

    let chartArea;
    if (activeTab === 'overview') {
      chartArea = el('div', { className: 'q-panel p-4 flex flex-col gap-3', style: { background: 'var(--bg-surface)' } }, [
        el('div', { className: 'text-sm font-black' }, t('توزيع ساعات المذاكرة على المواد 📊', 'Study Hours by Subject 📊')),
        createBarChart(subjectChartData, { height: 220, unitLabel: t('ساعة', 'hr') }),
      ]);
    } else if (activeTab === 'daily') {
      chartArea = el('div', { className: 'q-panel p-4 flex flex-col gap-3', style: { background: 'var(--bg-surface)' } }, [
        el('div', { className: 'text-sm font-black' }, t('الالتزام اليومي خلال الأسبوع 📈', 'Daily Study Consistency 📈')),
        createAreaChart(dayChartData, { height: 220, strokeColor: '#6366f1', unitLabel: t('ساعة', 'hr') }),
      ]);
    } else {
      chartArea = el('div', { className: 'q-panel p-4 grid-2 items-center', style: { background: 'var(--bg-surface)' } }, [
        createDonutChart(
          subjectStats.map((s) => ({ value: s.hours, color: s.color })),
          { size: 170, centerLabel: `${totalHours.toFixed(1)}h`, centerSub: t('المجموع', 'Total') }
        ),
        el('div', { className: 'flex flex-col gap-2' }, subjectStats.map((s) => {
          const share = totalHours > 0 ? Math.round((s.hours / totalHours) * 100) : 0;
          return el('div', { className: 'flex items-center justify-between text-xs font-bold' }, [
            el('span', { className: 'flex items-center gap-2' }, [
              el('span', { style: { width: '0.7rem', height: '0.7rem', borderRadius: '9999px', background: s.color } }),
              el('span', null, lang === 'ar' ? s.subjectName : s.subjectNameEn),
            ]),
            el('span', { className: 'font-black' }, `${s.hours}h (${share}%)`),
          ]);
        })),
      ]);
    }

    backdrop.appendChild(
      el('div', { className: 'q-modal-dialog modal-xl' }, [
        el('div', { className: 'q-modal-header' }, [
          el('div', { className: 'flex items-center gap-2' }, [
            el('div', { className: 'q-brand-logo' }, icon('BarChart3', 18)),
            el('div', null, [
              el('h2', { className: 'text-base font-black', style: { margin: 0 } }, t('تحليل التقدم والإنجاز الأسبوعي 📊', 'Weekly Study Analytics 📊')),
              el('p', { className: 'text-xs text-muted', style: { margin: 0 } }, t('تابع ساعات مذاكرتك وإنجازك حسب كل مادة', 'Track study hours and progress per subject')),
            ]),
          ]),
          el('button', { type: 'button', className: 'btn btn-outline btn-icon', onClick: () => onClose?.() }, icon('X', 18)),
        ]),
        el('div', { className: 'q-modal-body flex flex-col gap-4' }, [
          el('div', { className: 'grid-subjects' }, [
            el('div', { className: 'q-panel p-3' }, [
              el('div', { className: 'text-xs text-muted font-bold' }, t('ساعات الأسبوع', 'Weekly Hours')),
              el('div', { className: 'text-xl font-black mt-1', style: { color: '#d97706' } }, `${totalHours.toFixed(1)}h`),
            ]),
            el('div', { className: 'q-panel p-3' }, [
              el('div', { className: 'text-xs text-muted font-bold' }, t('نسبة الهدف', 'Goal Progress')),
              el('div', { className: 'text-xl font-black mt-1', style: { color: '#10b981' } }, `${pct}%`),
            ]),
            el('div', { className: 'q-panel p-3' }, [
              el('div', { className: 'text-xs text-muted font-bold' }, t('الهدف الأسبوعي', 'Weekly Goal')),
              el('div', { className: 'text-xl font-black mt-1', style: { color: '#6366f1' } }, `${goal}h`),
            ]),
            el('div', { className: 'q-panel p-3' }, [
              el('div', { className: 'text-xs text-muted font-bold' }, t('المادة الأولى', 'Top Subject')),
              el('div', { className: 'text-sm font-black mt-1 truncate' }, subjectStats[0] ? (lang === 'ar' ? subjectStats[0].subjectName : subjectStats[0].subjectNameEn) : '-'),
            ]),
          ]),

          el('div', { className: 'flex flex-wrap gap-2' }, [
            ['overview', t('المواد 📊', 'Subjects 📊'), 'BarChart3'],
            ['daily', t('الأداء اليومي 📈', 'Daily Trend 📈'), 'TrendingUp'],
            ['subjects', t('النسب المئوية 🍩', 'Breakdown 🍩'), 'PieChart'],
          ].map(([id, lbl, ic]) =>
            el('button', {
              type: 'button',
              className: `btn btn-sm ${activeTab === id ? 'btn-primary' : 'btn-outline'}`,
              onClick: () => { activeTab = id; render(); },
            }, [icon(ic, 14), el('span', null, lbl)])
          )),

          chartArea,

          el('div', { className: 'q-panel p-4 flex flex-wrap items-center justify-between gap-3' }, [
            el('div', { className: 'flex items-center gap-2' }, [
              icon('Target', 16),
              el('span', { className: 'text-xs font-black' }, t('تسجيل جلسة مذاكرة جديدة:', 'Log Study Session:')),
              el('select', {
                className: 'q-select',
                style: { width: 'auto' },
                value: selectedSubjectForLog,
                onChange: (e) => { selectedSubjectForLog = e.target.value; },
              }, subjectStats.map((s) => el('option', { value: s.subjectId, selected: selectedSubjectForLog === s.subjectId }, lang === 'ar' ? s.subjectName : s.subjectNameEn))),
            ]),
            el('div', { className: 'flex flex-wrap items-center gap-1-5' }, [
              [15, '+15m'], [30, '+30m'], [45, '+45m'], [60, '+1h'],
            ].map(([mins, lbl]) =>
              el('button', {
                type: 'button',
                className: 'btn btn-soft-emerald btn-sm',
                onClick: () => { StudyProgressService.logStudyTime(selectedSubjectForLog, mins); },
              }, lbl)
            )),
            el('button', {
              type: 'button',
              className: `btn btn-sm ${confirmReset ? 'btn-rose' : 'btn-outline'}`,
              onClick: () => {
                if (!confirmReset) { confirmReset = true; render(); return; }
                StudyProgressService.resetToDefaults();
                confirmReset = false;
                render();
              },
            }, [icon('RotateCcw', 14), el('span', null, confirmReset ? t('تأكيد التصفير؟', 'Confirm Reset?') : t('إعادة ضبط', 'Reset'))]),
          ]),
        ]),
      ])
    );
  }

  render();

  return {
    el: backdrop,
    destroy() {
      window.removeEventListener('qalami_study_progress_updated', onUpdate);
      clearEl(backdrop);
    },
  };
}

export function createMistakesBankModal({ onClose } = {}) {
  let isDestroyed = false;
  let practiceMode = false;
  let practiceIdx = 0;
  let practiceList = [];
  let selectedOpt = null;
  let answeredCorrectly = false;
  let masteredThisRun = 0;
  const aiExplanations = new Map();
  const loadingExplainIds = new Set();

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
        el('div', { className: 'q-badge badge-rose', style: { padding: '0.5rem' } }, icon('Target', 20)),
        el('div', {},
          el('h3', { style: { margin: 0, fontSize: '1.08rem', fontWeight: 800 } }, t('بنك الأخطاء للمراجعة الذكية 🎯', 'Smart Mistakes Bank 🎯')),
          el('div', { style: { fontSize: '0.78rem', color: 'var(--text-muted)' } }, t('الأسئلة التي أخطأت فيها محفوظة هنا لتتدرب عليها حتى تتقنها', 'Missed questions are saved here until you master them'))
        )
      ),
      el('button', { type: 'button', className: 'btn btn-ghost btn-icon', onClick: close }, icon('X', 20))
    );
  }

  async function explainMistakeWithGemini(m) {
    if (!m?.id || loadingExplainIds.has(m.id)) return;
    loadingExplainIds.add(m.id);
    renderBody();
    const subj = getSubjectInfo(m.subject);
    const rightAns = (m.options || [])[m.correctIndex] || '';
    const prompt = getLanguage() === 'en'
      ? `Explain simply to a student why "${rightAns}" is the correct answer for this question: "${m.questionText}". Give a short memorable tip.`
      : `اشرح للطالب بأسلوب مبسط ومشجع لماذا الإجابة الصحيحة للسؤال التالي هي "${rightAns}" خطوة بخطوة: "${m.questionText}"`;
    try {
      const res = await fetch('/api/ai-tutor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: prompt,
          subjectName: t(subj.nameAr, subj.nameEn),
          docTitle: m.quizTitle || t('بنك الأخطاء', 'Mistakes Bank'),
          mode: 'chat',
          language: getLanguage(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t('تعذر الاتصال بالمعلم الذكي.', 'AI Tutor error'));
      aiExplanations.set(m.id, data?.reply || t('تم الشرح بنجاح.', 'Explained.'));
    } catch (err) {
      aiExplanations.set(m.id, err?.message || t('تعذر جلب الشرح من OpenAI Gemini الآن.', 'Could not fetch OpenAI Gemini explanation right now.'));
    } finally {
      loadingExplainIds.delete(m.id);
      if (!isDestroyed) renderBody();
    }
  }

  function startPractice() {
    practiceList = MistakesService.getMistakes();
    if (practiceList.length === 0) return;
    practiceMode = true;
    practiceIdx = 0;
    selectedOpt = null;
    answeredCorrectly = false;
    masteredThisRun = 0;
    renderBody();
  }

  function renderPractice() {
    const q = practiceList[practiceIdx];
    if (!q) {
      return el('div', { className: 'q-panel', style: { padding: '2rem', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.9rem' } },
        el('div', { style: { fontSize: '2.4rem' } }, '🎉'),
        el('div', { style: { fontWeight: 900, fontSize: '1.1rem' } }, t(`أنهيت جلسة المراجعة! أتقنت ${masteredThisRun} سؤال`, `Practice Finished! Mastered ${masteredThisRun} questions`)),
        el('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => { practiceMode = false; renderBody(); } }, t('العودة لبنك الأخطاء', 'Back to Mistakes Bank'))
      );
    }

    const subj = getSubjectInfo(q.subject);
    const wrap = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.9rem' } },
      el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' } },
        el('span', { className: `q-badge ${subj.badgeClass}` }, t(subj.nameAr, subj.nameEn)),
        el('span', { className: 'q-badge badge-indigo' }, `${practiceIdx + 1} / ${practiceList.length}`),
        el('button', { type: 'button', className: 'btn btn-outline btn-xs', onClick: () => { practiceMode = false; renderBody(); } }, t('إنهاء التدريب', 'Exit Practice'))
      ),
      el('div', { className: 'q-panel', style: { padding: '1.1rem', fontWeight: 800, fontSize: '1.02rem', lineHeight: 1.6 } }, q.questionText)
    );

    const optsWrap = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.55rem' } });
    (q.options || []).forEach((optText, idx) => {
      const isSelected = selectedOpt === idx;
      const isRight = idx === q.correctIndex;
      let cls = 'btn-outline';
      if (selectedOpt !== null) {
        if (isRight) cls = 'btn-emerald';
        else if (isSelected) cls = 'btn-rose';
      }
      optsWrap.appendChild(
        el('button', {
          type: 'button',
          className: `btn ${cls}`,
          style: { justifyContent: 'flex-start', textAlign: 'start', width: '100%', padding: '0.8rem 1rem' },
          disabled: selectedOpt !== null,
          onClick: () => {
            selectedOpt = idx;
            answeredCorrectly = idx === q.correctIndex;
            if (answeredCorrectly) {
              masteredThisRun += 1;
              MistakesService.markMastered(q.id);
              GamificationService.awardXp(15);
              try { confetti({ particleCount: 30, spread: 45, origin: { y: 0.7 } }); } catch {}
            }
            renderBody();
          },
        }, `${String.fromCharCode(65 + idx)}. ${optText}`)
      );
    });
    wrap.appendChild(optsWrap);

    if (selectedOpt !== null) {
      const deepExp = aiExplanations.get(q.id);
      const isLoadingExp = loadingExplainIds.has(q.id);
      wrap.appendChild(
        el('div', { className: 'q-panel', style: { padding: '0.85rem 1rem', borderColor: answeredCorrectly ? 'var(--accent-emerald)' : 'var(--accent-amber)' } },
          el('div', { style: { fontWeight: 800, marginBottom: '0.25rem', color: answeredCorrectly ? 'var(--accent-emerald)' : 'var(--accent-rose)' } },
            answeredCorrectly ? t('ممتاز! تم إتقان هذا السؤال وحذفه من بنك الأخطاء ✅ (+15 XP)', 'Great! Mastered and cleared from your Mistakes Bank ✅ (+15 XP)') : t('حاول تذكر الإجابة الصحيحة وسنبقي السؤال للمراجعة القادمة', 'Review the right answer — kept in your bank for next practice')
          ),
          q.explanation ? el('div', { style: { fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.45rem' } }, q.explanation) : null,
          deepExp
            ? el('div', { style: { fontSize: '0.84rem', background: 'rgba(139,92,246,0.08)', padding: '0.6rem 0.75rem', borderRadius: '0.65rem', lineHeight: 1.6, marginTop: '0.35rem', whiteSpace: 'pre-wrap' } }, `🧠 ${deepExp}`)
            : el('button', {
                type: 'button',
                className: 'btn btn-soft-purple btn-xs',
                disabled: isLoadingExp,
                onClick: () => void explainMistakeWithGemini(q),
              }, icon(isLoadingExp ? 'Loader2' : 'Brain', 13, { className: isLoadingExp ? 'animate-spin' : '' }), isLoadingExp ? t('المعلم الذكي يشرح...', 'Explaining...') : t('اشرح عبر OpenAI Gemini 🧠', 'Explain with OpenAI Gemini 🧠'))
        )
      );
      wrap.appendChild(
        el('button', {
          type: 'button',
          className: 'btn btn-primary',
          onClick: () => {
            practiceIdx += 1;
            selectedOpt = null;
            answeredCorrectly = false;
            renderBody();
          },
        }, practiceIdx + 1 < practiceList.length ? t('السؤال التالي', 'Next Question') : t('إنهاء الجلسة', 'Finish Session'))
      );
    }

    return wrap;
  }

  function renderBody() {
    clearEl(body);
    if (practiceMode) {
      body.appendChild(renderPractice());
      return;
    }

    const mistakes = MistakesService.getMistakes();
    if (mistakes.length === 0) {
      body.appendChild(
        el('div', { className: 'q-panel', style: { padding: '2.5rem 1rem', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.75rem' } },
          el('div', { style: { fontSize: '2.5rem' } }, '🌟'),
          el('div', { style: { fontWeight: 800, fontSize: '1.05rem' } }, t('بنك الأخطاء فارغ تماماً!', 'Your Mistakes Bank is empty!')),
          el('div', { style: { fontSize: '0.84rem', color: 'var(--text-muted)', maxWidth: '420px' } }, t('أي سؤال تخطئ فيه في الاختبارات التفاعلية أو اختبارات المعلم الذكي يُحفظ هنا تلقائياً لتراجعه.', 'Any missed question from Quizzes or AI Tutor tests is saved here automatically.'))
        )
      );
      return;
    }

    const actions = el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem', marginBottom: '0.9rem' } },
      el('span', { className: 'q-badge badge-rose' }, t(`${mistakes.length} سؤال للمراجعة`, `${mistakes.length} Questions to Review`)),
      el('div', { style: { display: 'flex', gap: '0.5rem' } },
        el('button', { type: 'button', className: 'btn btn-emerald btn-sm', onClick: startPractice }, icon('Play', 15), t('ابدأ جلسة إتقان الأخطاء', 'Start Mastery Practice')),
        el('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => { MistakesService.clearAll(); renderBody(); } }, icon('Trash2', 14), t('مسح الكل', 'Clear All'))
      )
    );
    body.appendChild(actions);

    const list = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.65rem' } });
    for (const m of mistakes) {
      const subj = getSubjectInfo(m.subject);
      const deepExp = aiExplanations.get(m.id);
      const isLoadingExp = loadingExplainIds.has(m.id);
      list.appendChild(
        el('div', { className: 'q-panel', style: { padding: '0.9rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' } },
          el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' } },
            el('div', { style: { display: 'flex', gap: '0.45rem', alignItems: 'center', flexWrap: 'wrap' } },
              el('span', { className: `q-badge ${subj.badgeClass}` }, t(subj.nameAr, subj.nameEn)),
              m.quizTitle ? el('span', { style: { fontSize: '0.75rem', color: 'var(--text-muted)' } }, m.quizTitle) : null
            ),
            el('div', { style: { display: 'flex', gap: '0.4rem', flexWrap: 'wrap' } },
              el('button', {
                type: 'button',
                className: 'btn btn-soft-purple btn-xs',
                disabled: isLoadingExp,
                onClick: () => void explainMistakeWithGemini(m),
              }, icon(isLoadingExp ? 'Loader2' : 'Brain', 13, { className: isLoadingExp ? 'animate-spin' : '' }), isLoadingExp ? t('جاري الشرح...', 'Explaining...') : t('اشرح عبر OpenAI Gemini 🧠', 'Explain with OpenAI Gemini 🧠')),
              el('button', {
                type: 'button',
                className: 'btn btn-ghost btn-xs',
                onClick: () => { MistakesService.markMastered(m.id); renderBody(); },
              }, icon('Check', 14), t('تم الإتقان', 'Mark Mastered'))
            )
          ),
          el('div', { style: { fontWeight: 800, fontSize: '0.93rem' } }, m.questionText),
          el('div', { style: { fontSize: '0.82rem', color: 'var(--accent-emerald)', fontWeight: 700 } },
            `${t('الإجابة الصحيحة', 'Correct Answer')}: ${(m.options || [])[m.correctIndex] || ''}`
          ),
          m.explanation ? el('div', { style: { fontSize: '0.79rem', color: 'var(--text-muted)' } }, m.explanation) : null,
          deepExp ? el('div', { style: { fontSize: '0.82rem', background: 'rgba(139,92,246,0.08)', padding: '0.6rem 0.75rem', borderRadius: '0.65rem', lineHeight: 1.6, whiteSpace: 'pre-wrap' } }, `🧠 ${deepExp}`) : null
        )
      );
    }
    body.appendChild(list);
  }

  const unsub = MistakesService.subscribe(() => {
    if (!isDestroyed && !practiceMode) renderBody();
  });

  renderHeader();
  renderBody();
  dialog.append(header, body);
  backdrop.appendChild(dialog);

  function destroy() {
    isDestroyed = true;
    unsub();
    backdrop.remove();
  }

  return { el: backdrop, destroy };
}
