import { el, clearEl, setSafeImageSrc, getLanguage, toggleLanguage, t, EDUCATIONAL_GRADES } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { signInWithGoogle, signInWithEmail, signUpWithEmail } from '../services/firebase.js';

function createGoogleLogoSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('viewBox', '0 0 24 24');
  const paths = [
    ['#4285F4', 'M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z'],
    ['#34A853', 'M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z'],
    ['#FBBC05', 'M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z'],
    ['#EA4335', 'M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z'],
  ];
  for (const [fill, d] of paths) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('fill', fill);
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

export function createAuthModal({ onClose, onSuccess, subtitleHint, fullPageGate = false } = {}) {
  let authMode = 'login';
  let email = '';
  let password = '';
  let name = '';
  let photoPreview = '';
  let role = 'student';
  let grade = 'الصف الخامس الابتدائي';
  let loading = false;
  let showPassword = false;
  let error = null;
  let successMsg = null;

  function formatAuthError(err, fallbackAr, fallbackEn) {
    const code = String(err?.code || '');
    if (code === 'auth/email-already-in-use') {
      return t('هذا البريد الإلكتروني مسجل بالفعل. يرجى اختيار تسجيل الدخول.', 'Email already registered. Please sign in.');
    }
    if (code === 'auth/invalid-email') {
      return t('صيغة البريد الإلكتروني غير صحيحة.', 'Invalid email address format.');
    }
    if (code === 'auth/user-not-found' || code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
      return t('البريد الإلكتروني أو كلمة المرور غير صحيحة.', 'Incorrect email or password.');
    }
    if (code === 'auth/weak-password') {
      return t('كلمة المرور ضعيفة، يرجى كتابة كلمة مرور أقوى.', 'Password is too weak.');
    }
    if (code === 'auth/user-disabled') {
      return t('تم تعطيل هذا الحساب. يرجى التواصل مع الإدارة.', 'This account has been disabled.');
    }
    if (code === 'auth/popup-blocked') {
      return t('المتصفح منع فتح نافذة Google، يرجى السماح بالنوافذ المنبثقة ثم المحاولة مجدداً.', 'Popup was blocked by your browser. Please allow popups and try again.');
    }
    if (code === 'auth/popup-closed-by-user') {
      return t('تم إغلاق نافذة تسجيل الدخول قبل إتمام العملية.', 'Sign-in popup was closed before completion.');
    }
    if (code === 'auth/cancelled-popup-request') {
      return t('تم إلغاء الطلب السابق، يرجى الضغط مرة أخرى للمتابعة.', 'Previous sign-in request was cancelled. Please try again.');
    }
    if (code === 'auth/unauthorized-domain') {
      return t('النطاق الحالي غير مصرح به في إعدادات Firebase Authentication.', 'Current domain is not authorized in Firebase Authentication.');
    }
    if (code === 'auth/operation-not-allowed') {
      return t('طريقة تسجيل الدخول هذه غير مفعلة حالياً في إعدادات المشروع.', 'This sign-in method is not enabled in Firebase Authentication.');
    }
    if (code === 'auth/too-many-requests') {
      return t('محاولات كثيرة متتالية، يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.', 'Too many attempts. Please wait a moment and try again.');
    }
    if (code === 'auth/network-request-failed') {
      return t('تعذر الاتصال بالإنترنت، تأكد من الشبكة وحاول مجدداً.', 'Network error. Check your connection and try again.');
    }
    return err?.message || t(fallbackAr, fallbackEn);
  }

  const root = el('div', {
    className: fullPageGate ? 'boot-screen' : 'q-modal-backdrop',
    style: fullPageGate
      ? {
          minHeight: '100vh',
          justifyContent: 'center',
          alignItems: 'center',
          overflowY: 'auto',
          padding: '1.25rem',
          background: 'linear-gradient(135deg, rgba(245,158,11,0.08), rgba(234,88,12,0.08))',
        }
      : { zIndex: '100' },
  });

  if (!fullPageGate) {
    root.addEventListener('click', (e) => {
      if (e.target === root && !loading) onClose?.();
    });
  }

  const fileInput = el('input', {
    type: 'file',
    accept: 'image/*',
    className: 'hidden',
    onChange: (e) => {
      const file = e.target.files?.[0];
      if (!file || !file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const maxDim = 240;
          let width = img.naturalWidth || 240;
          let height = img.naturalHeight || 240;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, width, height);
            photoPreview = canvas.toDataURL('image/jpeg', 0.85);
            render();
          }
        };
        img.src = ev.target?.result;
      };
      reader.readAsDataURL(file);
    },
  });

  async function handleGoogleSignIn() {
    error = null;
    loading = true;
    render();
    try {
      await signInWithGoogle();
      successMsg = t('تم تسجيل الدخول بنجاح عبر حساب Google!', 'Signed in successfully with Google!');
      render();
      setTimeout(() => {
        onSuccess?.();
        onClose?.();
      }, 650);
    } catch (err) {
      error = formatAuthError(err, 'تعذر تسجيل الدخول عبر Google. يرجى التحقق من الاتصال.', 'Could not sign in with Google.');
      loading = false;
      render();
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    error = null;
    successMsg = null;

    if (!email.trim() || !password) {
      error = t('يرجى كتابة البريد الإلكتروني وكلمة المرور.', 'Please enter your email and password.');
      render();
      return;
    }
    if (password.length < 6) {
      error = t('كلمة المرور يجب ألا تقل عن 6 أحرف أو أرقام.', 'Password must be at least 6 characters.');
      render();
      return;
    }

    loading = true;
    render();

    try {
      if (authMode === 'register') {
        if (!name.trim()) {
          error = t('يرجى كتابة الاسم الشخصي.', 'Please enter your full name.');
          loading = false;
          render();
          return;
        }
        await signUpWithEmail(email.trim(), password, name.trim(), role, grade, photoPreview || undefined);
        successMsg = t('تم إنشاء حسابك الجديد وتسجيل الدخول بنجاح! مرحباً بك 🌟', 'Account created and signed in successfully! Welcome 🌟');
      } else {
        await signInWithEmail(email.trim(), password);
        successMsg = t('تم تسجيل الدخول بنجاح!', 'Signed in successfully!');
      }
      render();
      setTimeout(() => {
        onSuccess?.();
        onClose?.();
      }, 650);
    } catch (err) {
      error = formatAuthError(err, 'حدث خطأ أثناء المصادقة.', 'Authentication error occurred.');
      loading = false;
      render();
    }
  }

  function render() {
    clearEl(root);
    const lang = getLanguage();

    if (fullPageGate) {
      const topBar = el('div', {
        className: 'flex items-center justify-between w-full mb-4',
        style: { maxWidth: '28rem' },
      }, [
        el('div', { className: 'flex items-center gap-2' }, [
          el('div', { className: 'q-brand-logo' }, icon('GraduationCap', 20)),
          el('div', null, [
            el('div', { className: 'font-black text-base', style: { color: '#f59e0b' } }, t('منصة قلمي', 'Qalami')),
            el('div', { className: 'text-xs text-muted font-bold' }, t('الصف الخامس الابتدائي', 'Grade 5 Primary')),
          ]),
        ]),
        el('button', {
          type: 'button',
          className: 'btn btn-outline btn-sm',
          onClick: () => {
            toggleLanguage();
            render();
          },
        }, lang === 'ar' ? 'English' : 'العربية'),
      ]);
      root.appendChild(topBar);
    }

    const card = el('div', {
      className: 'q-modal-dialog',
      style: { maxWidth: '28rem', maxHeight: fullPageGate ? 'none' : '92vh' },
    });

    const header = el('div', {
      style: {
        padding: '1.35rem',
        background: 'linear-gradient(135deg, #f59e0b, #ea580c)',
        color: '#020617',
        position: 'relative',
      },
    });

    if (!fullPageGate) {
      header.appendChild(el('button', {
        type: 'button',
        className: 'btn btn-icon',
        style: {
          position: 'absolute',
          top: '0.85rem',
          insetInlineEnd: '0.85rem',
          background: 'rgba(0,0,0,0.12)',
          color: '#020617',
        },
        onClick: () => onClose?.(),
      }, icon('X', 18)));
    }

    header.appendChild(el('div', { className: 'flex items-center gap-2 mb-2' }, [
      el('span', {
        style: {
          padding: '0.4rem',
          borderRadius: '0.75rem',
          background: 'rgba(255,255,255,0.25)',
          display: 'inline-flex',
        },
      }, icon('GraduationCap', 22)),
      el('span', {
        style: {
          fontSize: '0.72rem',
          fontWeight: '900',
          padding: '0.25rem 0.65rem',
          borderRadius: '9999px',
          background: 'rgba(0,0,0,0.12)',
        },
      }, fullPageGate ? t('تسجيل الدخول إجباري للدخول', 'Sign In Required') : t('حسابك على منصة قلمي', 'Your Qalami Account')),
    ]));

    header.appendChild(el('h3', {
      style: { fontSize: '1.2rem', fontWeight: '900', margin: 0 },
    }, authMode === 'login'
      ? t('مرحباً بك! سجّل دخولك للمتابعة', 'Welcome! Sign In to Continue')
      : t('إنشاء حساب جديد في منصة قلمي', 'Create a Qalami Account')));

    header.appendChild(el('p', {
      style: { fontSize: '0.78rem', fontWeight: '700', opacity: '0.88', marginTop: '0.35rem', marginBottom: 0, lineHeight: '1.6' },
    }, subtitleHint || t(
      'لا يمكن تصفح الموقع قبل تسجيل الدخول. سجّل بحسابك أو أنشئ حساباً جديداً لمزامنة المذكرات والفيديوهات والإعجابات والتعليقات.',
      'Sign in or create an account to enter Qalami and sync your notes, videos, likes, and comments.'
    )));

    const body = el('div', { className: 'q-modal-body flex flex-col gap-3' });

    // Mode switch tabs
    const modeRow = el('div', {
      className: 'flex gap-2 p-2 rounded-2xl border',
      style: { background: 'var(--bg-surface)' },
    }, [
      el('button', {
        type: 'button',
        className: `btn flex-1 btn-sm ${authMode === 'login' ? 'btn-primary' : 'btn-ghost'}`,
        onClick: () => { authMode = 'login'; error = null; render(); },
      }, [icon('LogIn', 15), el('span', null, t('تسجيل الدخول', 'Sign In'))]),
      el('button', {
        type: 'button',
        className: `btn flex-1 btn-sm ${authMode === 'register' ? 'btn-primary' : 'btn-ghost'}`,
        onClick: () => { authMode = 'register'; error = null; render(); },
      }, [icon('User', 15), el('span', null, t('حساب جديد', 'Create Account'))]),
    ]);
    body.appendChild(modeRow);

    // Google button
    body.appendChild(el('button', {
      type: 'button',
      disabled: loading,
      className: 'btn btn-outline w-full',
      style: { padding: '0.75rem 1rem', borderRadius: '1rem', fontWeight: '800' },
      onClick: handleGoogleSignIn,
    }, [createGoogleLogoSvg(), el('span', null, t('المتابعة السريعة بحساب Google', 'Continue with Google'))]));

    body.appendChild(el('div', { className: 'text-center text-xs text-muted font-bold' }, t('— أو بالبريد الإلكتروني —', '— Or with Email —')));

    if (error) {
      body.appendChild(el('div', {
        className: 'p-3 rounded-xl border text-xs font-bold flex items-center gap-2',
        style: { background: 'rgba(244,63,94,0.1)', borderColor: 'rgba(244,63,94,0.35)', color: '#e11d48' },
      }, [icon('AlertCircle', 16), el('span', null, error)]));
    }

    if (successMsg) {
      body.appendChild(el('div', {
        className: 'p-3 rounded-xl border text-xs font-bold flex items-center gap-2',
        style: { background: 'rgba(16,185,129,0.1)', borderColor: 'rgba(16,185,129,0.35)', color: '#059669' },
      }, [icon('CheckCircle2', 16), el('span', null, successMsg)]));
    }

    const form = el('form', { className: 'flex flex-col gap-3', onSubmit: handleSubmit });

    if (authMode === 'register') {
      const avatarBox = el('div', { className: 'flex items-center gap-3' });
      const avatarBtn = el('button', {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        onClick: () => fileInput.click(),
      }, [icon('Camera', 15), el('span', null, t('صورة شخصية (اختياري)', 'Profile Photo (Optional)'))]);

      if (photoPreview) {
        const previewImg = el('img', {
          alt: 'Preview',
          className: 'q-avatar',
          style: { width: '2.75rem', height: '2.75rem', border: '2px solid #f59e0b' },
        });
        setSafeImageSrc(previewImg, photoPreview);
        avatarBox.appendChild(previewImg);
      }
      avatarBox.appendChild(avatarBtn);
      avatarBox.appendChild(fileInput);
      form.appendChild(avatarBox);

      form.appendChild(el('div', null, [
        el('label', { className: 'q-label' }, t('الاسم الكامل', 'Full Name')),
        el('input', {
          type: 'text',
          autocomplete: 'name',
          className: 'q-input',
          value: name,
          placeholder: t('مثال: يوسف أحمد', 'e.g. Youssef Ahmed'),
          onInput: (e) => { name = e.target.value; },
        }),
      ]));

      const metaRow = el('div', { className: 'grid-2' });
      const roleSelect = el('select', {
        className: 'q-select',
        onChange: (e) => { role = e.target.value; },
      }, [
        el('option', { value: 'student', selected: role === 'student' }, t('طالب / تلميذ', 'Student')),
        el('option', { value: 'teacher', selected: role === 'teacher' }, t('معلم / مدرس', 'Teacher')),
        el('option', { value: 'parent', selected: role === 'parent' }, t('ولي أمر', 'Parent')),
      ]);
      const gradeSelect = el('select', {
        className: 'q-select',
        onChange: (e) => { grade = e.target.value; },
      }, EDUCATIONAL_GRADES.map((g) => el('option', {
        value: g.nameAr,
        selected: grade === g.nameAr,
      }, lang === 'ar' ? g.nameAr : g.nameEn)));

      metaRow.appendChild(el('div', null, [el('label', { className: 'q-label' }, t('الصفة', 'Role')), roleSelect]));
      metaRow.appendChild(el('div', null, [el('label', { className: 'q-label' }, t('الصف الدراسي', 'Grade')), gradeSelect]));
      form.appendChild(metaRow);
    }

    form.appendChild(el('div', null, [
      el('label', { className: 'q-label' }, t('البريد الإلكتروني', 'Email Address')),
      el('input', {
        type: 'email',
        autocomplete: 'email',
        dir: 'ltr',
        className: 'q-input',
        value: email,
        placeholder: 'name@example.com',
        onInput: (e) => { email = e.target.value; },
      }),
    ]));

    form.appendChild(el('div', null, [
      el('label', { className: 'q-label' }, t('كلمة المرور (6 أحرف على الأقل)', 'Password (min 6 chars)')),
      el('div', { style: { position: 'relative' } }, [
        el('input', {
          type: showPassword ? 'text' : 'password',
          autocomplete: authMode === 'register' ? 'new-password' : 'current-password',
          dir: 'ltr',
          className: 'q-input',
          style: { paddingInlineEnd: '2.5rem' },
          value: password,
          placeholder: '••••••••',
          onInput: (e) => { password = e.target.value; },
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-icon',
          title: showPassword ? t('إخفاء كلمة المرور', 'Hide password') : t('إظهار كلمة المرور', 'Show password'),
          style: {
            position: 'absolute',
            top: '50%',
            insetInlineEnd: '0.35rem',
            transform: 'translateY(-50%)',
          },
          onClick: () => {
            showPassword = !showPassword;
            render();
          },
        }, icon(showPassword ? 'EyeOff' : 'Eye', 16)),
      ]),
    ]));

    form.appendChild(el('button', {
      type: 'submit',
      disabled: loading,
      className: 'btn btn-primary w-full btn-lg',
    }, [
      loading ? el('span', { className: 'spinner-sm' }) : icon(authMode === 'login' ? 'LogIn' : 'CheckCircle2', 18),
      el('span', null, loading
        ? t('جاري التحقق...', 'Please wait...')
        : authMode === 'login' ? t('تسجيل الدخول الآن', 'Sign In Now') : t('إنشاء الحساب والدخول', 'Create Account & Enter')),
    ]));

    body.appendChild(form);
    card.appendChild(header);
    card.appendChild(body);
    root.appendChild(card);
  }

  render();

  return {
    el: root,
    destroy() {
      clearEl(root);
    },
  };
}

export function createBanScreen({ email } = {}) {
  const root = el('div', { className: 'ban-screen', role: 'alertdialog', 'aria-modal': 'true' });

  const shieldBadge = el('div', {
    style: {
      width: '5rem',
      height: '5rem',
      borderRadius: '1.5rem',
      margin: '0 auto 1.25rem',
      background: 'rgba(225, 29, 72, 0.2)',
      border: '1px solid rgba(251, 113, 133, 0.45)',
      color: '#fda4af',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
    },
  }, icon('ShieldBan', 40));

  const cardChildren = [
    shieldBadge,
    el('h1', {
      style: { fontSize: '1.85rem', fontWeight: '900', color: '#fb7185', margin: '0 0 0.75rem' },
    }, 'لقد اتحظرت'),
    el('p', {
      style: { fontSize: '0.9rem', fontWeight: '700', color: '#cbd5e1', lineHeight: '1.7', margin: '0 0 1.25rem' },
    }, 'تم حظر حسابك من الدخول إلى منصة قلمي بواسطة إدارة الموقع. لا يمكنك استخدام الموقع أو الدخول إليه إلا بعد أن يقوم الأدمن بالضغط على (فك الحظر) عن حسابك.'),
  ];

  if (email) {
    cardChildren.push(el('div', {
      dir: 'ltr',
      style: {
        marginBottom: '1rem',
        padding: '0.5rem 0.75rem',
        borderRadius: '0.75rem',
        background: '#020617',
        border: '1px solid #1e293b',
        fontSize: '0.78rem',
        color: '#94a3b8',
        wordBreak: 'break-all',
      },
    }, email));
  }

  cardChildren.push(el('div', {
    style: {
      padding: '0.75rem 1rem',
      borderRadius: '0.9rem',
      background: 'rgba(225, 29, 72, 0.1)',
      border: '1px solid rgba(225, 29, 72, 0.35)',
      color: '#fda4af',
      fontSize: '0.78rem',
      fontWeight: '800',
    },
  }, 'الموقع مغلق حالياً لحسابك حتى يتم فك الحظر من لوحة الأدمن'));

  const card = el('div', { className: 'ban-card anim-zoom-in' }, cardChildren);
  root.appendChild(card);

  return {
    el: root,
    destroy() {
      clearEl(root);
    },
  };
}
