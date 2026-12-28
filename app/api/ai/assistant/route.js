import { NextResponse } from "next/server";
import { runAssistant } from "@/convex/lib/ai/assistant.js";
import { createAssistantTools } from "@/convex/lib/ai/assistantTools.js";
import { AiError, publicMessage } from "@/convex/lib/ai/errors.js";
import { parseReference, formatReference } from "@/convex/lib/bible/reference.js";
import { buildSources } from "@/convex/lib/bible/sources.js";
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

  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  const history = Array.isArray(body?.history) ? body.history : [];
  const modelChoice = body?.modelChoice ?? "auto";
  if (!prompt || prompt.length > 4000) {
    return NextResponse.json({ code: "validation", message: "Le message doit contenir entre 1 et 4 000 caractères." }, { status: 400 });
  }

  const retrieveNull = async (refs) => refs.map((ref) => ({ ref, verses: null }));

  try {
    const complexity = classifyComplexity({ task: "assistant", prompt, historyLength: history.length });
    const route = routeModel({ choice: modelChoice, complexity, env: process.env });
    const provider = createRoutedProvider(route, process.env);

    const tools = createAssistantTools({
      provider,
      searchBible: async () => ({
        kind: "unavailable",
        translation: null,
        results: [],
        warnings: [{ code: "no_translation", message: "Aucune édition biblique active n'est installée." }],
      }),
      semanticSearchBible: async () => ({ kind: "unavailable", results: [], sources: [], warnings: [] }),
      getPassage: async ({ reference }) => {
        const parsed = parseReference(reference);
        if (!parsed.ok) return { ok: false, error: parsed.error, sources: [], warnings: [] };
        return {
          ok: false,
          reference: formatReference(parsed.ref),
          error: "Aucune édition biblique active n'est installée pour récupérer le texte complet.",
          sources: [{ reference: formatReference(parsed.ref) }],
          warnings: [{ code: "no_translation", message: "Aucune édition biblique active n'est disponible." }],
        };
      },
      findRelatedVerses: async () => ({ kind: "unavailable", translation: null, results: [], warnings: [] }),
      analyzeContext: async ({ reference }) => {
        const parsed = parseReference(reference);
        return {
          ok: false,
          reference: parsed.ok ? formatReference(parsed.ref) : reference,
          error: "Aucune édition biblique active n'est installée.",
          sources: [],
          warnings: [],
        };
      },
      verifyReferences: async ({ references }) => {
        const traced = await buildSources(references.slice(0, 12), retrieveNull);
        return { sources: traced.sources, warnings: traced.warnings, references: traced.sources.map((s) => s.reference) };
      },
      saveSermon: async ({ title }) => ({
        savedToPersonalLibrary: false,
        title,
        note: "Utilisez « Créer un sermon » pour enregistrer un sermon complet.",
      }),
    });

    const result = await runAssistant({ prompt, history, provider, tools });
    const traced = result.references.length
      ? await buildSources(result.references, retrieveNull)
      : { sources: [], warnings: [] };

    const promptTokens = result.usage?.promptTokens ?? 0;
    const completionTokens = result.usage?.completionTokens ?? 0;

    return NextResponse.json({
      answer: result.answer,
      references: result.references,
      citations: traced.sources,
      warnings: [...result.warnings, ...traced.warnings],
      provider: result.provider,
      model: result.model,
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
