// Runs once when the Next.js server starts. The Node-only scheduler lives in a separate file and is
// imported inside this exact `NEXT_RUNTIME` check so the Edge build drops it.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./instrumentation-node");
  }
}
