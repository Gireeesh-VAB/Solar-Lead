"use client";

// The last step of creating a customer account: the 6-digit code texted to
// their phone (backend routers/app_auth.py). Shown by SignupForm, and by
// LoginForm for an account whose code was never entered. An account without
// a phone number gives one here first; it is saved once the code is verified.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Primitives";
import { sendLoginCode, verifyLoginCode, type OtpChallenge } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/fetchClient";
import type { StoredSession } from "@/lib/auth/session";

const CODE_LENGTH = 6;

const INPUT_CLASS =
  "w-full rounded-[var(--radius-app)] border border-line bg-paper px-3 py-2 text-sm text-ink outline-none focus:border-blue";

function messageOf(err: unknown): string {
  return err instanceof ApiError ? err.message : "Something went wrong. Please try again.";
}

/** Seconds until `deadline` (ms), ticking down once a second. */
function useSecondsUntil(deadline: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline <= Date.now()) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [deadline]);
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

export function OtpVerification({
  initialChallenge,
  onVerified,
  onCancel,
  backLabel = "Use a different account",
}: {
  initialChallenge: OtpChallenge;
  onVerified: (session: StoredSession) => Promise<void> | void;
  onCancel: () => void;
  backLabel?: string;
}) {
  const [challenge, setChallenge] = useState(initialChallenge);
  const [resendAt, setResendAt] = useState(() => Date.now() + initialChallenge.resendInSeconds * 1000);
  const resendIn = useSecondsUntil(resendAt);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const codeInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (challenge.codeSent) codeInput.current?.focus();
  }, [challenge.codeSent]);

  const applyChallenge = (next: OtpChallenge) => {
    setChallenge(next);
    setResendAt(Date.now() + next.resendInSeconds * 1000);
  };

  const sendCode = async (toPhone?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await sendLoginCode(challenge.challengeId, toPhone);
      applyChallenge(next);
      setCode("");
      if (challenge.codeSent) setNotice("A new code is on its way.");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (value: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const session = await verifyLoginCode(challenge.challengeId, value);
      // Stays busy: the page is navigating away.
      await onVerified(session);
    } catch (err) {
      setError(messageOf(err));
      setCode("");
      setBusy(false);
      codeInput.current?.focus();
    }
  };

  const onPhoneSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!phone.trim()) {
      setError("Enter your mobile number.");
      return;
    }
    void sendCode(phone);
  };

  const onCodeSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (code.length !== CODE_LENGTH) {
      setError(`Enter the ${CODE_LENGTH}-digit code.`);
      return;
    }
    void verify(code);
  };

  const onCodeChange = (raw: string) => {
    const digits = raw.replace(/\D/g, "").slice(0, CODE_LENGTH);
    setCode(digits);
    setError(null);
    // Typing (or pasting, or the phone's SMS autofill) the last digit
    // submits on its own.
    if (digits.length === CODE_LENGTH) void verify(digits);
  };

  const backLink = (
    <button
      type="button"
      onClick={onCancel}
      className="w-full text-center text-sm text-ink-soft hover:text-ink hover:underline"
    >
      {backLabel}
    </button>
  );

  const feedback = (
    <>
      {error && (
        <p role="alert" className="text-sm" style={{ color: "var(--bad)" }}>
          {error}
        </p>
      )}
      {notice && !error && (
        <p role="status" className="text-sm text-ink-soft">
          {notice}
        </p>
      )}
    </>
  );

  if (!challenge.codeSent) {
    return (
      <form onSubmit={onPhoneSubmit} className="space-y-4" noValidate>
        <div>
          <h2 className="text-sm font-semibold text-ink">Verify it&rsquo;s you</h2>
          <p className="mt-1 text-sm text-ink-soft">
            Your account has no mobile number yet. Enter one and we&rsquo;ll text you a {CODE_LENGTH}-digit
            code to finish signing in.
          </p>
        </div>
        <div>
          <label htmlFor="otp-phone" className="mb-1 block text-sm font-medium text-ink">
            Mobile number
          </label>
          <input
            id="otp-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="98765 43210"
            autoFocus
            className={INPUT_CLASS}
            value={phone}
            onChange={(event) => {
              setPhone(event.target.value);
              setError(null);
            }}
          />
        </div>
        {feedback}
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? "Sending code…" : "Send code"}
        </Button>
        {backLink}
      </form>
    );
  }

  return (
    <form onSubmit={onCodeSubmit} className="space-y-4" noValidate>
      <div>
        <h2 className="text-sm font-semibold text-ink">Enter verification code</h2>
        <p className="mt-1 text-sm text-ink-soft">
          We sent a {CODE_LENGTH}-digit code by SMS to{" "}
          <span className="font-medium text-ink">{challenge.phoneHint ?? "your number"}</span>.
        </p>
      </div>
      <div>
        <label htmlFor="otp-code" className="mb-1 block text-sm font-medium text-ink">
          Verification code
        </label>
        <input
          id="otp-code"
          ref={codeInput}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d*"
          maxLength={CODE_LENGTH}
          placeholder="••••••"
          className={`${INPUT_CLASS} text-center text-lg tracking-[0.5em]`}
          aria-invalid={!!error}
          value={code}
          disabled={busy}
          onChange={(event) => onCodeChange(event.target.value)}
        />
      </div>
      {feedback}
      <Button type="submit" className="w-full" disabled={busy || code.length !== CODE_LENGTH}>
        {busy ? "Verifying…" : "Verify and sign in"}
      </Button>
      <p className="text-center text-sm text-ink-soft">
        Didn&rsquo;t get it?{" "}
        {resendIn > 0 ? (
          <span>Resend code in {resendIn}s</span>
        ) : (
          <button
            type="button"
            onClick={() => void sendCode()}
            disabled={busy}
            className="font-medium text-blue hover:underline disabled:opacity-50"
          >
            Resend code
          </button>
        )}
      </p>
      {backLink}
    </form>
  );
}
