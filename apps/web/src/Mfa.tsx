import React, { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ShieldCheck, ArrowRight, LoaderCircle } from 'lucide-react';
import { Button, Field } from './ui';
export default function Mfa({
  supabase,
  onComplete,
}: {
  supabase: SupabaseClient;
  onComplete: (token: string) => Promise<void>;
}) {
  const [factorId, setFactorId] = useState('');
  const [qr, setQr] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  useEffect(() => {
    let active = true;
    supabase.auth.mfa.listFactors().then(({ data, error }) => {
      if (!active) return;
      if (error) setError(error.message);
      else {
        const factor = data.totp.find((f) => f.status === 'verified');
        if (factor) setFactorId(factor.id);
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [supabase]);
  return (
    <div className="loading-screen">
      <span className="mfa-shield">
        <ShieldCheck size={32} />
      </span>
      <div className="mfa-panel">
        <span className="eyebrow">Administrator account protection</span>
        <h1>One more step to your workspace</h1>
        <p>Use an authenticator app to confirm it’s you.</p>
        {loading ? (
          <LoaderCircle className="spin" size={25} />
        ) : factorId ? (
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              setError('');
              setWorking(true);
              try {
                const code = String(new FormData(e.currentTarget).get('code'));
                const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
                if (error) throw error;
                const { data } = await supabase.auth.getSession();
                if (!data.session)
                  throw new Error('Sign-in session expired. Please sign in again.');
                await onComplete(data.session.access_token);
              } catch (err) {
                setError(err instanceof Error ? err.message : 'The code could not be verified.');
              } finally {
                setWorking(false);
              }
            }}
          >
            {qr && (
              <>
                <p>
                  Scan this QR code in your authenticator app, then enter the six-digit code below.
                </p>
                <img className="mfa-qr" src={qr} alt="Authenticator setup QR code" />
              </>
            )}
            <Field label="Six-digit authentication code">
              <input
                name="code"
                autoComplete="one-time-code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                minLength={6}
                maxLength={6}
                required
                autoFocus
              />
            </Field>
            <Button variant="primary" type="submit" disabled={working}>
              {working ? 'Verifying…' : 'Verify and continue'}
              <ArrowRight size={16} />
            </Button>
          </form>
        ) : (
          <div className="stack">
            <p>
              Your administrator account needs an authenticator before accessing Madrassa records.
            </p>
            <Button
              variant="primary"
              disabled={working}
              onClick={async () => {
                setWorking(true);
                setError('');
                try {
                  const { data, error } = await supabase.auth.mfa.enroll({
                    factorType: 'totp',
                    friendlyName: `AMF Connect ${new Date().toISOString().slice(0, 10)}`,
                  });
                  if (error) throw error;
                  setFactorId(data.id);
                  setQr(data.totp.qr_code);
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Unable to set up authentication.');
                } finally {
                  setWorking(false);
                }
              }}
            >
              Set up authenticator <ShieldCheck size={16} />
            </Button>
          </div>
        )}
        {error && (
          <div className="notice danger" role="alert">
            {error}
          </div>
        )}
        <Button variant="ghost" onClick={() => supabase.auth.signOut()}>
          Sign out
        </Button>
      </div>
    </div>
  );
}
