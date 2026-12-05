import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CircleAlert, Eye, EyeOff, LockKeyhole, MailCheck } from 'lucide-react';
import { useAuth, type AuthError } from '../state/auth';
import { useStore } from '../state/store';
import { GhostButton, PrimaryButton, Sheet } from './ui';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-[13.5px] font-semibold text-navy">
          {label}
        </label>
        {hint && <span className="text-[12px] text-muted">{hint}</span>}
      </div>
      {children}
      {error && (
        <p id={`${id}-error`} className="anim-fade-up mt-1.5 flex items-start gap-1.5 text-[12.5px] font-medium text-[#B4472F]">
          <CircleAlert size={14} className="mt-[1px] shrink-0" aria-hidden="true" />
          {error}
        </p>
      )}
    </div>
  );
}

const LABEL = { signin: 'Sign in', register: 'Create account', verify: 'Verify your email' } as const;

/** Sign in / Create account / Verify email. Opened from the profile menu, or before reserving or publishing. */
export function AuthSheet() {
  const { prompt, closeAuth } = useAuth();
  return (
    <Sheet open={!!prompt} onClose={closeAuth} label={LABEL[prompt?.mode ?? 'signin']}>
      {/* A fresh form every time the sheet opens. */}
      {prompt && (prompt.mode === 'verify' ? <VerifyStep key={prompt.id} /> : <AuthForm key={prompt.id} />)}
    </Sheet>
  );
}

function AuthForm() {
  const { prompt, setMode, finishAuth, register, signIn } = useAuth();
  const { showToast } = useStore();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AuthError | null>(null);
  const [checked, setChecked] = useState(false);

  const creating = prompt?.mode === 'register';

  const local: AuthError['fields'] = {};
  if (creating && !name.trim()) local.name = 'Enter your name.';
  if (!EMAIL.test(email.trim())) local.email = 'Enter a valid email address.';
  if (!password) local.password = 'Enter your password.';
  else if (creating && password.length < 8) local.password = 'Use at least 8 characters.';
  const errors = checked ? { ...result?.fields, ...local } : result?.fields ?? {};

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setChecked(true);
    setResult(null);
    if (Object.keys(local).length || busy) return;
    setBusy(true);
    const r = creating ? await register(name.trim(), email.trim(), password) : await signIn(email.trim(), password);
    setBusy(false);
    if (!('id' in r)) {
      setResult(r);
      return;
    }
    if (!r.verified) {
      // New accounts (and ones that never opened the link) verify their email next.
      if (creating) showToast('Account created. Check your email.', 'success');
      setMode('verify');
      return;
    }
    showToast('Signed in', 'success');
    finishAuth();
  };

  const describedBy = (id: string) => (errors[id as keyof typeof errors] ? `auth-${id}-error` : undefined);
  // Shown above the button unless the same words already sit under a field.
  const banner = result && !Object.values(result.fields).includes(result.message) ? result.message : null;
  // Typing again clears what the server said about the last try.
  const edit = (set: (v: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value);
    if (result) setResult(null);
  };

  return (
    <form className="px-5 pb-1 pt-4" onSubmit={submit} noValidate>
      <h2 className="font-display text-[23px] font-semibold tracking-[-0.025em] text-navy">{creating ? 'Create your account' : 'Welcome back'}</h2>
      <p className="mt-1 text-[14px] leading-snug text-muted">
        {prompt?.reason ?? (creating ? 'Reserve dorm essentials and list your own.' : 'Sign in to reserve and list items.')}
      </p>

      <div className="mt-4 grid grid-cols-2 rounded-2xl border border-line bg-card p-1" role="tablist" aria-label="Account">
        {(['signin', 'register'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={prompt?.mode === m}
            onClick={() => {
              // Switching tabs keeps what was typed but clears the last attempt's messages.
              setMode(m);
              setResult(null);
              setChecked(false);
            }}
            className={`press h-10 rounded-xl text-[14px] font-semibold ${prompt?.mode === m ? 'bg-navy text-cream' : 'text-muted hover:text-ink'}`}
          >
            {m === 'signin' ? 'Sign in' : 'Create account'}
          </button>
        ))}
      </div>

      <div className="mt-4 space-y-3.5">
        {creating && (
          <Field id="auth-name" label="Your name" error={errors.name}>
            <input
              id="auth-name"
              className="field"
              value={name}
              maxLength={60}
              autoComplete="name"
              placeholder="e.g. Jordan Lee"
              onChange={edit(setName)}
              aria-invalid={!!errors.name}
              aria-describedby={describedBy('name')}
            />
          </Field>
        )}
        <Field id="auth-email" label="Email" error={errors.email}>
          <input
            id="auth-email"
            className="field"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            maxLength={254}
            placeholder="netid@illinois.edu"
            onChange={edit(setEmail)}
            aria-invalid={!!errors.email}
            aria-describedby={describedBy('email')}
          />
        </Field>
        <Field id="auth-password" label="Password" error={errors.password} hint={creating ? 'At least 8 characters' : undefined}>
          <div className="relative">
            <input
              id="auth-password"
              className="field pr-12"
              type={showPassword ? 'text' : 'password'}
              autoComplete={creating ? 'new-password' : 'current-password'}
              value={password}
              maxLength={200}
              onChange={edit(setPassword)}
              aria-invalid={!!errors.password}
              aria-describedby={describedBy('password')}
            />
            <button
              type="button"
              onClick={() => setShowPassword((s) => !s)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              className="press absolute inset-y-0 right-1 my-auto grid h-10 w-10 place-items-center rounded-xl text-muted hover:text-navy"
            >
              {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
          </div>
        </Field>
      </div>

      {banner && (
        <p className="anim-fade-up mt-4 flex items-start gap-2 rounded-2xl bg-[#FBE9E3] px-3.5 py-3 text-[13.5px] font-medium text-[#B4472F]" role="alert">
          <CircleAlert size={16} className="mt-[1px] shrink-0" aria-hidden="true" />
          {banner}
        </p>
      )}

      <PrimaryButton type="submit" className="mt-5 w-full" disabled={busy}>
        {busy ? (creating ? 'Creating account…' : 'Signing in…') : creating ? 'Create account' : 'Sign in'}
      </PrimaryButton>

      <p className="mt-3 flex items-start justify-center gap-1.5 text-center text-[12px] leading-snug text-muted">
        <LockKeyhole size={13} className="mt-[1px] shrink-0" aria-hidden="true" />
        Prototype accounts. Don’t reuse a password from another site.
      </p>
    </form>
  );
}

/** After registering: open the link Firebase emailed. Notices the click by itself. */
function VerifyStep() {
  const { user, refresh, resendLink, finishAuth, signOut, setMode, prompt } = useAuth();
  const { showToast } = useStore();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(prompt?.notice ? { text: prompt.notice, ok: false } : null);
  const [wait, setWait] = useState(20); // seconds until "Resend" is allowed
  const done = useRef(false);

  const finish = useCallback(() => {
    if (done.current) return;
    done.current = true;
    showToast('Email verified. You’re all set.', 'success');
    finishAuth();
  }, [showToast, finishAuth]);

  // Check every few seconds, and as soon as the person comes back from their inbox.
  useEffect(() => {
    const check = async () => (await refresh())?.verified && finish();
    const timer = window.setInterval(check, 4000);
    const onBack = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onBack);
    window.addEventListener('focus', onBack);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onBack);
      window.removeEventListener('focus', onBack);
    };
  }, [refresh, finish]);

  useEffect(() => {
    if (wait <= 0) return;
    const t = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(t);
  }, [wait]);

  if (!user) {
    return (
      <div className="px-5 pb-1 pt-4">
        <h2 className="font-display text-[23px] font-semibold tracking-[-0.025em] text-navy">Sign in first</h2>
        <PrimaryButton type="button" className="mt-5 w-full" onClick={() => setMode('signin')}>
          Sign in
        </PrimaryButton>
      </div>
    );
  }

  const checkNow = async () => {
    setBusy(true);
    const u = await refresh();
    setBusy(false);
    if (u?.verified) finish();
    else setNote({ text: 'Not verified yet. Open the link in the email first. It can take a minute to arrive.', ok: false });
  };

  const resend = async () => {
    setWait(30);
    const err = await resendLink();
    setNote(err ? { text: err.message, ok: false } : { text: `Sent a new link to ${user.email}.`, ok: true });
  };

  return (
    <div className="px-5 pb-1 pt-4">
      <span className="grid h-12 w-12 place-items-center rounded-2xl bg-orange-light text-orange-deep" aria-hidden="true">
        <MailCheck size={24} />
      </span>
      <h2 className="mt-3 font-display text-[23px] font-semibold tracking-[-0.025em] text-navy">Check your email</h2>
      <p className="mt-1 text-[14px] leading-snug text-muted">
        We sent a link to <span className="font-semibold text-navy">{user.email}</span>. Open it to finish creating your account. This page
        moves on by itself once you have.
      </p>

      {note && (
        <p
          className={`anim-fade-up mt-4 flex items-start gap-2 rounded-2xl px-3.5 py-3 text-[13.5px] font-medium ${
            note.ok ? 'bg-green-light text-green' : 'bg-[#FBE9E3] text-[#B4472F]'
          }`}
          role={note.ok ? 'status' : 'alert'}
        >
          {note.ok ? <MailCheck size={16} className="mt-[1px] shrink-0" aria-hidden="true" /> : <CircleAlert size={16} className="mt-[1px] shrink-0" aria-hidden="true" />}
          {note.text}
        </p>
      )}

      <PrimaryButton type="button" className="mt-5 w-full" onClick={checkNow} disabled={busy}>
        {busy ? 'Checking…' : 'I’ve opened the link'}
      </PrimaryButton>
      <GhostButton type="button" className="mt-2.5 w-full" onClick={resend} disabled={wait > 0}>
        {wait > 0 ? `Resend email in ${wait}s` : 'Resend email'}
      </GhostButton>

      <p className="mt-3 text-center text-[12px] leading-snug text-muted">
        Can’t find it? Check Junk or Spam.{' '}
        <button
          type="button"
          className="font-semibold text-navy underline underline-offset-2"
          onClick={async () => {
            await signOut();
            setMode('register');
          }}
        >
          Wrong email? Start over
        </button>
      </p>
    </div>
  );
}
