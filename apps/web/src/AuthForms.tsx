import { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ArrowLeft, ArrowRight, GraduationCap, LockKeyhole } from 'lucide-react';
import { Button, Field, Form } from './ui';

export function SignInHelp() {
  return (
    <details className="sign-in-guide">
      <summary>First time here? How to get started</summary>
      <ol>
        <li>
          Ask the Madrassa administration team to create your account and link your teaching classes
          or children. Use the email address they have registered for you.
        </li>
        <li>
          If you have received an invitation, open its link and choose a password with at least 12
          characters. Enter it again to confirm, then select{' '}
          <strong>Set password and continue</strong>.
        </li>
        <li>
          Sign in with your email and password. Administrators may also be asked to set up or enter
          a code from their authenticator app.
        </li>
        <li>
          Your workspace will show a welcome guide for your role. You can return to
          <strong> Help &amp; tutorials</strong> at any time, or switch Workspace if your account
          has more than one role.
        </li>
      </ol>
      <p>
        Already have an account? Use <strong>Forgot your password?</strong> to request a reset link.
        If an invitation has expired, a child or class is missing, or you cannot complete sign-in,
        contact the administration team. They can check your access.
      </p>
    </details>
  );
}

export function SignInForm({
  supabase,
  providerError = '',
}: {
  supabase: SupabaseClient;
  providerError?: string;
}) {
  const [recover, setRecover] = useState(false);
  const [message, setMessage] = useState('');
  return (
    <>
      <Form
        saveLabel={recover ? 'Send password reset link' : 'Sign in'}
        onSave={async (fd) => {
          const email = String(fd.get('email') || '').trim();
          if (recover) {
            const { error } = await supabase.auth.resetPasswordForEmail(email, {
              redirectTo: `${location.origin}/app?reset=1`,
            });
            // Provider failures use a neutral message: the screen never confirms whether an account exists.
            if (error)
              throw new Error(
                'A reset link could not be requested right now. Please try again shortly or contact administration.',
              );
            setMessage(
              'If an eligible account uses this address, you will receive a password reset link. Check your inbox and spam folder.',
            );
          } else {
            const { error } = await supabase.auth.signInWithPassword({
              email,
              password: String(fd.get('password') || ''),
            });
            if (error)
              throw new Error(
                'We could not sign you in with these details. Check your email and password, or request a reset link.',
              );
          }
        }}
      >
        {recover && <p>Enter your Madrassa account email to request a secure reset link.</p>}
        <Field label="Email address">
          <input name="email" type="email" autoComplete="username" required />
        </Field>
        {!recover && (
          <Field label="Password">
            <input name="password" type="password" autoComplete="current-password" required />
          </Field>
        )}
        {providerError && (
          <div className="notice danger" role="alert">
            {providerError}
          </div>
        )}
        {message && (
          <div className="notice" role="status">
            {message}
          </div>
        )}
      </Form>
      <Button
        variant="ghost"
        onClick={() => {
          setRecover(!recover);
          setMessage('');
        }}
      >
        {recover ? (
          <>
            <ArrowLeft size={15} /> Back to sign in
          </>
        ) : (
          'Forgot your password?'
        )}
      </Button>
    </>
  );
}

export function PasswordSetup({
  supabase,
  invite,
  onComplete,
  onSignOut,
}: {
  supabase: SupabaseClient;
  invite: boolean;
  onComplete: () => Promise<void>;
  onSignOut: () => Promise<void>;
}) {
  return (
    <div className="loading-screen">
      <div className="password-card">
        <span className="brand-mark">
          <GraduationCap size={28} />
        </span>
        <span className="eyebrow">AMF Connect · Secure account</span>
        <h1>{invite ? 'Welcome to your Madrassa account' : 'Choose a new password'}</h1>
        <p>
          {invite
            ? 'Set your password to complete your invitation.'
            : 'Use a unique password you have not used for another account.'}
        </p>
        <Form
          saveLabel={invite ? 'Set password and continue' : 'Save new password'}
          onSave={async (fd) => {
            const password = String(fd.get('password') || '');
            if (password.length < 12)
              throw new Error('Use at least 12 characters for your password.');
            if (password !== String(fd.get('confirm') || ''))
              throw new Error('The two passwords do not match.');
            const { error } = await supabase.auth.updateUser({ password });
            if (error) throw new Error(error.message);
            await onComplete();
          }}
        >
          <Field
            label="New password"
            hint="At least 12 characters. A longer phrase is easier to remember."
          >
            <input
              name="password"
              type="password"
              minLength={12}
              autoComplete="new-password"
              required
            />
          </Field>
          <Field label="Confirm new password">
            <input
              name="confirm"
              type="password"
              minLength={12}
              autoComplete="new-password"
              required
            />
          </Field>
        </Form>
        <Button variant="ghost" onClick={onSignOut}>
          Sign out
        </Button>
        <small className="muted">
          <LockKeyhole size={13} /> Your password is managed by secure authentication.
        </small>
      </div>
    </div>
  );
}
