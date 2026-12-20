"use client";

import { useAuth } from "./AuthProvider";
import { AuthScreen } from "./AuthScreen";
import { Mark } from "./Seal";
import { Studio } from "./Studio";

function SetupNotice({ missing }: { missing: string[] }) {
  return (
    <main className="setup">
      <div className="sheet setup-card">
        <h1>Finish setting up Firebase</h1>
        <p>Nobody can sign in yet, because these environment variables are empty:</p>
        <ul>
          {missing.map((name) => (
            <li key={name}>
              <code>{name}</code>
            </li>
          ))}
        </ul>
        <p>
          Add them in Vercel (Project Settings, Environment Variables) or in <code>.env.local</code>, then redeploy.
          The values are in <code>.env.example</code>.
        </p>
      </div>
    </main>
  );
}

export function AppShell() {
  const auth = useAuth();

  switch (auth.status) {
    case "loading":
      return (
        <div className="splash" role="status">
          <Mark />
          <span className="sr-only">Loading</span>
        </div>
      );
    case "unconfigured":
      return <SetupNotice missing={auth.missing} />;
    case "signedOut":
      return <AuthScreen />;
    case "signedIn":
      return <Studio user={auth.user} />;
  }
}
