import { NextResponse } from "next/server";
import { validateParams } from "@/convex/lib/ai/params.js";
import { runSermonGeneration } from "@/convex/lib/ai/orchestrator.js";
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

  const checked = validateParams(body?.params);
  if (!checked.ok) {
    return NextResponse.json({ code: "validation", message: checked.message, fields: checked.fields }, { status: 400 });
  }

  const retrievePassages = async (refs) => refs.map((ref) => ({ ref, verses: null }));

  try {
    const complexity = classifyComplexity({ task: "sermon", params: checked.params });
    const route = routeModel({ choice: body?.modelChoice, complexity, env: process.env });
    const provider = createRoutedProvider(route, process.env);

    const result = await runSermonGeneration(checked.params, {
      provider,
      maxAttempts: Number(process.env.AI_MAX_ATTEMPTS || 2),
      retrievePassages,
    });

    const promptTokens = result.usage?.promptTokens ?? 0;
    const completionTokens = result.usage?.completionTokens ?? 0;

    return NextResponse.json({
      result,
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
