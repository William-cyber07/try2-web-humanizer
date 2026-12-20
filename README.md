# HumanizeAI

Paste text, and it travels English → German → Chinese → Hindi → English, then gets a final rewrite so it reads like a person wrote it. Every step shows up on screen as soon as it finishes.

Built with Next.js (App Router) and TypeScript, Firebase email login, and Google's free Gemini models. It deploys to Vercel's free plan.

## Run it on your computer

You need Node 22 and a free Gemini key.

1. Get a key at [aistudio.google.com](https://aistudio.google.com) with **Get API key**. No card needed.
2. Install and configure:

   ```bash
   npm install
   cp .env.example .env.local      # Windows: copy .env.example .env.local
   ```

3. Open `.env.local` and paste your key after `GEMINI_API_KEY=`. The Firebase values are already filled in from your old `humanizer.html`.
4. Check the Firebase side. In the [Firebase console](https://console.firebase.google.com), open the project (`humanizer-88066`), go to **Authentication → Sign-in method**, and make sure **Email/password** is on. If it's off, "Create account" fails.
5. Start it:

   ```bash
   npm run dev
   ```

   Open <http://localhost:3000> (not the Network address the terminal prints), create an account, and run the example text.

Other commands: `npm test` (81 tests), `npm run typecheck`, `npm run build`.

## Move it into your existing repo

The old project was Python plus one HTML file. This one replaces all of it, so clear the old files out first.

```bash
git clone https://github.com/William-cyber07/try2-web-humanizer   # skip if you already have it
cd try2-web-humanizer
git checkout -b nextjs-rebuild

# remove the old app (the old vercel.json would break the new one)
git rm index.py humanizer.html requirements.txt vercel.json

# unzip humanizeai-next.zip so package.json sits next to the .git folder
git add -A
git commit -m "Rebuild on Next.js and TypeScript"
git push -u origin nextjs-rebuild
```

Vercel builds a preview of any pushed branch, so you can try it before merging into `main`.

## Deploy on Vercel

1. In Vercel, **Add New → Project** and import the repo. If you reuse the old Vercel project, open **Settings → Build and Deployment** and change **Framework Preset** to **Next.js**.
2. Add these under **Environment Variables** *before* the first deploy:

   | Name | Value |
   | --- | --- |
   | `GEMINI_API_KEY` | your key from AI Studio (never put `NEXT_PUBLIC_` in front of it) |
   | `NEXT_PUBLIC_FIREBASE_API_KEY` | from `.env.example` |
   | `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | from `.env.example` |
   | `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | from `.env.example` |
   | `NEXT_PUBLIC_FIREBASE_APP_ID` | from `.env.example` |

   Variables that start with `NEXT_PUBLIC_` are baked in when the site is built, so after changing one, redeploy.

3. In the Firebase console, check **Authentication → Sign-in method → Email/Password** is on.
4. Deploy, then open `https://your-site.vercel.app/api/health`. You should see `"status":"ok"`, `"geminiKey":true` and `"firebaseProject":true`. It only reports yes or no, never the values.

If sign-in mentions an unauthorized domain, add your Vercel domain under **Firebase → Authentication → Settings → Authorized domains**.

### Optional settings

| Name | Default | What it does |
| --- | --- | --- |
| `DAILY_RUN_LIMIT` | `10` | Runs per signed-in user per day (UTC) |
| `GLOBAL_DAILY_LIMIT` | `100` | Runs per day for everyone together |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | empty | Exact, shared run counters (see below) |
| `GEMINI_MODEL` | see below | Use one model for every step |
| `GEMINI_TRANSLATE_MODEL` | see below | Use one model for the four translations only |
| `GEMINI_THINKING_LEVEL` | `low` | Set to `off` to stop sending a thinking level |

## How it works

```text
browser                         POST /api/humanize                       Google
  │  1. send text + Firebase login token ─▶ app/api/humanize/route.ts
  │                                         2. lib/auth.ts      check the token
  │                                         3. lib/rateLimit.ts count the run
  │                                         4. lib/gemini.ts ──────────────▶ Gemini (once per step)
  │ ◀── one JSON line per finished step ────┘
  ▼
lib/ndjson.ts reads the lines ─▶ lib/runState.ts folds them into state ─▶ components/Relay.tsx draws them
```

A few ideas worth knowing:

- **Streaming.** The server answers with *NDJSON*: one JSON object per line, sent the moment a step finishes. That is how each translation appears while the next one is still running. The browser uses `fetch` and reads the body in pieces, because `EventSource` cannot send a login header.
- **Login without a secret.** Firebase signs every login token with one of Google's public keys. The server downloads those keys, checks the signature, then checks the token was issued for *your* Firebase project and hasn't expired. Without this check, anyone who found the API URL could spend your Gemini quota.
- **One reducer.** `lib/runState.ts` turns the stream of events into the screen's state (idle, working, done, failed). It is plain TypeScript with tests, which is why the UI code stays small.
- **Model fallback.** Free models come and go. `lib/gemini.ts` keeps a short list per job and moves to the next model when one is missing or out of daily quota.

### Where things live

| Path | What it does |
| --- | --- |
| `app/api/humanize/route.ts` | The one endpoint that does the work |
| `app/api/health/route.ts` | Yes/no setup check |
| `lib/pipeline.ts` | The fixed relay (stages, languages) and the event types |
| `lib/prompts.ts` | Translation and rewrite prompts |
| `lib/gemini.ts` | Gemini client: model list, retries, error messages |
| `lib/auth.ts` | Login token check |
| `lib/authErrors.ts` | Turns a Firebase sign-in error into words for the screen |
| `lib/rateLimit.ts` | Daily limits (memory, or Upstash) |
| `lib/runState.ts`, `lib/ndjson.ts` | Turn the stream into screen state |
| `components/Studio.tsx` | The main screen: input, run, stop |
| `components/Relay.tsx`, `Seal.tsx` | The stations and the stamp |
| `components/AuthScreen.tsx`, `AuthProvider.tsx` | Sign-in screen and login state |
| `app/globals.css` | All styling; colours and fonts are variables at the top |
| `tests/` | 59 tests for the server logic and the relay state |

## Limits and security

- The Gemini key exists only on the server.
- Every request needs a valid Firebase login. Each person gets `DAILY_RUN_LIMIT` runs a day, and the whole site gets `GLOBAL_DAILY_LIMIT`. Anyone can make an account, so the **global limit is what really protects your free quota**.
- Without Upstash, counters live in the server's memory. Vercel may run several copies and restarts them now and then, so the limits are *approximate*. For exact limits, create a free database at [upstash.com](https://upstash.com) and add its REST URL and token.
- A failed run still counts toward the daily limit. If you are testing, raise `DAILY_RUN_LIMIT` temporarily.
- No wildcard CORS (the old backend allowed every website), and security headers are set in `next.config.ts`.
- Pasted text goes to the model inside `<text>` tags with an instruction to treat it as content. That reduces prompt-injection tricks but cannot rule them out.
- Texts are capped at 6,000 characters, and a run stops cleanly after 280 seconds. Pressing **Stop** or closing the tab cancels the Gemini call in progress.

**Privacy.** In the version of Google's [Gemini API terms](https://ai.google.dev/gemini-api/terms) I read, the free tier may use what you send to improve Google's products, human reviewers may read it, and Google asks you not to submit sensitive, confidential or personal information. Check the current terms, and tell anyone who uses your site.

## Models

| Job | Tried in this order |
| --- | --- |
| Translations | `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-3.6-flash` |
| Final rewrite | `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.5-flash-lite` |

These were the free-tier models on Google's pricing page when this was written (November 2026). `GEMINI_MODEL` goes to the front of both lists. `gemini-2.5-flash`, which the earlier draft used, may not be available to new keys.

## Troubleshooting

- **"Finish setting up Firebase" screen.** The `NEXT_PUBLIC_FIREBASE_…` variables are missing. Add them, then redeploy.
- **"None of the Gemini models are available to this API key."** Set `GEMINI_MODEL` to a model that AI Studio lists for your key, then redeploy.
- **"Gemini's free-tier rate limit is busy" or "Today's free Gemini quota is used up."** The free tier has per-minute and per-day caps that Google changes. Wait a minute, or try again after midnight Pacific time.
- **Vercel rejects `maxDuration = 300`.** Change it to `60` in `app/api/humanize/route.ts`. Long texts may then time out, so keep them short.
- **`npm audit` shows high-severity warnings for `@grpc/grpc-js` inside `firebase`, and warnings for the test runner.** The first lives in Firestore code this app never loads, since it only uses Firebase Auth in the browser. The second affects only `npm test` on your machine. I held back from major upgrades I could not test here; `npm audit fix --force` would upgrade Firebase and Vitest.
- **The terminal says "Blocked cross-origin request to Next.js dev resource /_next/hmr".** You opened the app through the Network address (something like `http://192.168.1.20:3000`). Open `http://localhost:3000` instead. The warning only stops live reload. To use the other address, add it to `allowedDevOrigins` in `next.config.ts` and restart `npm run dev`.

### Error codes on the sign-in screen

Some sign-in problems can only be fixed in Firebase or Google Cloud, so the screen shows the error code under its message. Find the code here:

| Code | What to change |
| --- | --- |
| `auth/operation-not-allowed` | In the Firebase console, open **Authentication → Sign-in method**, turn on **Email/password** and save. |
| `auth/admin-restricted-operation` | Open **Authentication → Settings → User actions** and allow sign-ups. |
| `auth/configuration-not-found` | Open **Authentication** and choose **Get started**, then turn on Email/password as above. |
| `auth/invalid-api-key` or `auth/api-key-not-valid…` | `NEXT_PUBLIC_FIREBASE_API_KEY` is wrong, or the Firebase project was deleted. Copy the web app config from **Project settings → General → Your apps** (make a new Firebase project if the old one is gone), update `.env.local`, then restart `npm run dev`. |
| `auth/requests-from-referer…` | The API key's website restrictions leave out this address. In [Google Cloud → APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials), add `http://localhost:3000/*` and your Vercel domain. |
| `auth/requests-to-this-api…` | The API key's API restrictions leave out sign-in. In the same place, allow **Identity Toolkit API**. |
| Anything else | Press F12 and open **Console** for the full error, or open **Network**, click the red `accounts:signUp` request and read its **Response**. |

## Ideas for later

Require a verified email before a first run, add a small admin page for the daily counts, or save past results to Firestore.
