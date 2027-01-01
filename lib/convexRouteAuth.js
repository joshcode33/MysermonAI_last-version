import { NextResponse } from "next/server";
import { isAuthenticatedNextjs } from "@/lib/convexAuth";

export async function requireConvexAuthentication() {
  if (await isAuthenticatedNextjs()) return null;
  return NextResponse.json(
    { code: "unauthenticated", message: "Connexion requise." },
    { status: 401 },
  );
}
