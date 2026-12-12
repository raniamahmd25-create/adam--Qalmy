import { el, clearEl, setSafeImageSrc, isRTL, t } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { isRealImageUrl } from '../services/firebase.js';

export function createNavbar({
  onOpenPublishModal,
  onOpenPeopleSearch,
  onOpenSubscriptions,
  onOpenFavorites,
  onOpenMyProfile,
  onOpenAuth,
  onSignOut,
  onNavigateHome,
  onOpenSiteSettings,
  onOpenAdminPanel,
  onOpenLeaderboard,
  onOpenMistakesBank,
  onOpenHomeworkGrader,
  onOpenAiSmartQuiz,
}) {
  let state = {
    currentUser: null,
    activeProfile: null,
    unreadNotificationsCount: 0,
    subscribedCount: 0,
    favoritesCount: 0,
    isMenuOpen: false,
  };

  const wrapper = el('div', { className: 'no-print' });

  function handleMenuAction(fn) {
    state.isMenuOpen = false;
    render();
    fn?.();
  }

  function renderAvatar(photoUrl, name, sizePx, borderCss) {
    const initial = Array.from(name || 'Q')[0]?.toUpperCase() || 'Q';
    if (isRealImageUrl(photoUrl)) {
      const img = el('img', {
        alt: name,
        referrerPolicy: 'no-referrer',
        style: {
          width: `${sizePx}px`,
          height: `${sizePx}px`,
          borderRadius: '0.65rem',
          objectFit: 'cover',
          border: borderCss,
          flexShrink: '0',
        },
      });
      setSafeImageSrc(img, photoUrl);
      return img;
    }
    return el('span', {
      style: {
        width: `${sizePx}px`,
        height: `${sizePx}px`,
        borderRadius: '0.65rem',
        background: 'linear-gradient(135deg, #f59e0b, #ea580c)',
        color: '#020617',
        fontWeight: '900',
        fontSize: '0.8rem',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: '0',
      },
    }, initial);
  }

  function render() {
    clearEl(wrapper);
    const { currentUser, activeProfile, unreadNotificationsCount, subscribedCount, favoritesCount, isMenuOpen } = state;

    const resolvedName = currentUser
      ? (activeProfile?.id === currentUser.uid && activeProfile?.name ? activeProfile.name : '') ||
        currentUser.displayName ||
        (currentUser.email ? currentUser.email.split('@')[0] : '') ||
        t('طالب متميز', 'Student')
      : '';

    const resolvedPhoto = currentUser
      ? (activeProfile?.id === currentUser.uid && isRealImageUrl(activeProfile?.photoURL)
          ? activeProfile.photoURL
          : '') || (isRealImageUrl(currentUser.photoURL || '') ? currentUser.photoURL : '')
      : '';

    const header = el('header', { className: 'q-navbar no-print' });
    const inner = el('div', { className: 'container-max q-navbar-inner' });

    const brand = el('button', {
      type: 'button',
      className: 'q-brand',
      title: t('العودة للصفحة الرئيسية', 'Back to Home'),
      onClick: () => onNavigateHome?.(),
    }, [
      el('div', { className: 'q-brand-logo' }, icon('PenTool', 18)),
      el('div', null, [
        el('div', { className: 'flex items-center gap-1-5' }, [
          el('span', { className: 'q-brand-title', style: { color: '#f59e0b' } }, t('قلمي', 'Qalami')),
          el('span', { className: 'q-badge badge-amber', style: { fontSize: '0.65rem', padding: '0.1rem 0.45rem' } }, [
            icon('GraduationCap', 12),
            el('span', null, t('5 ابتدائي', 'Grade 5')),
          ]),
        ]),
        el('div', { className: 'q-brand-sub hide-xs' }, t('مكتبة المذكرات والفيديوهات الذكية', 'Smart Study Notes & Video Library')),
      ]),
    ]);

    const actions = el('div', { className: 'q-nav-actions' });

    if (currentUser) {
      actions.appendChild(el('button', {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        style: { padding: '0.28rem 0.55rem', maxWidth: '12rem' },
        title: currentUser.email || resolvedName,
        onClick: () => onOpenMyProfile?.(),
      }, [
        renderAvatar(resolvedPhoto, resolvedName, 26, '1.5px solid #f59e0b'),
        el('span', { className: 'hide-xs truncate text-xs font-black' }, resolvedName),
      ]));
    } else if (onOpenAuth) {
      actions.appendChild(el('button', {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        onClick: () => onOpenAuth(),
      }, [icon('LogIn', 15), el('span', null, t('دخول', 'Sign In'))]));
    }

    const menuBtnChildren = [
      icon('Menu', 16),
      el('span', null, t('القائمة', 'Menu')),
    ];
    if (unreadNotificationsCount > 0) {
      menuBtnChildren.push(el('span', {
        className: 'anim-pulse',
        style: { width: '0.5rem', height: '0.5rem', borderRadius: '9999px', background: '#e11d48' },
      }));
    }

    actions.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-primary btn-sm',
      onClick: () => {
        state.isMenuOpen = true;
        render();
      },
    }, menuBtnChildren));

    inner.appendChild(brand);
    inner.appendChild(actions);
    header.appendChild(inner);
    wrapper.appendChild(header);

    // Slide-out drawer when open
    if (isMenuOpen) {
      const backdrop = el('div', {
        style: {
          position: 'fixed',
          inset: '0',
          zIndex: '70',
          background: 'rgba(2, 6, 23, 0.68)',
          backdropFilter: 'blur(6px)',
        },
        onClick: () => {
          state.isMenuOpen = false;
          render();
        },
      });

      const rtl = isRTL();
      const drawer = el('aside', {
        role: 'dialog',
        'aria-label': t('القائمة الجانبية للأدوات', 'Tools Sidebar Menu'),
        style: {
          position: 'fixed',
          top: '0',
          bottom: '0',
          [rtl ? 'right' : 'left']: '0',
          zIndex: '75',
          width: 'min(88vw, 20.5rem)',
          background: 'var(--bg-card)',
          borderInlineEnd: '1px solid var(--border-color)',
          boxShadow: 'var(--shadow-xl)',
          display: 'flex',
          flexDirection: 'column',
        },
      });

      const drawerHeader = el('div', {
        style: {
          padding: '1rem',
          background: 'linear-gradient(135deg, #f59e0b, #ea580c)',
          color: '#020617',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.5rem',
        },
      }, [
        el('div', { className: 'flex items-center gap-2', style: { minWidth: '0', flex: '1' } }, [
          currentUser
            ? renderAvatar(resolvedPhoto, resolvedName, 36, '2px solid rgba(255,255,255,0.8)')
            : el('div', { className: 'q-brand-logo', style: { background: '#020617', color: '#fbbf24' } }, icon('PenTool', 16)),
          el('div', { style: { minWidth: '0' } }, [
            el('div', { className: 'font-black text-sm truncate' }, currentUser ? resolvedName : t('قائمة منصة قلمي', 'Qalami Menu')),
            el('div', { className: 'text-xs font-bold truncate', style: { opacity: '0.8' } }, currentUser?.email || t('الصف الخامس الابتدائي', 'Grade 5 Primary')),
          ]),
        ]),
        el('button', {
          type: 'button',
          className: 'btn btn-icon',
          style: { background: 'rgba(0,0,0,0.12)', color: '#020617' },
          onClick: () => {
            state.isMenuOpen = false;
            render();
          },
        }, icon('X', 18)),
      ]);

      const drawerBody = el('div', { className: 'p-4 flex flex-col gap-3', style: { flex: '1', overflowY: 'auto' } });

      if (!currentUser && onOpenAuth) {
        drawerBody.appendChild(el('button', {
          type: 'button',
          className: 'btn btn-indigo w-full',
          onClick: () => handleMenuAction(onOpenAuth),
        }, [icon('LogIn', 16), el('span', null, t('تسجيل الدخول بحسابك أو Google', 'Sign In with Email or Google'))]));
      }

      drawerBody.appendChild(el('button', {
        type: 'button',
        className: 'btn btn-primary w-full',
        onClick: () => handleMenuAction(onOpenPublishModal),
      }, [icon('Plus', 16), el('span', null, t('نشر (مذكرة / درس / اختبار / منشور) ✨', 'Publish ✨'))]));

      if (onOpenFavorites) {
        drawerBody.appendChild(el('button', {
          type: 'button',
          className: 'btn btn-soft-amber w-full justify-between',
          onClick: () => handleMenuAction(onOpenFavorites),
        }, [
          el('span', { className: 'flex items-center gap-2' }, [icon('Star', 16), el('span', null, t('مفضلاتي ⭐', 'My Favorites ⭐'))]),
          favoritesCount > 0 ? el('span', { className: 'q-badge badge-amber' }, String(favoritesCount)) : null,
        ]));
      }

      if (onOpenSubscriptions) {
        drawerBody.appendChild(el('button', {
          type: 'button',
          className: 'btn btn-soft-amber w-full justify-between',
          onClick: () => handleMenuAction(onOpenSubscriptions),
        }, [
          el('span', { className: 'flex items-center gap-2' }, [icon('Heart', 16), el('span', null, t('اشتراكاتي ❤️', 'My Subscriptions ❤️'))]),
          subscribedCount > 0 ? el('span', { className: 'q-badge badge-amber' }, String(subscribedCount)) : null,
        ]));
      }

      if (currentUser && onOpenMyProfile) {
        drawerBody.appendChild(el('button', {
          type: 'button',
          className: 'btn btn-outline w-full',
          onClick: () => handleMenuAction(onOpenMyProfile),
        }, [icon('UserCheck', 16), el('span', null, t('صفحتي الشخصية 👤', 'My Profile 👤'))]));
      }

      if (onOpenPeopleSearch) {
        drawerBody.appendChild(el('button', {
          type: 'button',
          className: 'btn btn-outline w-full',
          onClick: () => handleMenuAction(onOpenPeopleSearch),
        }, [icon('Users', 16), el('span', null, t('صفحات الناس والمعلمين 👥', 'People Pages 👥'))]));
      }

      if (onOpenLeaderboard) {
        drawerBody.appendChild(el('button', {
          type: 'button',
          className: 'btn btn-soft-amber w-full',
          onClick: () => handleMenuAction(onOpenLeaderboard),
        }, [icon('Trophy', 16), el('span', null, t('لوحة المتصدرين والأوسمة 🏆', 'Leaderboard & Badges 🏆'))]));
      }

      if (onOpenMistakesBank) {
        drawerBody.appendChild(el('button', {
          type: 'button',
          className: 'btn btn-soft-rose w-full',
          onClick: () => handleMenuAction(onOpenMistakesBank),
        }, [icon('Target', 16), el('span', null, t('بنك الأخطاء 🎯', 'Mistakes Bank 🎯'))]));
      }

      if (onOpenAiSmartQuiz) {
        drawerBody.appendChild(el('button', {
          type: 'button',
          className: 'btn btn-indigo w-full',
          onClick: () => handleMenuAction(onOpenAiSmartQuiz),
        }, [icon('Brain', 16), el('span', null, t('اختبارات ذكية • OpenAI Gemini 🧠✨', 'AI Smart Quizzes • OpenAI Gemini 🧠✨'))]));
      }

      if (onOpenHomeworkGrader) {
        drawerBody.appendChild(el('button', {
          type: 'button',
          className: 'btn btn-soft-emerald w-full',
          onClick: () => handleMenuAction(onOpenHomeworkGrader),
        }, [icon('Camera', 16), el('span', null, t('تصحيح الواجب • OpenAI Gemini 📸', 'AI Homework Grader • OpenAI Gemini 📸'))]));
      }

      if (onOpenSiteSettings) {
        const settingsBtn = el('button', {
          type: 'button',
          className: 'btn btn-dark w-full justify-between',
          onClick: () => handleMenuAction(onOpenSiteSettings),
        }, [
          el('span', { className: 'flex items-center gap-2' }, [icon('Settings', 16), el('span', null, t('إعدادات الموقع ⚙️', 'Site Settings ⚙️'))]),
          unreadNotificationsCount > 0 ? el('span', { className: 'q-badge badge-rose' }, String(unreadNotificationsCount)) : null,
        ]);
        drawerBody.appendChild(settingsBtn);
      }

      if (onOpenAdminPanel) {
        drawerBody.appendChild(el('button', {
          type: 'button',
          className: 'btn btn-rose w-full',
          onClick: () => handleMenuAction(onOpenAdminPanel),
        }, [icon('ShieldAlert', 16), el('span', null, 'لوحة الأدمن')]));
      }

      if (currentUser && onSignOut) {
        drawerBody.appendChild(el('button', {
          type: 'button',
          className: 'btn btn-soft-rose w-full',
          onClick: () => handleMenuAction(onSignOut),
        }, [icon('LogOut', 16), el('span', null, t('تسجيل الخروج', 'Sign Out'))]));
      }

      drawer.appendChild(drawerHeader);
      drawer.appendChild(drawerBody);
      wrapper.appendChild(backdrop);
      wrapper.appendChild(drawer);
    }
  }

  render();

  return {
    el: wrapper,
    update(nextState) {
      state = { ...state, ...nextState };
      render();
    },
  };
}

export function createBottomTabBar({ onTabChange, onOpenMyProfile }) {
  let state = {
    activeTab: 'home',
    shortsCount: 0,
    lessonsCount: 0,
    isMyProfileOpen: false,
    userPhotoURL: '',
    userName: '',
  };

  const nav = el('nav', {
    className: 'q-bottom-bar no-print',
    'aria-label': t('التنقل الرئيسي السفلي للموقع', 'Main Bottom Navigation'),
  });

  function render() {
    clearEl(nav);
    const grid = el('div', { className: 'q-bottom-bar-grid' });

    const tabs = [
      { id: 'home', iconName: 'Home', label: t('الرئيسية 🏠', 'Home 🏠'), count: 0 },
      { id: 'documents', iconName: 'BookOpen', label: t('المذكرات 📚', 'Notes 📚'), count: 0 },
      { id: 'quizzes', iconName: 'Sparkles', label: t('أسئلة 📝', 'Quizzes 📝'), count: 0 },
      { id: 'lessons', iconName: 'Video', label: t('دروس 📺', 'Lessons 📺'), count: state.lessonsCount > 0 ? state.lessonsCount : 1 },
      { id: 'shorts', iconName: 'Film', label: 'Shorts 🎬', count: state.shortsCount > 0 ? state.shortsCount : 1 },
      { id: 'profile', iconName: 'User', label: t('صفحتي', 'Profile'), count: 0, isProfile: true },
    ];

    for (const tab of tabs) {
      const isActive = tab.isProfile
        ? (state.isMyProfileOpen || state.activeTab === 'profile')
        : (!state.isMyProfileOpen && state.activeTab === tab.id);

      let tabIcon;
      if (tab.isProfile && isRealImageUrl(state.userPhotoURL)) {
        tabIcon = el('img', {
          alt: state.userName || t('صفحتي الشخصية', 'My Profile'),
          referrerPolicy: 'no-referrer',
          style: {
            width: '18px',
            height: '18px',
            borderRadius: '9999px',
            objectFit: 'cover',
            border: isActive ? '2px solid #0284c7' : '1.5px solid #f59e0b',
          },
        });
        setSafeImageSrc(tabIcon, state.userPhotoURL);
      } else {
        tabIcon = icon(tab.iconName, 17);
      }

      const btn = el('button', {
        type: 'button',
        className: `q-tab-btn ${isActive ? 'is-active' : ''}`,
        onClick: () => {
          if (tab.isProfile && onOpenMyProfile) {
            onOpenMyProfile();
          } else {
            onTabChange?.(tab.id);
          }
        },
      }, [
        tabIcon,
        tab.count > 0 ? el('span', { className: 'q-tab-count' }, String(tab.count)) : null,
        el('span', { style: { fontSize: '0.64rem', whiteSpace: 'nowrap' } }, tab.label),
      ]);
      grid.appendChild(btn);
    }

    nav.appendChild(grid);
  }

  render();

  return {
    el: nav,
    update(nextState) {
      state = { ...state, ...nextState };
      render();
    },
  };
}
