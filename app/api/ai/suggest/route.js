import { NextResponse } from "next/server";
import { proposeSection } from "@/convex/lib/ai/section.js";
import { AiError, publicMessage } from "@/convex/lib/ai/errors.js";
import { classifyComplexity, routeModel } from "@/lib/ai/router.js";
import { createRoutedProvider } from "@/lib/ai/providers.js";

export const runtime = "nodejs";

export async function POST(request) {
  if (request.cookies.get("mysermon_session")?.value !== "1") {
    return NextResponse.json({ code: "unauthenticated", message: "Connexion requise." }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ code: "validation", message: "Requête JSON invalide." }, { status: 400 });
  }

  const { content, path, action = "regenerate", instruction = "", modelChoice = "auto" } = body ?? {};
  if (!content || !path) {
    return NextResponse.json({ code: "validation", message: "Sermon ou section manquant." }, { status: 400 });
  }

  try {
    const complexity = classifyComplexity({ task: "suggest", action, prompt: instruction });
    const route = routeModel({ choice: modelChoice, complexity, env: process.env });
    const provider = createRoutedProvider(route, process.env);

    const out = await proposeSection({
      content,
      path,
      action,
      instruction,
      provider,
      maxAttempts: Number(process.env.AI_MAX_ATTEMPTS || 2),
    });

    const promptTokens = out.usage?.promptTokens ?? 0;
    const completionTokens = out.usage?.completionTokens ?? 0;

    return NextResponse.json({
      value: out.value,
      routing: route,
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
      },
    });
  } catch (error) {
    const code = error instanceof AiError ? error.code : "internal";
    const status = code === "validation" ? 400 : code === "config" ? 503 : code === "quota" ? 429 : 500;
    const message = error instanceof AiError && (code === "config" || code === "quota") ? error.message : publicMessage(error);
    return NextResponse.json({ code, message }, { status });
  }
}
