"use client";

import { rememberNext } from "@/lib/after-login";
import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase";
import { useAuth } from "@/lib/auth-context";
import { useTheme } from "next-themes";
import { AgentMascot } from "@/components/layout/agent-mascot";
import { IconSun, IconMoon, IconArrow, IconCheck, IconEye, IconEyeOff } from "@/components/layout/agxp-icons";
import { BrandLogo } from "@/components/layout/brand-logo";
import { captureBetaKeyFromUrl } from "@/lib/beta-key-handoff";
import { Turnstile, TURNSTILE_SITE_KEY, type TurnstileHandle } from "@/components/layout/turnstile";
import { ConsentLink } from "@/components/layout/cookie-banner";
import { nextFromLocation } from "@/lib/safe-next";
import { isNativeApp, NativeBrowser } from "@/lib/native-app";
import { NATIVE_AUTH_CALLBACK } from "@/lib/native-callback";
import { INVITE_ONLY } from "@/lib/plans";
import { useT } from "@/lib/language";

type Mode = "signin" | "signup";
const MODES: Mode[] = ["signin", "signup"];

/** Loose on purpose: catches typos like a missing @ or dot, and leaves the
 *  real verdict to the server, which knows what it accepts. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type FieldErrors = { email?: string; password?: string };

/**
 * Turns a Supabase auth error into something a person can act on. The raw
 * strings are developer-facing ("Invalid login credentials"), and this is the
 * first screen anyone sees — it has to be plain and calm.
 */
function friendlyError(raw: string, t: (en: string) => string): string {
  const m = raw.toLowerCase();
  if (m.includes("invalid login credentials")) return t("That email and password don't match.");
  if (m.includes("email not confirmed")) return t("Confirm your email first. The link is in your inbox.");
  if (m.includes("already registered") || m.includes("already exists")) return t("That email may already have an account. Try signing in.");
  if (m.includes("rate limit") || m.includes("too many")) return t("Too many attempts. Wait a minute, then try again.");
  if (m.includes("captcha")) return t("The security check didn't go through. Wait for the check box to tick, then try again.");
  if (m.includes("password should be at least")) return t("Use at least 8 characters.");
  if (m.includes("invalid email") || m.includes("unable to validate email")) return t("That email address doesn't look right.");
  if (m.includes("network") || m.includes("failed to fetch")) return t("No connection to the server. Check your internet.");
  return raw;
}

/** Plain, non-jargon reasons to be here — the right half of the screen. */
const HERO_POINTS = [
  "Say once what your project needs.",
  "Your consultant drafts tailored consulting methods for it at once.",
  "You end up with a document you can hand over, not a chat log.",
];

export default function LoginPage() {
  const t = useT();
  const router = useRouter();
  const supabase = createClient();
  const { token, loading: authLoading } = useAuth();
  const { setTheme } = useTheme();

  /** Reads the current theme off the document, so nothing theme-dependent has
   *  to be rendered (see .ico-when-light in the CSS). */
  function toggleTheme() {
    setTheme(document.documentElement.classList.contains("light") ? "dark" : "light");
  }

  const [mode, setMode] = useState<Mode>("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState<"form" | "google" | "forgot" | null>(null);
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  /** The bot check's answer. One request each — reset after every use. */
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaFailed, setCaptchaFailed] = useState(false);
  const captcha = useRef<TurnstileHandle>(null);

  const uid = useId();
  const ids = {
    tab: (m: Mode) => `${uid}-tab-${m}`,
    panel: `${uid}-panel`,
    name: `${uid}-name`,
    email: `${uid}-email`,
    emailErr: `${uid}-email-err`,
    pw: `${uid}-pw`,
    pwHint: `${uid}-pw-hint`,
    pwErr: `${uid}-pw-err`,
  };
  const emailRef = useRef<HTMLInputElement>(null);
  const pwRef = useRef<HTMLInputElement>(null);
  const tabRefs = useRef<Partial<Record<Mode, HTMLButtonElement | null>>>({});

  // The invitation email links here with the key in the fragment. Take it
  // before anything navigates away and drops it (see lib/beta-key-handoff.ts).
  useEffect(() => { captureBetaKeyFromUrl(); rememberNext(window.location.search); }, []);

  // Already signed in (came back to /login by hand or by an old bookmark).
  useEffect(() => { if (!authLoading && token) router.replace(nextFromLocation()); }, [token, authLoading, router]);

  function switchMode(next: Mode) {
    setMode(next);
    setNote(null);
    setErrors({});
  }

  /** Tabs pattern: one tab stop for the pair, arrows move between them and
   *  switch straight away (there are only two, both cheap to show). */
  function onTabKey(e: React.KeyboardEvent<HTMLButtonElement>) {
    const i = MODES.indexOf(mode);
    let next: Mode | null = null;
    if (e.key === "ArrowRight") next = MODES[(i + 1) % MODES.length];
    else if (e.key === "ArrowLeft") next = MODES[(i - 1 + MODES.length) % MODES.length];
    else if (e.key === "Home") next = MODES[0];
    else if (e.key === "End") next = MODES[MODES.length - 1];
    if (!next) return;
    e.preventDefault();
    switchMode(next);
    tabRefs.current[next]?.focus();
  }

  /** The browser's own validation bubbles are off (noValidate): they can't be
   *  styled, vanish on their own and aren't tied to the field for a screen
   *  reader. These messages sit under the field and stay until it changes. */
  function validate(checkPassword: boolean): FieldErrors {
    const next: FieldErrors = {};
    const mail = email.trim();
    if (!mail) next.email = t("Enter your email address.");
    else if (!EMAIL_RE.test(mail)) next.email = t("That email address doesn't look right.");
    if (checkPassword) {
      if (!password) next.password = t("Enter your password.");
      else if (mode === "signup" && password.length < 8) next.password = t("Use at least 8 characters.");
    }
    return next;
  }

  /** Shows the errors and puts the cursor in the first field that has one. */
  function reportInvalid(found: FieldErrors): boolean {
    setErrors(found);
    if (found.email) emailRef.current?.focus();
    else if (found.password) pwRef.current?.focus();
    return !!(found.email || found.password);
  }

  /**
   * The token for the next request, or null after telling the person why there
   * is none yet. Without a site key there is no check and nothing to wait for.
   */
  function captchaReady(): string | undefined | null {
    if (!TURNSTILE_SITE_KEY) return undefined;
    if (captchaToken) return captchaToken;
    setNote({
      text: captchaFailed
        ? t("The security check couldn't load. Turn off any content blocker for this page and reload.")
        : t("One moment — the security check is still running."),
      ok: false,
    });
    return null;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setNote(null);
    if (reportInvalid(validate(true))) return;
    const token = captchaReady();
    if (token === null) return;

    setBusy("form");
    try {
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(), password, options: { captchaToken: token },
        });
        if (error) setNote({ text: friendlyError(error.message, t), ok: false });
        else router.replace(nextFromLocation());
        return;
      }

      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: name.trim() ? { full_name: name.trim() } : undefined,
          emailRedirectTo: `${window.location.origin}/auth/callback`,
          captchaToken: token,
        },
      });
      if (error) { setNote({ text: friendlyError(error.message, t), ok: false }); return; }
      // With email confirmation switched off, sign-up returns a session and the
      // user should just be let in instead of waiting for a mail that never comes.
      if (data.session) { router.replace(nextFromLocation()); return; }
      setNote({ text: t("Almost there. Confirm your email with the link we just sent you."), ok: true });
      setMode("signin");
    } finally {
      setBusy(null);
      // Spent, whatever the outcome: the next try needs a fresh one.
      captcha.current?.reset();
    }
  }

  async function forgotPassword() {
    setNote(null);
    // Only the address matters here; a half-typed password is not an error.
    if (reportInvalid(validate(false))) return;
    const token = captchaReady();
    if (token === null) return;
    setBusy("forgot");
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/reset`,
      captchaToken: token,
    });
    setBusy(null);
    captcha.current?.reset();
    // Deliberately the same answer either way — it must not reveal whether an
    // account with that address exists.
    setNote(error
      ? { text: friendlyError(error.message, t), ok: false }
      : { text: t("If that address has an account, a reset link is on its way."), ok: true });
  }

  async function googleSignIn() {
    setBusy("google");
    setNote(null);
    // In the Android app Google refuses the web view, so the sign-in runs in a
    // Custom Tab and comes back through a deep link (lib/native-callback.ts).
    if (isNativeApp()) {
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: NATIVE_AUTH_CALLBACK, skipBrowserRedirect: true },
      });
      if (error || !data?.url) {
        setNote({ text: friendlyError(error?.message ?? "", t), ok: false });
        setBusy(null);
        return;
      }
      // Closed without signing in: give the buttons back.
      const sub = await NativeBrowser.addListener("browserFinished", () => {
        setBusy(null);
        sub.remove();
      });
      await NativeBrowser.open({ url: data.url });
      return;
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    });
    // On success the browser leaves for Google, so only the failure path returns.
    if (error) { setNote({ text: friendlyError(error.message, t), ok: false }); setBusy(null); }
  }

  const signup = mode === "signup";
  // The two links sit inside one sentence; German orders it differently.
  const [termsBefore, termsMiddle, termsAfter] = t("By creating an account you accept the {agb} and acknowledge the {privacy}.", { agb: "\u0001", privacy: "\u0001" }).split("\u0001");

  return (
    <main className="auth">
      <button className="auth-theme icon-btn" type="button" aria-label={t("Switch light or dark theme")}
        onClick={toggleTheme}>
        <IconSun className="ico-when-dark" />
        <IconMoon className="ico-when-light" />
      </button>

      <div className="auth-form-col">
        <div className="auth-card">
          <div className="auth-brand">
            <BrandLogo size={32} />
          </div>

          <h1>{signup ? t("Create your account") : t("Welcome back")}</h1>
          <p className="auth-sub">
            {signup
              ? t("Your personal AI consultant. It takes a minute to set up.")
              : t("Sign in to pick up where you left off.")}
          </p>

          <div className="auth-tabs" role="tablist" aria-label={t("Sign in or create an account")}>
            {MODES.map(m => {
              const on = mode === m;
              return (
                <button key={m} ref={el => { tabRefs.current[m] = el; }}
                  role="tab" type="button" id={ids.tab(m)} aria-selected={on} aria-controls={ids.panel}
                  tabIndex={on ? 0 : -1} className={on ? "on" : ""}
                  onClick={() => switchMode(m)} onKeyDown={onTabKey}>
                  {m === "signin" ? t("Sign in") : t("Create account")}
                </button>
              );
            })}
          </div>

          <form onSubmit={submit} noValidate role="tabpanel" id={ids.panel} aria-labelledby={ids.tab(mode)}>
            {signup && (
              <div className="field">
                <label htmlFor={ids.name}>{t("Your name")}</label>
                <input id={ids.name} type="text" value={name} autoComplete="name"
                  placeholder="Alex" onChange={e => setName(e.target.value)} />
              </div>
            )}

            <div className="field">
              <label htmlFor={ids.email}>{t("Email")}</label>
              <input id={ids.email} ref={emailRef} type="email" required value={email} autoComplete="email"
                inputMode="email" placeholder="name@company.com"
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={errors.email ? ids.emailErr : undefined}
                onChange={e => { setEmail(e.target.value); if (errors.email) setErrors(x => ({ ...x, email: undefined })); }} />
              {errors.email && <p className="field-err" id={ids.emailErr}>{errors.email}</p>}
            </div>

            <div className="field">
              <div className="auth-label-row">
                <label htmlFor={ids.pw}>{t("Password")}</label>
                {!signup && (
                  <button type="button" className="auth-link" onClick={forgotPassword} disabled={!!busy}>
                    {t("Forgot it?")}
                  </button>
                )}
              </div>
              <div className="auth-pw">
                <input id={ids.pw} ref={pwRef} type={showPw ? "text" : "password"} required value={password}
                  autoComplete={signup ? "new-password" : "current-password"}
                  aria-invalid={errors.password ? true : undefined}
                  aria-describedby={[signup ? ids.pwHint : "", errors.password ? ids.pwErr : ""].filter(Boolean).join(" ") || undefined}
                  onChange={e => { setPassword(e.target.value); if (errors.password) setErrors(x => ({ ...x, password: undefined })); }} />
                {/* A toggle, so the label stays put and aria-pressed says which
                    state it is in. */}
                <button type="button" onClick={() => setShowPw(v => !v)}
                  aria-label={t("Show password")} aria-pressed={showPw}>
                  {showPw ? <IconEyeOff size={16} /> : <IconEye size={16} />}
                </button>
              </div>
              {signup && <p className="field-hint" id={ids.pwHint}>{t("At least 8 characters")}</p>}
              {errors.password && <p className="field-err" id={ids.pwErr}>{errors.password}</p>}
            </div>

            <Turnstile ref={captcha} onToken={setCaptchaToken} onFail={() => setCaptchaFailed(true)} />

            {note && (
              <div className={`auth-note ${note.ok ? "ok" : "bad"}`} role="status">
                {note.ok ? <IconCheck size={13} /> : <span className="mark">!</span>}
                <span>{note.text}</span>
              </div>
            )}

            <button className="btn-primary-wide" type="submit" disabled={!!busy}>
              {busy === "form"
                ? <><span className="spinner" aria-hidden="true" /><span className="visually-hidden">{signup ? t("Creating your account…") : t("Signing in…")}</span></>
                : <>{signup ? t("Create account") : t("Sign in")}<IconArrow /></>}
            </button>
            {/* Before the click, not after: the key comes next (closed beta),
                and the terms are named where the account is made. */}
            {signup && (
              <p className="auth-terms">
                {INVITE_ONLY && <>{t("Closed beta: after this you enter the key from your invitation.")} </>}
                {termsBefore}<Link href="/agb">AGB</Link>{termsMiddle}<Link href="/datenschutz">{t("Privacy policy")}</Link>{termsAfter}
              </p>
            )}
          </form>

          <div className="auth-sep"><span>{t("or")}</span></div>

          <button type="button" className="btn-google" onClick={googleSignIn} disabled={!!busy}>
            {busy === "google" ? <span className="spinner" aria-hidden="true" /> : (
              <svg width="17" height="17" viewBox="0 0 18 18" aria-hidden="true">
                <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.91c1.7-1.57 2.69-3.88 2.69-6.62z" />
                <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.91-2.26c-.81.54-1.84.86-3.05.86-2.34 0-4.33-1.58-5.04-3.71H.96v2.33A9 9 0 0 0 9 18z" />
                <path fill="#FBBC05" d="M3.96 10.71A5.41 5.41 0 0 1 3.68 9c0-.6.1-1.18.28-1.71V4.96H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.04l3-2.33z" />
                <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.96l3 2.33C4.67 5.16 6.66 3.58 9 3.58z" />
              </svg>
            )}
            {t("Continue with Google")}
          </button>

          <div className="auth-legal">
            <Link href="/impressum">Impressum</Link>
            <Link href="/datenschutz">Datenschutz</Link>
            <Link href="/agb">AGB</Link>
            <ConsentLink />
          </div>
        </div>
      </div>

      {/* The two characters you are about to work with, and why in plain words */}
      <div className="auth-hero">
        <div className="auth-hero-inner">
          <div className="auth-mascots">
            <div className="am">
              <AgentMascot role="coach" size={68} enter />
              <span>{t("Assistant")}</span>
            </div>
            <div className="am">
              <AgentMascot role="consultant" size={68} enter />
              <span>{t("Consultant")}</span>
            </div>
          </div>
          <span className="eyebrow">{t("Train your AI project agents")}</span>
          <h2>{t("Your project, thought through by a consultant who asks the right questions.")}</h2>
          <ul className="plist">
            {HERO_POINTS.map(p => <li key={p}>{t(p)}</li>)}
          </ul>
        </div>
      </div>
    </main>
  );
}
