import { el, clearEl, getLanguage, t, SUBJECTS, SUBJECT_PRESET_TASKS, getSubjectInfo } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { ReminderService, getLocalizedReminderText, ReminderSound } from '../services/reminderService.js';
import { StorageService } from '../services/storage.js';

export function createRemindersModal({ initialSubjectId = 'arabic', initialDoc = null, onClose } = {}) {
  let activeTab = initialDoc ? 'create' : 'list';
  let filterMode = 'all'; // 'all' | 'active' | 'completed'

  // Create form state
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  let subjectId = initialDoc?.subject || initialSubjectId || 'arabic';
  let customSubjectName = initialDoc?.customSubjectName || '';
  let title = initialDoc ? t(`مراجعة: ${initialDoc.title}`, `Review: ${initialDoc.title}`) : '';
  let targetDate = todayStr;
  let targetTime = '17:00';
  let repeatType = 'once';
  let priority = 'medium';
  let notes = '';
  let linkedDocId = initialDoc?.id || '';
  let errorMsg = '';

  const backdrop = el('div', {
    className: 'q-modal-backdrop anim-fade-in',
    onClick: (e) => { if (e.target === backdrop) onClose?.(); },
  });

  const onUpdate = () => render();
  window.addEventListener('qalami_reminders_updated', onUpdate);

  function handleCreate() {
    if (!title.trim()) {
      errorMsg = t('يرجى كتابة عنوان أو مهمة المراجعة أولاً', 'Please enter a study task title');
      render();
      return;
    }
    const docs = StorageService.getDocuments();
    const matchedDoc = docs.find((d) => d.id === linkedDocId);
    ReminderService.addReminder({
      subjectId,
      customSubjectName: subjectId === 'custom' ? customSubjectName.trim() : undefined,
      title: title.trim(),
      targetDate,
      targetTime,
      repeatType,
      priority,
      notes: notes.trim(),
      linkedDocId: linkedDocId || undefined,
      linkedDocTitle: matchedDoc?.title,
    });
    ReminderSound.playSuccessChime();
    activeTab = 'list';
    title = '';
    notes = '';
    errorMsg = '';
    render();
  }

  function render() {
    clearEl(backdrop);
    const lang = getLanguage();
    const allReminders = ReminderService.getReminders();
    const permStatus = ReminderService.getNotificationPermissionStatus();
    const docs = StorageService.getDocuments();

    const filtered = allReminders.filter((r) => {
      if (filterMode === 'active') return r.isActive && !r.isCompleted;
      if (filterMode === 'completed') return r.isCompleted;
      return true;
    });

    let tabBody;
    if (activeTab === 'list') {
      tabBody = el('div', { className: 'flex flex-col gap-3' }, [
        el('div', { className: 'flex flex-wrap items-center justify-between gap-2' }, [
          el('div', { className: 'flex gap-1-5' }, [
            ['all', t(`الكل (${allReminders.length})`, `All (${allReminders.length})`)],
            ['active', t('النشطة', 'Active')],
            ['completed', t('المكتملة', 'Completed')],
          ].map(([id, lbl]) =>
            el('button', {
              type: 'button',
              className: `btn btn-sm ${filterMode === id ? 'btn-primary' : 'btn-outline'}`,
              onClick: () => { filterMode = id; render(); },
            }, lbl)
          )),
          el('button', {
            type: 'button',
            className: 'btn btn-soft-amber btn-sm',
            onClick: () => ReminderSound.playStudyChime(),
          }, [icon('Volume2', 14), el('span', null, t('تجربة نغمة التنبيه 🔔', 'Test Chime 🔔'))]),
        ]),
        filtered.length === 0
          ? el('div', { className: 'q-panel p-6 text-center text-muted text-sm font-bold' }, t('لا توجد تذكيرات في هذه القائمة حالياً.', 'No reminders in this list yet.'))
          : el('div', { className: 'flex flex-col gap-2' }, filtered.map((rem) => {
              const subj = getSubjectInfo(rem.subjectId);
              const localized = getLocalizedReminderText(rem, lang);
              return el('div', {
                className: 'q-panel p-3 flex items-start justify-between gap-3',
                style: { opacity: rem.isCompleted ? '0.65' : '1' },
              }, [
                el('button', {
                  type: 'button',
                  className: `btn btn-icon ${rem.isCompleted ? 'btn-emerald' : 'btn-outline'}`,
                  onClick: () => ReminderService.toggleCompleted(rem.id),
                }, icon(rem.isCompleted ? 'CheckCircle2' : 'Circle', 16)),
                el('div', { className: 'flex-1' }, [
                  el('div', { className: 'flex flex-wrap items-center gap-1-5 mb-1' }, [
                    el('span', { className: `q-badge ${subj.badgeClass}` }, rem.customSubjectName || (lang === 'ar' ? subj.nameAr : subj.nameEn)),
                    el('span', { className: 'q-badge badge-slate' }, `${rem.targetDate} • ${rem.targetTime}`),
                  ]),
                  el('div', {
                    className: 'text-sm font-black',
                    style: rem.isCompleted ? { textDecoration: 'line-through' } : undefined,
                  }, localized.title),
                  localized.notes ? el('div', { className: 'text-xs text-muted mt-1' }, localized.notes) : null,
                ]),
                el('div', { className: 'flex items-center gap-1' }, [
                  el('button', {
                    type: 'button',
                    className: `btn btn-sm ${rem.isActive ? 'btn-soft-emerald' : 'btn-outline'}`,
                    onClick: () => ReminderService.toggleActive(rem.id),
                  }, icon(rem.isActive ? 'Bell' : 'BellOff', 14)),
                  el('button', {
                    type: 'button',
                    className: 'btn btn-ghost btn-icon',
                    style: { color: '#e11d48' },
                    onClick: () => ReminderService.deleteReminder(rem.id),
                  }, icon('Trash2', 15)),
                ]),
              ]);
            })),
      ]);
    } else {
      const presets = SUBJECT_PRESET_TASKS[subjectId] || SUBJECT_PRESET_TASKS.custom || [];
      tabBody = el('div', { className: 'flex flex-col gap-3' }, [
        errorMsg ? el('div', { className: 'btn-soft-rose p-2 rounded-xl text-xs font-black' }, errorMsg) : null,
        el('div', null, [
          el('label', { className: 'q-label' }, t('اختر المادة الدراسية', 'Choose Subject')),
          el('div', { className: 'flex flex-wrap gap-1-5' }, SUBJECTS.map((s) =>
            el('button', {
              type: 'button',
              className: `btn btn-sm ${subjectId === s.id ? 'btn-primary' : 'btn-outline'}`,
              onClick: () => { subjectId = s.id; render(); },
            }, lang === 'ar' ? s.nameAr : s.nameEn)
          )),
        ]),
        presets.length > 0 ? el('div', null, [
          el('label', { className: 'q-label' }, t('مهام مقترحة سريعة:', 'Quick Suggested Tasks:')),
          el('div', { className: 'flex flex-wrap gap-1-5' }, presets.map((task) =>
            el('button', {
              type: 'button',
              className: 'btn btn-soft-amber btn-sm',
              onClick: () => { title = task; render(); },
            }, task)
          )),
        ]) : null,
        el('div', null, [
          el('label', { className: 'q-label' }, t('عنوان التذكير / المهمة *', 'Reminder Title *')),
          el('input', { type: 'text', className: 'q-input', value: title, onInput: (e) => { title = e.target.value; } }),
        ]),
        el('div', { className: 'grid-3' }, [
          el('div', null, [
            el('label', { className: 'q-label' }, t('التاريخ', 'Date')),
            el('input', { type: 'date', className: 'q-input', value: targetDate, onChange: (e) => { targetDate = e.target.value; } }),
          ]),
          el('div', null, [
            el('label', { className: 'q-label' }, t('الوقت', 'Time')),
            el('input', { type: 'time', className: 'q-input', value: targetTime, onChange: (e) => { targetTime = e.target.value; } }),
          ]),
          el('div', null, [
            el('label', { className: 'q-label' }, t('التكرار', 'Repeat')),
            el('select', { className: 'q-select', value: repeatType, onChange: (e) => { repeatType = e.target.value; } }, [
              el('option', { value: 'once', selected: repeatType === 'once' }, t('مرة واحدة', 'Once')),
              el('option', { value: 'daily', selected: repeatType === 'daily' }, t('يومياً', 'Daily')),
              el('option', { value: 'weekdays', selected: repeatType === 'weekdays' }, t('أيام الدراسة', 'Weekdays')),
            ]),
          ]),
        ]),
        el('div', { className: 'grid-2' }, [
          el('div', null, [
            el('label', { className: 'q-label' }, t('الأولوية', 'Priority')),
            el('select', { className: 'q-select', value: priority, onChange: (e) => { priority = e.target.value; } }, [
              el('option', { value: 'high', selected: priority === 'high' }, t('عاجل جداً 🔴', 'High Priority 🔴')),
              el('option', { value: 'medium', selected: priority === 'medium' }, t('متوسط 🟡', 'Medium 🟡')),
              el('option', { value: 'normal', selected: priority === 'normal' }, t('عادي 🟢', 'Normal 🟢')),
            ]),
          ]),
          el('div', null, [
            el('label', { className: 'q-label' }, t('ربط بمذكرة (اختياري)', 'Link Note (Optional)')),
            el('select', { className: 'q-select', value: linkedDocId, onChange: (e) => { linkedDocId = e.target.value; } }, [
              el('option', { value: '' }, t('بدون ربط بمذكرة', 'No linked note')),
              ...docs.map((d) => el('option', { value: d.id, selected: linkedDocId === d.id }, d.title)),
            ]),
          ]),
        ]),
        el('div', null, [
          el('label', { className: 'q-label' }, t('ملاحظات إضافية', 'Notes')),
          el('textarea', { className: 'q-textarea', rows: '2', value: notes, onInput: (e) => { notes = e.target.value; } }),
        ]),
        el('div', { className: 'flex justify-end gap-2 mt-2' }, [
          el('button', { type: 'button', className: 'btn btn-outline', onClick: () => { activeTab = 'list'; render(); } }, t('إلغاء', 'Cancel')),
          el('button', { type: 'button', className: 'btn btn-primary btn-lg', onClick: handleCreate }, [
            icon('Check', 17), el('span', null, t('حفظ التذكير ⏰', 'Save Reminder ⏰')),
          ]),
        ]),
      ]);
    }

    backdrop.appendChild(
      el('div', { className: 'q-modal-dialog modal-lg' }, [
        el('div', { className: 'q-modal-header' }, [
          el('div', { className: 'flex items-center gap-2' }, [
            el('div', { className: 'q-brand-logo' }, icon('BellRing', 18)),
            el('div', null, [
              el('h2', { className: 'text-base font-black', style: { margin: 0 } }, t('جدول المذاكرة والتنبيهات ⏰', 'Study Schedule & Reminders ⏰')),
              el('p', { className: 'text-xs text-muted', style: { margin: 0 } }, t('نظّم مواعيد مراجعتك لكل مادة مع منبه صوتي', 'Schedule subject reviews with audio alarms')),
            ]),
          ]),
          el('button', { type: 'button', className: 'btn btn-outline btn-icon', onClick: () => onClose?.() }, icon('X', 18)),
        ]),
        el('div', { className: 'q-modal-body flex flex-col gap-4' }, [
          permStatus !== 'granted' && permStatus !== 'unsupported' ? el('div', {
            className: 'q-panel p-3 flex flex-wrap items-center justify-between gap-2',
            style: { background: 'rgba(245,158,11,0.1)', borderColor: '#f59e0b' },
          }, [
            el('span', { className: 'text-xs font-black' }, t('اسمح بإشعارات المتصفح ليصلك المنبه في موعده', 'Allow browser notifications for on-time alerts')),
            el('button', {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              onClick: async () => { await ReminderService.requestNotificationPermission(); render(); },
            }, t('تفعيل الإشعارات', 'Enable')),
          ]) : null,
          el('div', { className: 'flex gap-2' }, [
            el('button', {
              type: 'button',
              className: `btn flex-1 ${activeTab === 'list' ? 'btn-primary' : 'btn-outline'}`,
              onClick: () => { activeTab = 'list'; render(); },
            }, t(`مواعيدي (${allReminders.length})`, `My Schedule (${allReminders.length})`)),
            el('button', {
              type: 'button',
              className: `btn flex-1 ${activeTab === 'create' ? 'btn-emerald' : 'btn-outline'}`,
              onClick: () => { activeTab = 'create'; render(); },
            }, [icon('Plus', 16), el('span', null, t('إضافة موعد جديد', 'Add Reminder'))]),
          ]),
          tabBody,
        ]),
      ])
    );
  }

  render();

  return {
    el: backdrop,
    destroy() {
      window.removeEventListener('qalami_reminders_updated', onUpdate);
      clearEl(backdrop);
    },
  };
}

export function createStudyAlarmModal({ reminder, onStartStudying, onSnooze, onMarkCompleted, onDismiss } = {}) {
  const lang = getLanguage();
  const subj = getSubjectInfo(reminder?.subjectId);
  const localized = getLocalizedReminderText(reminder || {}, lang);

  const backdrop = el('div', {
    className: 'q-modal-backdrop anim-fade-in',
    style: { zIndex: '130' },
  }, [
    el('div', { className: 'q-modal-dialog modal-sm', style: { border: '2px solid #f59e0b' } }, [
      el('div', {
        className: 'p-5 text-center',
        style: { background: 'linear-gradient(135deg, #f59e0b, #ea580c)', color: '#020617' },
      }, [
        el('div', {
          className: 'anim-pulse',
          style: {
            width: '3.75rem',
            height: '3.75rem',
            margin: '0 auto 0.75rem',
            borderRadius: '9999px',
            background: '#020617',
            color: '#fbbf24',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          },
        }, icon('BellRing', 28)),
        el('h2', { className: 'text-lg font-black', style: { margin: 0 } }, t('حان موعد المذاكرة الآن! ⏰', 'Time to Study Now! ⏰')),
        el('div', { className: 'text-xs font-extrabold mt-1' }, reminder?.customSubjectName || (lang === 'ar' ? subj.nameAr : subj.nameEn)),
      ]),
      el('div', { className: 'q-modal-body text-center flex flex-col gap-3' }, [
        el('div', { className: 'text-base font-black' }, localized.title),
        localized.notes ? el('p', { className: 'text-xs text-muted', style: { margin: 0 } }, localized.notes) : null,
        el('div', { className: 'flex flex-col gap-2 mt-2' }, [
          el('button', {
            type: 'button',
            className: 'btn btn-primary btn-lg w-full',
            onClick: () => onStartStudying?.(reminder),
          }, [icon('BookOpen', 18), el('span', null, t('ابدأ المذاكرة الآن 🚀', 'Start Studying Now 🚀'))]),
          el('div', { className: 'grid-2' }, [
            el('button', {
              type: 'button',
              className: 'btn btn-outline',
              onClick: () => onSnooze?.(reminder.id),
            }, [icon('Clock', 15), el('span', null, t('غفوة 5 دقائق', 'Snooze 5m'))]),
            el('button', {
              type: 'button',
              className: 'btn btn-soft-emerald',
              onClick: () => onMarkCompleted?.(reminder.id),
            }, [icon('Check', 15), el('span', null, t('تمت المذاكرة ✓', 'Completed ✓'))]),
          ]),
          el('div', { className: 'flex items-center justify-between gap-2 mt-1' }, [
            el('button', {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              onClick: () => ReminderSound.playStudyChime(),
            }, [icon('Volume2', 14), el('span', null, t('إعادة النغمة', 'Replay Tone'))]),
            el('button', {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              onClick: () => onDismiss?.(),
            }, t('إغلاق', 'Dismiss')),
          ]),
        ]),
      ]),
    ]),
  ]);

  return {
    el: backdrop,
    destroy() { clearEl(backdrop); },
  };
}

export function createQuickReminderWidget({ reminders = [], onOpenRemindersModal, onQuickToggleComplete } = {}) {
  let currentReminders = Array.isArray(reminders) ? reminders : [];
  const section = el('section', {
    className: 'q-panel p-5 mb-6',
    style: {
      background: 'linear-gradient(135deg, rgba(245,158,11,0.09), rgba(234,88,12,0.06))',
      borderColor: 'rgba(245,158,11,0.35)',
    },
  });

  function render() {
    clearEl(section);
    const lang = getLanguage();
    const activeReminders = currentReminders.filter((r) => r.isActive);

    const header = el('div', {
      className: 'flex flex-wrap items-center justify-between gap-3 mb-4 pb-3',
      style: { borderBottom: '1px solid rgba(245,158,11,0.22)' },
    }, [
      el('div', { className: 'flex items-center gap-3' }, [
        el('div', {
          className: 'q-brand-logo',
          style: { width: '2.5rem', height: '2.5rem', borderRadius: '0.9rem' },
        }, icon('Bell', 18)),
        el('div', null, [
          el('div', { className: 'flex flex-wrap items-center gap-2' }, [
            el('h3', { className: 'text-base font-black', style: { margin: 0 } }, t('تذكيرات ومواعيد المراجعة اليومية', 'Daily Study Reminders & Schedule')),
            el('span', { className: 'q-badge badge-amber' }, lang === 'en' ? `${activeReminders.length} active` : `${activeReminders.length} تنبيهات مفعلة`),
          ]),
          el('p', { className: 'text-xs text-muted mt-1', style: { margin: '0.2rem 0 0' } }, t(
            'تنبيهات صوتية وإشعارات لمواعيد مراجعة العربي، الرياضيات وباقي المواد',
            'Audio alerts & notifications for Arabic, Math, and all your study subjects'
          )),
        ]),
      ]),
      el('button', {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        onClick: () => onOpenRemindersModal?.(),
      }, [icon('Plus', 15), el('span', null, t('ضبط تنبيه مادة', 'Set Subject Alert'))]),
    ]);

    section.appendChild(header);

    if (activeReminders.length === 0) {
      section.appendChild(el('div', { className: 'flex flex-wrap items-center justify-between gap-2 text-xs text-muted' }, [
        el('span', null, t(
          'لا توجد تنبيهات مفعلة حالياً. اضغط «ضبط تنبيه مادة» لتحديد موعد مراجعة!',
          'No active reminders right now. Click "Set Subject Alert" to schedule a study session!'
        )),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          style: { color: '#d97706' },
          onClick: () => onOpenRemindersModal?.(),
        }, t('فتح جدول التنبيهات', 'Open Reminders Schedule')),
      ]));
      return;
    }

    const list = el('div', { className: 'grid-3' });
    for (const rem of activeReminders.slice(0, 3)) {
      const subj = getSubjectInfo(rem.subjectId);
      const subjName = rem.customSubjectName || (lang === 'en' ? subj.nameEn : subj.nameAr);
      const text = getLocalizedReminderText(rem, lang);

      const card = el('div', {
        className: 'q-panel p-3 flex items-center justify-between gap-2',
        style: {
          borderRadius: '1rem',
          opacity: rem.isCompleted ? '0.68' : '1',
          borderColor: rem.isCompleted ? 'rgba(16,185,129,0.5)' : 'var(--border-color)',
        },
      }, [
        el('div', { className: 'flex items-center gap-2', style: { minWidth: '0', flex: '1' } }, [
          el('button', {
            type: 'button',
            className: `btn btn-icon ${rem.isCompleted ? 'btn-emerald' : 'btn-outline'}`,
            style: { width: '1.5rem', height: '1.5rem', padding: '0', borderRadius: '0.45rem' },
            title: rem.isCompleted ? t('مكتمل', 'Completed') : t('تحديد كمكتمل', 'Mark as completed'),
            onClick: () => onQuickToggleComplete?.(rem.id),
          }, rem.isCompleted ? icon('Check', 12) : null),
          el('div', { style: { minWidth: '0', flex: '1' } }, [
            el('div', { className: 'flex items-center gap-1' }, [
              el('span', { className: `q-badge ${subj.badgeClass || 'badge-slate'}`, style: { fontSize: '0.65rem', padding: '0.1rem 0.45rem' } }, subjName),
              rem.priority === 'high' ? icon('Flame', 12) : null,
            ]),
            el('div', {
              className: 'text-xs font-bold truncate mt-1',
              style: { textDecoration: rem.isCompleted ? 'line-through' : 'none' },
            }, text.title),
          ]),
        ]),
        el('span', { className: 'q-badge badge-amber', style: { fontFamily: 'monospace' } }, [
          icon('Clock', 12),
          el('span', null, rem.targetTime || '16:00'),
        ]),
      ]);
      list.appendChild(card);
    }

    section.appendChild(list);

    if (activeReminders.length > 3) {
      section.appendChild(el('div', { className: 'text-center mt-3' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          style: { color: '#d97706' },
          onClick: () => onOpenRemindersModal?.(),
        }, lang === 'en' ? `View all alerts (${activeReminders.length})` : `عرض جميع التنبيهات (${activeReminders.length})`),
      ]));
    }
  }

  render();

  return {
    el: section,
    update(nextReminders) {
      currentReminders = Array.isArray(nextReminders) ? nextReminders : [];
      render();
    },
  };
}
