/**
 * @file AuthScreen.tsx
 * @description Экран входа, регистрации и восстановления пароля IGRAEM.KZ на базе shadcn/ui по макету Figma (4106:7127).
 */

import React, { useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  X,
} from 'lucide-react';
import { api, UserProfile } from '../services/api';
import { Language, LANGUAGE_NAMES, translations } from '../i18n/translations';
import { localizeApiError } from '../i18n/helpers';
import {
  extractKzPhoneDigits,
  formatKazakhstanPhoneDigits,
  handlePhoneChange,
  handlePhoneKeyDown,
} from '../utils/phoneMask';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';

import footballBallImg from '@/assets/auth/football-ball.png';
import basketballBallImg from '@/assets/auth/basketball-ball.png';
import logoMarkSvg from '@/assets/auth/logo-mark.svg';
import logoWordmarkSvg from '@/assets/auth/logo-wordmark.svg';
import googleIconSvg from '@/assets/auth/google-icon.svg';

export { formatKazakhstanPhoneDigits, extractKzPhoneDigits };

interface AuthScreenProps {
  onSuccess: (user: UserProfile) => void;
  onClose?: () => void;
  currentLang?: Language;
  onLanguageChange?: (lang: Language) => void;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LANGUAGES: Language[] = ['ru', 'kk', 'en'];

interface PhoneFieldProps {
  id: string;
  label: string;
  digits: string;
  onDigitsChange: (digits: string) => void;
  hasError?: boolean;
  autoFocus?: boolean;
}

const PhoneField: React.FC<PhoneFieldProps> = ({
  id,
  label,
  digits,
  onDigitsChange,
  hasError = false,
  autoFocus = false,
}) => (
  <div className="flex flex-col gap-1">
    <Label htmlFor={id} className="text-sm font-medium leading-5 text-foreground">
      {label}
    </Label>
    <div
      className={cn(
        'flex h-9 w-full items-center gap-2 rounded-lg border bg-background px-2.5 py-1 transition-[color,box-shadow]',
        hasError
          ? 'border-destructive ring-[3px] ring-destructive/20'
          : 'border-input focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/20'
      )}
    >
      <span className="pr-1 text-sm font-medium leading-5 text-foreground shrink-0 select-none">
        🇰🇿 +7
      </span>
      <input
        id={id}
        type="tel"
        inputMode="tel"
        value={formatKazakhstanPhoneDigits(digits)}
        onChange={(e) => handlePhoneChange(e, onDigitsChange)}
        onKeyDown={(e) => handlePhoneKeyDown(e, digits, onDigitsChange)}
        placeholder="(000) 000-00-00"
        required
        autoFocus={autoFocus}
        aria-invalid={hasError || undefined}
        className={cn(
          'w-full min-w-0 bg-transparent text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground',
          hasError ? 'font-medium' : 'font-normal'
        )}
      />
    </div>
  </div>
);

interface PasswordFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  visible: boolean;
  onToggleVisible: () => void;
  hasError?: boolean;
  actionButton?: React.ReactNode;
}

const PasswordField: React.FC<PasswordFieldProps> = ({
  id,
  label,
  value,
  onChange,
  placeholder,
  visible,
  onToggleVisible,
  hasError = false,
  actionButton,
}) => (
  <div className="flex flex-col gap-2">
    <div className="flex h-5 items-center justify-between gap-2">
      <Label htmlFor={id} className="text-sm font-medium leading-5 text-foreground">
        {label}
      </Label>
      {actionButton}
    </div>
    <div
      className={cn(
        'flex h-9 w-full items-center gap-2 rounded-lg border bg-background px-2.5 py-1 transition-[color,box-shadow]',
        hasError
          ? 'border-destructive ring-[3px] ring-destructive/20'
          : 'border-input focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/20'
      )}
    >
      <input
        id={id}
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        required
        aria-invalid={hasError || undefined}
        className={cn(
          'w-full min-w-0 bg-transparent text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground',
          hasError ? 'font-medium' : 'font-normal'
        )}
      />
      <button
        type="button"
        onClick={onToggleVisible}
        aria-label={visible ? 'Hide password' : 'Show password'}
        className="text-muted-foreground hover:text-foreground shrink-0 p-0.5 transition-colors cursor-pointer"
      >
        {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  </div>
);

export const AuthScreen: React.FC<AuthScreenProps> = ({
  onSuccess,
  onClose,
  currentLang: currentLangProp,
  onLanguageChange,
}) => {
  // Main Screen View: 'login' | 'register' | 'forgot-password'
  const [authView, setAuthView] = useState<'login' | 'register' | 'forgot-password'>('login');

  // Language Selector State (with localStorage sync)
  const [internalLang, setInternalLang] = useState<Language>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('language') as Language;
      if (saved && (saved === 'ru' || saved === 'kk' || saved === 'en')) {
        return saved;
      }
    }
    return currentLangProp || 'ru';
  });

  const activeLang: Language = currentLangProp || internalLang;
  const t = translations[activeLang]?.auth || translations.ru.auth;

  const handleSelectLanguage = (lang: Language) => {
    setInternalLang(lang);
    if (typeof window !== 'undefined') {
      localStorage.setItem('language', lang);
    }
    if (onLanguageChange) {
      onLanguageChange(lang);
    }
  };

  // --- Login State ---
  const [loginPhoneDigits, setLoginPhoneDigits] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // --- Registration State ---
  const [regFullName, setRegFullName] = useState('');
  const [regPhoneDigits, setRegPhoneDigits] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showRegConfirmPassword, setShowRegConfirmPassword] = useState(false);
  const [agreeToTerms, setAgreeToTerms] = useState(false);

  // --- Forgot Password State ---
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSentSuccess, setForgotSentSuccess] = useState(false);

  // Status & Error
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const fullLoginPhone = `+7 ${formatKazakhstanPhoneDigits(loginPhoneDigits)}`;
  const fullRegPhone = `+7 ${formatKazakhstanPhoneDigits(regPhoneDigits)}`;

  const GOOGLE_CLIENT_ID = (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID || '';

  const switchView = (nextView: 'login' | 'register' | 'forgot-password') => {
    setAuthView(nextView);
    setErrorMsg('');
    setForgotSentSuccess(false);
  };

  // Google Identity Services ID Token flow (returns signed JWT credential)
  const handleGoogleAuthClick = () => {
    if (typeof window === 'undefined') return;

    if (!GOOGLE_CLIENT_ID) {
      setErrorMsg(t.googleClientIdMissing);
      return;
    }

    const googleIdApi = (window as any).google?.accounts?.id;
    if (!googleIdApi) {
      setErrorMsg(t.googleIdentityLoading);
      return;
    }

    googleIdApi.initialize({
      client_id: GOOGLE_CLIENT_ID,
      auto_select: false,
      callback: async (response: any) => {
        if (!response || !response.credential) {
          setErrorMsg(t.loginError);
          return;
        }
        setLoading(true);
        setErrorMsg('');
        try {
          const res = await api.googleAuth(response.credential);
          if (res && res.success && res.data?.user) {
            onSuccess(res.data.user);
          } else {
            setErrorMsg(localizeApiError(res?.message, activeLang, t.loginError));
          }
        } catch (err: any) {
          setErrorMsg(localizeApiError(err, activeLang, t.loginError));
        } finally {
          setLoading(false);
        }
      },
    });
    googleIdApi.prompt((notification: any) => {
      if (notification?.isNotDisplayed?.() || notification?.isSkippedMoment?.()) {
        setErrorMsg(t.googlePopupBlocked);
      }
    });
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loginPhoneDigits.length < 10) {
      setErrorMsg(t.enterFullPhone);
      return;
    }
    if (!loginPassword.trim()) {
      setErrorMsg(t.enterPassword);
      return;
    }

    setErrorMsg('');
    setLoading(true);

    try {
      const res = await api.login(fullLoginPhone, loginPassword.trim());
      if (res && res.success && res.data?.user) {
        onSuccess(res.data.user);
      } else {
        setErrorMsg(localizeApiError(res?.message, activeLang, t.loginError));
      }
    } catch (err: any) {
      setErrorMsg(localizeApiError(err, activeLang, t.loginError));
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (regPhoneDigits.length < 10) {
      setErrorMsg(t.enterFullPhone);
      return;
    }
    if (!regEmail.trim() || !EMAIL_REGEX.test(regEmail.trim())) {
      setErrorMsg(t.invalidEmail);
      return;
    }
    if (!regFullName.trim()) {
      setErrorMsg(t.fullNameLabel);
      return;
    }
    if (regPassword.length < 6) {
      setErrorMsg(t.passwordMinLength);
      return;
    }
    if (regPassword !== regConfirmPassword) {
      setErrorMsg(t.passwordsDoNotMatch);
      return;
    }
    if (!agreeToTerms) {
      setErrorMsg(t.mustAgreeTerms);
      return;
    }

    setErrorMsg('');
    setLoading(true);

    try {
      const res = await api.register({
        full_name: regFullName.trim(),
        phone: fullRegPhone,
        email: regEmail.trim().toLowerCase(),
        password: regPassword.trim(),
        confirmPassword: regConfirmPassword.trim(),
      });

      if (res && res.success && res.data?.user) {
        onSuccess(res.data.user);
      } else {
        setErrorMsg(localizeApiError(res?.message, activeLang, t.regError));
      }
    } catch (err: any) {
      setErrorMsg(localizeApiError(err, activeLang, t.regError));
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotEmail.trim() || !EMAIL_REGEX.test(forgotEmail.trim())) {
      setErrorMsg(t.invalidEmail);
      return;
    }

    setErrorMsg('');
    setLoading(true);

    try {
      await api.forgotPassword(forgotEmail.trim().toLowerCase());
      setForgotSentSuccess(true);
    } catch (err: any) {
      setErrorMsg(localizeApiError(err, activeLang, t.regError));
    } finally {
      setLoading(false);
    }
  };

  const isRegisterView = authView === 'register';
  const cardTitle =
    authView === 'login'
      ? t.title
      : authView === 'register'
        ? t.regTitle
        : t.forgotTitle;
  const cardDescription =
    authView === 'login'
      ? t.subtitle
      : authView === 'register'
        ? t.regSubtitle
        : forgotSentSuccess
          ? ''
          : t.forgotSubtitle;

  return (
    <div className="relative h-full w-full overflow-y-auto overflow-x-hidden bg-auth-bg text-foreground">
      <div className="relative mx-auto flex min-h-full w-full max-w-[402px] flex-col items-center justify-center px-4 py-6">
        {/* Decorative Sport Balls matching Figma 4106:7127 */}
        <div aria-hidden="true" className="pointer-events-none select-none">
          <img
            src={footballBallImg}
            alt=""
            className={cn(
              'absolute max-w-none object-cover',
              isRegisterView
                ? 'left-[123px] top-[596px] size-[390px]'
                : 'left-[156px] top-[59px] size-[315px] blur-[2px]'
            )}
          />
          <img
            src={basketballBallImg}
            alt=""
            className={cn(
              'absolute max-w-none object-cover',
              isRegisterView
                ? '-left-[87px] -top-[25px] size-[320px]'
                : '-left-[72px] top-[33px] size-[320px]'
            )}
          />
        </div>

        <Card
          className={cn(
            'relative z-10 w-full max-w-[370px] rounded-xl border border-border bg-card shadow-sm animate-fade-in',
            isRegisterView ? 'gap-4 pt-6 pb-8' : authView === 'forgot-password' ? 'gap-6 pt-6 pb-8' : 'gap-6 py-6'
          )}
        >
          {onClose && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              title={translations[activeLang].close}
              aria-label={translations[activeLang].close}
              className="absolute top-3 right-3 rounded-lg text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" />
            </Button>
          )}

          {/* Top Centered Language Dropdown + Brand Logo */}
          <div className="flex flex-col items-center gap-4 px-6">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  className="h-9 gap-1 rounded-lg border-border bg-card px-2.5 text-sm font-medium text-foreground shadow-none hover:bg-accent"
                >
                  <span>{LANGUAGE_NAMES[activeLang]}</span>
                  <ChevronDown className="size-4 text-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center" className="w-36 rounded-lg">
                {LANGUAGES.map((lang) => (
                  <DropdownMenuItem
                    key={lang}
                    onSelect={() => handleSelectLanguage(lang)}
                    className={cn(
                      'flex items-center justify-between text-sm cursor-pointer',
                      activeLang === lang && 'font-semibold text-primary'
                    )}
                  >
                    <span>{LANGUAGE_NAMES[lang]}</span>
                    {activeLang === lang && <Check className="size-3.5 text-primary" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            <div className="flex items-center justify-center gap-3 select-none">
              <img src={logoMarkSvg} alt="" className="h-12 w-10 shrink-0" />
              <img src={logoWordmarkSvg} alt="IGRAEM.KZ" className="h-10 w-auto max-w-[199px]" />
            </div>
          </div>

          <CardHeader className="gap-1 px-6">
            <CardTitle className="text-lg font-bold leading-7 text-foreground">
              {cardTitle}
            </CardTitle>
            {cardDescription ? (
              <CardDescription className="text-xs font-normal leading-4 text-muted-foreground whitespace-pre-line">
                {cardDescription}
              </CardDescription>
            ) : null}
          </CardHeader>

          <CardContent className="px-6">
            {/* ======================================================== */}
            {/* VIEW 1: LOGIN                                            */}
            {/* ======================================================== */}
            {authView === 'login' && (
              <form noValidate onSubmit={handlePasswordLogin} className="flex flex-col gap-6">
                <div className="flex flex-col gap-4">
                  <PhoneField
                    id="login-phone"
                    label={t.phoneLabel}
                    digits={loginPhoneDigits}
                    onDigitsChange={(v) => {
                      setLoginPhoneDigits(v);
                      if (errorMsg) setErrorMsg('');
                    }}
                    hasError={Boolean(errorMsg)}
                    autoFocus
                  />

                  <PasswordField
                    id="login-password"
                    label={t.passwordLabel}
                    value={loginPassword}
                    onChange={(v) => {
                      setLoginPassword(v);
                      if (errorMsg) setErrorMsg('');
                    }}
                    placeholder={t.passwordPlaceholder}
                    visible={showLoginPassword}
                    onToggleVisible={() => setShowLoginPassword(!showLoginPassword)}
                    hasError={Boolean(errorMsg)}
                    actionButton={
                      <button
                        type="button"
                        onClick={() => switchView('forgot-password')}
                        className="text-sm font-medium leading-5 text-foreground hover:text-auth-bg transition-colors cursor-pointer"
                      >
                        {t.forgotPassword}
                      </button>
                    }
                  />
                </div>

                {errorMsg && (
                  <p role="alert" className="text-center text-sm font-medium leading-5 text-destructive">
                    {errorMsg}
                  </p>
                )}

                <div className="flex flex-col gap-4">
                  <div className="flex flex-col gap-4">
                    <Button
                      type="submit"
                      disabled={loading}
                      className="h-9 w-full rounded-lg bg-primary text-sm font-medium text-primary-foreground hover:bg-auth-bg shadow-none"
                    >
                      {loading ? (
                        <span className="size-4 rounded-full border-2 border-primary-foreground border-t-transparent animate-spin" />
                      ) : (
                        t.submitButton
                      )}
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleGoogleAuthClick}
                      disabled={loading}
                      className="h-9 w-full gap-1.5 rounded-lg border-border bg-card text-sm font-medium text-foreground shadow-none hover:bg-accent"
                    >
                      <img src={googleIconSvg} alt="" aria-hidden="true" className="size-4 shrink-0" />
                      <span>{t.googleAuthTitle}</span>
                    </Button>
                  </div>

                  <div className="flex items-center gap-2">
                    <Separator className="flex-1 bg-border" />
                    <span className="text-sm font-normal leading-5 text-muted-foreground whitespace-nowrap">
                      {t.notRegisteredText}
                    </span>
                    <Separator className="flex-1 bg-border" />
                  </div>

                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => switchView('register')}
                    className="h-9 w-full rounded-lg bg-secondary text-sm font-medium text-secondary-foreground hover:bg-border/70 shadow-none"
                  >
                    {t.registerButton}
                  </Button>
                </div>
              </form>
            )}

            {/* ======================================================== */}
            {/* VIEW 2: FORGOT PASSWORD                                  */}
            {/* ======================================================== */}
            {authView === 'forgot-password' && (
              forgotSentSuccess ? (
                <div className="flex flex-col items-center gap-5 py-2 text-center animate-fade-in">
                  <div className="flex size-14 items-center justify-center rounded-full border border-primary/25 bg-primary/10 text-primary">
                    <Check className="size-7 stroke-[2.5px]" />
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-base font-bold text-foreground">{t.letterSent}</p>
                    <p className="break-all text-sm font-medium text-muted-foreground">{forgotEmail}</p>
                  </div>
                  <Button
                    type="button"
                    onClick={() => switchView('login')}
                    className="h-9 w-full rounded-lg bg-primary text-sm font-medium text-primary-foreground hover:bg-auth-bg shadow-none"
                  >
                    {t.backToLoginBtn}
                  </Button>
                </div>
              ) : (
                <form noValidate onSubmit={handleForgotPasswordSubmit} className="flex flex-col gap-6">
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="forgot-email" className="text-sm font-medium leading-5 text-foreground">
                      {t.emailLabel}
                    </Label>
                    <Input
                      id="forgot-email"
                      type="email"
                      value={forgotEmail}
                      onChange={(e) => {
                        setForgotEmail(e.target.value);
                        if (errorMsg) setErrorMsg('');
                      }}
                      placeholder={t.emailPlaceholder}
                      required
                      autoFocus
                      aria-invalid={Boolean(errorMsg) || undefined}
                      className={cn(
                        'h-9 rounded-lg border-input bg-background px-2.5 text-sm shadow-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/20',
                        errorMsg && 'border-destructive ring-[3px] ring-destructive/20'
                      )}
                    />
                  </div>

                  {errorMsg && (
                    <p role="alert" className="text-center text-sm font-medium leading-5 text-destructive">
                      {errorMsg}
                    </p>
                  )}

                  <div className="flex flex-col gap-4">
                    <Button
                      type="submit"
                      disabled={loading}
                      className="h-9 w-full rounded-lg bg-primary text-sm font-medium text-primary-foreground hover:bg-auth-bg shadow-none"
                    >
                      {loading ? (
                        <span className="size-4 rounded-full border-2 border-primary-foreground border-t-transparent animate-spin" />
                      ) : (
                        t.sendLinkButton
                      )}
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => switchView('login')}
                      className="h-9 w-full gap-1.5 rounded-lg border-border bg-card text-sm font-medium text-foreground shadow-none hover:bg-accent"
                    >
                      <ArrowLeft className="size-4 shrink-0" />
                      <span>{t.backToLogin}</span>
                    </Button>
                  </div>
                </form>
              )
            )}

            {/* ======================================================== */}
            {/* VIEW 3: REGISTRATION                                     */}
            {/* ======================================================== */}
            {authView === 'register' && (
              <form noValidate onSubmit={handleRegisterSubmit} className="flex flex-col gap-6">
                <div className="flex flex-col gap-4">
                  <PhoneField
                    id="reg-phone"
                    label={t.phoneLabel}
                    digits={regPhoneDigits}
                    onDigitsChange={(v) => {
                      setRegPhoneDigits(v);
                      if (errorMsg) setErrorMsg('');
                    }}
                    autoFocus
                  />

                  <div className="flex flex-col gap-2">
                    <Label htmlFor="reg-email" className="text-sm font-medium leading-5 text-foreground">
                      {t.emailLabel}
                    </Label>
                    <Input
                      id="reg-email"
                      type="email"
                      value={regEmail}
                      onChange={(e) => {
                        setRegEmail(e.target.value);
                        if (errorMsg) setErrorMsg('');
                      }}
                      placeholder={t.emailPlaceholder}
                      required
                      className="h-9 rounded-lg border-input bg-background px-2.5 text-sm shadow-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/20"
                    />
                  </div>

                  <div className="flex flex-col gap-2">
                    <Label htmlFor="reg-fullname" className="text-sm font-medium leading-5 text-foreground">
                      {t.fullNameLabel}
                    </Label>
                    <Input
                      id="reg-fullname"
                      type="text"
                      value={regFullName}
                      onChange={(e) => {
                        setRegFullName(e.target.value);
                        if (errorMsg) setErrorMsg('');
                      }}
                      placeholder={t.fullNamePlaceholder}
                      required
                      className="h-9 rounded-lg border-input bg-background px-2.5 text-sm shadow-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/20"
                    />
                  </div>

                  <PasswordField
                    id="reg-password"
                    label={t.passwordLabel}
                    value={regPassword}
                    onChange={(v) => {
                      setRegPassword(v);
                      if (errorMsg) setErrorMsg('');
                    }}
                    placeholder={t.regPasswordPlaceholder}
                    visible={showRegPassword}
                    onToggleVisible={() => setShowRegPassword(!showRegPassword)}
                  />

                  <PasswordField
                    id="reg-confirm-password"
                    label={t.confirmPasswordLabel}
                    value={regConfirmPassword}
                    onChange={(v) => {
                      setRegConfirmPassword(v);
                      if (errorMsg) setErrorMsg('');
                    }}
                    placeholder={t.confirmPasswordPlaceholder}
                    visible={showRegConfirmPassword}
                    onToggleVisible={() => setShowRegConfirmPassword(!showRegConfirmPassword)}
                  />

                  <div className="flex items-start gap-2 pt-0.5">
                    <Checkbox
                      id="auth-terms"
                      checked={agreeToTerms}
                      onCheckedChange={(checked) => {
                        setAgreeToTerms(checked === true);
                        if (errorMsg) setErrorMsg('');
                      }}
                      className="mt-0.5 size-4 rounded-[4px] border-border shadow-none"
                    />
                    <Label
                      htmlFor="auth-terms"
                      className="block text-sm font-medium leading-5 text-foreground cursor-pointer select-none"
                    >
                      {t.agreeTerms}{' '}
                      <span
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                        }}
                        className="text-auth-bg underline hover:text-primary"
                      >
                        {t.termsLink}
                      </span>{' '}
                      {t.agreeTermsEnd}
                    </Label>
                  </div>
                </div>

                {errorMsg && (
                  <p role="alert" className="text-center text-sm font-medium leading-5 text-destructive">
                    {errorMsg}
                  </p>
                )}

                <div className="flex flex-col gap-4">
                  <div className="flex flex-col gap-4">
                    <Button
                      type="submit"
                      disabled={loading}
                      className="h-9 w-full rounded-lg bg-primary text-sm font-medium text-primary-foreground hover:bg-auth-bg shadow-none"
                    >
                      {loading ? (
                        <span className="size-4 rounded-full border-2 border-primary-foreground border-t-transparent animate-spin" />
                      ) : (
                        t.registerButton
                      )}
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleGoogleAuthClick}
                      disabled={loading}
                      className="h-9 w-full gap-1.5 rounded-lg border-border bg-card text-sm font-medium text-foreground shadow-none hover:bg-accent"
                    >
                      <img src={googleIconSvg} alt="" aria-hidden="true" className="size-4 shrink-0" />
                      <span>{t.googleRegisterTitle || t.googleAuthTitle}</span>
                    </Button>
                  </div>

                  <div className="flex items-center gap-2">
                    <Separator className="flex-1 bg-border" />
                    <span className="text-sm font-normal leading-5 text-muted-foreground whitespace-nowrap">
                      {t.alreadyRegisteredText}
                    </span>
                    <Separator className="flex-1 bg-border" />
                  </div>

                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => switchView('login')}
                    className="h-9 w-full rounded-lg bg-secondary text-sm font-medium text-secondary-foreground hover:bg-border/70 shadow-none"
                  >
                    {t.loginLinkButton}
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
