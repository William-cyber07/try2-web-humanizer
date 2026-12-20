"use client";

import { onIdTokenChanged, signOut as firebaseSignOut, type User } from "firebase/auth";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { getFirebaseAuth, missingFirebaseConfig } from "@/lib/firebase";

export type AuthState =
  | { status: "loading" }
  | { status: "unconfigured"; missing: string[] }
  | { status: "signedOut" }
  | { status: "signedIn"; user: User; version: number };

interface AuthContextValue {
  state: AuthState;
  refresh: () => void;
}

const AuthContext = createContext<AuthContextValue>({ state: { status: "loading" }, refresh: () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  // Starts as "loading" on the server and in the browser alike, so the first
  // paint matches. Firebase is only touched after the page has loaded.
  const [state, setState] = useState<AuthState>({ status: "loading" });

  // Firebase changes the user object in place (for example when the name is saved)
  // and doesn't always announce it. Bumping the version makes React draw it again.
  const refresh = useCallback(() => {
    setState((s) => (s.status === "signedIn" ? { ...s, version: s.version + 1 } : s));
  }, []);

  useEffect(() => {
    const auth = getFirebaseAuth();
    if (!auth) {
      setState({ status: "unconfigured", missing: missingFirebaseConfig() });
      return;
    }
    let version = 0;
    return onIdTokenChanged(auth, (user) => {
      setState(user ? { status: "signedIn", user, version: ++version } : { status: "signedOut" });
    });
  }, []);

  const value = useMemo(() => ({ state, refresh }), [state, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  return useContext(AuthContext).state;
}

/** Call after changing the signed-in user's profile, so the screen shows the new details. */
export function useRefreshAuth(): () => void {
  return useContext(AuthContext).refresh;
}

export async function signOut(): Promise<void> {
  const auth = getFirebaseAuth();
  if (auth) await firebaseSignOut(auth);
}
