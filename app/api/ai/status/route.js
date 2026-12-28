import { NextResponse } from "next/server";
import { MODEL_CHOICES } from "@/lib/ai/models.js";

export const runtime = "nodejs";

export async function GET(request) {
  if (request.cookies.get("mysermon_session")?.value !== "1") {
    return NextResponse.json({ code: "unauthenticated", message: "Connexion requise." }, { status: 401 });
  }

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
