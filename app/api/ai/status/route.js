import { NextResponse } from "next/server";
import { MODEL_CHOICES } from "@/lib/ai/models.js";
import { requireConvexAuthentication } from "@/lib/convexRouteAuth";

export const runtime = "nodejs";

export async function GET() {
  const authFailure = await requireConvexAuthentication();
  if (authFailure) return authFailure;

  return NextResponse.json({
    providers: {
      gemini: {
        configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
        model: process.env.GEMINI_MODEL?.trim() || "gemini-4-hydrogen",
      },
      openai: {
        configured: Boolean(process.env.OPENAI_API_KEY?.trim()),
        lowModel: process.env.OPENAI_LOW_MODEL?.trim() || "gpt-4o-mini",
        highModel: process.env.OPENAI_HIGH_MODEL?.trim() || "gpt-4o",
      },
    },
    choices: MODEL_CHOICES,
  });
}
