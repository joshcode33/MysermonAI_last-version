import { NextResponse } from "next/server";

// Pages publiques ; tout le reste exige une session locale.
const PUBLIC_PATHS = new Set(["/", "/Connexion", "/inscription"]);
const AUTH_PAGES = new Set(["/Connexion", "/inscription"]);

export function proxy(request) {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/api/")) return NextResponse.next();

  const authenticated = request.cookies.get("mysermon_session")?.value === "1";
  if (!PUBLIC_PATHS.has(pathname) && !authenticated) {
    return NextResponse.redirect(new URL("/Connexion", request.url));
  }
  if (AUTH_PAGES.has(pathname) && authenticated) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!.*\\..*|_next).*)", "/", "/(api|trpc)(.*)"] };
