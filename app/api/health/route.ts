export const dynamic = "force-dynamic";

// Open /api/health in a browser after deploying to see whether the server has
// what it needs. It reports yes/no only, never the values.
export function GET() {
  return Response.json(
    {
      status: "ok",
      geminiKey: Boolean(process.env.GEMINI_API_KEY),
      firebaseProject: Boolean(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID),
      sharedLimits: Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
