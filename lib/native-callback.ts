/**
 * native-callback.ts — the deep link that brings Google sign-in back into the
 * Android app (mobile/, Capacitor).
 *
 * Google refuses to sign in inside an app's web view, so in the app the OAuth
 * page opens in a Chrome Custom Tab, and Supabase sends the browser back to
 * NATIVE_AUTH_CALLBACK instead of https://…/auth/callback. Android hands that
 * address to the app (the intent filter in AndroidManifest.xml), and
 * components/layout/native-app-bridge.tsx loads /auth/callback in the web
 * view with the same query string, where the PKCE code is exchanged exactly as
 * on the web: the code verifier was stored by the web view, so only the web
 * view can finish it.
 *
 * NATIVE_AUTH_CALLBACK must be in Supabase → Authentication → URL
 * Configuration → Redirect URLs, or Supabase falls back to the Site URL and
 * the sign-in ends in Chrome instead of the app.
 *
 * Pure and dependency-free so the test runner can import it.
 */

export const NATIVE_SCHEME = "net.xoxocom.agentix";
export const NATIVE_AUTH_CALLBACK = `${NATIVE_SCHEME}://auth/callback`;

/**
 * The in-app path for a deep link, or null when it is not our sign-in
 * callback. Only the query string is carried over and the path is fixed, so
 * a crafted link can never send the web view anywhere but /auth/callback.
 */
export function callbackPathFromDeepLink(url: string): string | null {
  if (!url.startsWith(NATIVE_AUTH_CALLBACK)) return null;
  const rest = url.slice(NATIVE_AUTH_CALLBACK.length);
  // "net.xoxocom.agentix://auth/callbackevil" is not ours.
  if (rest !== "" && !rest.startsWith("?") && !rest.startsWith("#")) return null;
  const query = rest.startsWith("?") ? rest.slice(1).split("#")[0] : "";
  const params = new URLSearchParams(query);
  const kept = new URLSearchParams();
  // What Supabase sends back: the PKCE code, or an error and its description.
  for (const key of ["code", "error", "error_code", "error_description"]) {
    const v = params.get(key);
    if (v !== null) kept.set(key, v);
  }
  const qs = kept.toString();
  return qs ? `/auth/callback?${qs}` : "/auth/callback";
}
