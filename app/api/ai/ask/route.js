import { NextResponse } from "next/server";
import { z } from "zod";
import { extractJson } from "@/convex/lib/ai/parse.js";
import { AiError, publicMessage } from "@/convex/lib/ai/errors.js";
import { buildSources } from "@/convex/lib/bible/sources.js";
import { classifyComplexity, routeModel } from "@/lib/ai/router.js";
import { createRoutedProvider } from "@/lib/ai/providers.js";

export const runtime = "nodejs";

const AskResponseSchema = z.object({
  answer: z.string().trim().min(1).max(6000),
  references: z.array(z.string().trim().min(1).max(80)).max(15).default([]),
  uncertainties: z.array(z.string().trim().min(1).max(500)).max(6).default([]),
});

const ASK_SYSTEM_PROMPT = `Tu es l'assistant biblique et pastoral de MySermon AI.
Tu aides l'utilisateur pendant la prise de notes bibliques ou la prédication.
Règles impératives :
1. N'invente jamais de texte biblique mot pour mot de mémoire ; cite uniquement des références précises (ex. « Jean 3:16 »).
2. Distingue clairement observation du texte, interprétation et application pratique.
3. Réponds en français, de manière claire et structurée pour pouvoir être reprise dans des notes.
4. Réponds uniquement par un objet JSON conforme au schéma demandé.`;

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

  const question = typeof body?.question === "string" ? body.question.trim() : "";
  const contextType = body?.contextType === "preaching_note" ? "preaching_note" : "bible_note";
  const reference = typeof body?.reference === "string" ? body.reference.trim().slice(0, 120) : "";
  const existingNotes = typeof body?.existingNotes === "string" ? body.existingNotes.trim().slice(0, 4000) : "";
  const sermonTitle = typeof body?.sermonTitle === "string" ? body.sermonTitle.trim().slice(0, 200) : "";
  const modelChoice = body?.modelChoice ?? "auto";

  if (!question || question.length > 3000) {
    return NextResponse.json({ code: "validation", message: "La question doit contenir entre 1 et 3 000 caractères." }, { status: 400 });
  }

  const retrieveNull = async (refs) => refs.map((ref) => ({ ref, verses: null }));

  try {
    const complexity = classifyComplexity({ task: "ask", prompt: `${reference} ${question}` });
    const route = routeModel({ choice: modelChoice, complexity, env: process.env });
    const provider = createRoutedProvider(route, process.env);

    const contextLines = [
      contextType === "preaching_note"
        ? `Contexte : Aide en mode prédication${sermonTitle ? ` (Sermon : « ${sermonTitle} »)` : ""}.`
        : "Contexte : Prise de notes bibliques personnelles.",
      reference ? `Passage / référence concernée : ${reference}` : "",
      existingNotes ? `Notes actuelles de l'utilisateur :\n<donnees_utilisateur>\n${existingNotes}\n</donnees_utilisateur>` : "",
      `Question ou besoin de l'utilisateur :\n<donnees_utilisateur>\n${question}\n</donnees_utilisateur>`,
      'Réponds en JSON avec les champs "answer" (string), "references" (tableau de références bibliques citées) et "uncertainties" (tableau de nuances éventuelles).',
    ]
      .filter(Boolean)
      .join("\n\n");

    const response = await provider.generate({
      system: ASK_SYSTEM_PROMPT,
      messages: [{ role: "user", content: contextLines }],
      jsonSchema: z.toJSONSchema(AskResponseSchema, { io: "input" }),
    });

    if (response.truncated) {
      throw new AiError("bad_response", "Réponse tronquée par la limite de tokens.");
    }

    let parsed;
    try {
      parsed = AskResponseSchema.parse(extractJson(response.text));
    } catch {
      throw new AiError("bad_response", "La réponse du modèle n'est pas au format JSON attendu.");
    }

    const traced = parsed.references.length
      ? await buildSources(parsed.references, retrieveNull)
      : { sources: [], warnings: [] };

    const promptTokens = response.usage?.promptTokens ?? 0;
    const completionTokens = response.usage?.completionTokens ?? 0;

    return NextResponse.json({
      answer: parsed.answer,
      references: parsed.references,
      uncertainties: parsed.uncertainties,
      citations: traced.sources,
      warnings: traced.warnings,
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
