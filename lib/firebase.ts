// Browser-side Firebase setup. The config is public by design: it only says
// which Firebase project to talk to. What protects the app is the login itself
// and the server-side token check in lib/auth.ts.
//
// Each NEXT_PUBLIC_ variable must be written out in full below. Next.js swaps
// them in at build time, and it can only find ones spelled out like this.

import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";

const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

/** Names of the Firebase variables that are still empty (for the setup screen). */
export function missingFirebaseConfig(): string[] {
  const names: Record<keyof typeof config, string> = {
    apiKey: "NEXT_PUBLIC_FIREBASE_API_KEY",
    authDomain: "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN",
    projectId: "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
    appId: "NEXT_PUBLIC_FIREBASE_APP_ID",
  };
  return (Object.keys(config) as Array<keyof typeof config>).filter((k) => !config[k]).map((k) => names[k]);
}

let cached: Auth | null = null;

/** Created on first use, in the browser only, so building the site never needs the keys. */
export function getFirebaseAuth(): Auth | null {
  if (missingFirebaseConfig().length > 0) return null;
  if (!cached) {
    const app = getApps().length ? getApp() : initializeApp(config);
    cached = getAuth(app);
  }
  return cached;
}
