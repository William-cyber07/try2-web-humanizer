"use client";

import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  updateProfile,
} from "firebase/auth";
import { useId, useState, type FormEvent, type HTMLInputTypeAttribute } from "react";
import { authErrorCode, describeAuthError, type AuthProblem } from "@/lib/authErrors";
import { getFirebaseAuth } from "@/lib/firebase";
import { useRefreshAuth } from "./AuthProvider";
import { Mark } from "./Seal";

type Mode = "signin" | "signup";

const userProblem = (text: string): AuthProblem => ({ kind: "user", text });

// The word "human" makes the same trip your text will: English, German, Chinese, Hindi, English.
const HOPS = [
  { word: "human", lang: "en", tone: "start" },
  { word: "Mensch", lang: "de", tone: "de" },
  { word: "人", lang: "zh-Hans", tone: "zh" },
  { word: "इंसान", lang: "hi", tone: "hi" },
  { word: "human", lang: "en", tone: "human" },
] as const;

function Field(props: {
  label: string;
  type: HTMLInputTypeAttribute;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  required?: boolean;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      <input
        id={id}
        type={props.type}
        value={props.value}
        autoComplete={props.autoComplete}
        required={props.required}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </div>
  );
}

export function AuthScreen() {
  const refreshAuth = useRefreshAuth();
  const [mode, setMode] = useState<Mode>("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthProblem | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const signingIn = mode === "signin";

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    setInfo(null);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const auth = getFirebaseAuth();
    if (!auth) return;
    if (!email.trim() || !password) {
      setError(userProblem("Enter your email and password."));
      return;
    }
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      if (signingIn) {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      } else {
        const created = await createUserWithEmailAndPassword(auth, email.trim(), password);
        if (name.trim()) {
          try {
            await updateProfile(created.user, { displayName: name.trim() });
            refreshAuth(); // the header is already on screen, so ask it to draw the new name
          } catch {
            /* the account exists and works; the name just isn't saved */
          }
        }
      }
      // On success the provider swaps this screen out, so there is nothing more to do here.
    } catch (err) {
      const problem = describeAuthError(err);
      // A code this screen has no wording for: keep the whole error where DevTools can show it.
      if (problem.kind === "unknown") console.error("[auth] unrecognised error:", err);
      setError(problem);
    } finally {
      setBusy(false);
    }
  }

  async function onReset() {
    const auth = getFirebaseAuth();
    if (!auth) return;
    if (!email.trim()) {
      setError(userProblem('Type your email address above, then choose "Forgot your password?" again.'));
      return;
    }
    setError(null);
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (err) {
      const code = authErrorCode(err);
      const problem = describeAuthError(err);
      // A mistyped address, a lost connection and a broken project setup are worth saying out loud.
      if (problem.kind === "setup" || code === "auth/invalid-email" || code === "auth/network-request-failed") {
        setError(problem);
        return;
      }
      // Any other answer looks the same to the user, so nobody can use this to find out who has an account.
    }
    setInfo("If that email has an account, a reset link is on its way.");
  }

  return (
    <main className="auth">
      <section className="auth-art" aria-labelledby="art-title">
        <div className="wordmark">
          <Mark />
          HumanizeAI
        </div>

        <div className="art-body">
          <ol className="hops" aria-label="The word human, sent through German, Chinese and Hindi and back to English">
            {HOPS.map((hop, i) => (
              <li className="hop" data-tone={hop.tone} key={i}>
                <span className="hop-dot" aria-hidden="true" />
                <span className="hop-word" lang={hop.lang}>
                  {hop.word}
                </span>
              </li>
            ))}
          </ol>
          <p id="art-title" className="art-copy">
            Your text takes the same trip: German, Chinese, Hindi, then home again, rewritten to sound like a person
            wrote it.
          </p>
        </div>
      </section>

      <section className="auth-side">
        <form className="sheet auth-card" onSubmit={onSubmit} noValidate>
          <h1>{signingIn ? "Welcome back" : "Create your account"}</h1>
          <p className="auth-sub">{signingIn ? "Sign in to humanize your text." : "It takes a few seconds."}</p>

          <div className="seg" role="group" aria-label="Sign in or create an account">
            <button type="button" aria-pressed={signingIn} onClick={() => switchMode("signin")}>
              Sign in
            </button>
            <button type="button" aria-pressed={!signingIn} onClick={() => switchMode("signup")}>
              Create account
            </button>
          </div>

          {!signingIn && <Field label="Name (optional)" type="text" value={name} onChange={setName} autoComplete="name" />}
          <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" required />
          <Field
            label="Password"
            type="password"
            value={password}
            onChange={setPassword}
            autoComplete={signingIn ? "current-password" : "new-password"}
            required
          />

          {error && (
            <p className="msg msg-error" role="alert">
              {error.text}
              {error.code && <code className="msg-code">{error.code}</code>}
            </p>
          )}
          {info && (
            <p className="msg msg-info" role="status">
              {info}
            </p>
          )}

          <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
            {busy ? "One moment" : signingIn ? "Sign in" : "Create account"}
          </button>

          {signingIn && (
            <button className="btn-text forgot" type="button" onClick={onReset}>
              Forgot your password?
            </button>
          )}
        </form>
      </section>
    </main>
  );
}
