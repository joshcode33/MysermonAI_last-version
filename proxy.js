import { convexAuthNextjsProxy, nextjsProxyRedirect } from "@/lib/convexAuth";

// Pages publiques ; toutes les autres exigent une session Convex valide.
const PUBLIC_PATHS = new Set(["/", "/Connexion", "/inscription"]);
const AUTH_PAGES = new Set(["/Connexion", "/inscription"]);

export default convexAuthNextjsProxy(async (request, { isAuthenticated }) => {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/api/")) return;
  const authenticated = await isAuthenticated();
  if (!PUBLIC_PATHS.has(pathname) && !authenticated) {
    return nextjsProxyRedirect(request, "/Connexion");
  }
  if (AUTH_PAGES.has(pathname) && authenticated) {
    return nextjsProxyRedirect(request, "/dashboard");
  }
});

export const config = {
  matcher: ["/((?!auth(?:/|$)|_next/static|_next/image|favicon.ico).*)"],
};
