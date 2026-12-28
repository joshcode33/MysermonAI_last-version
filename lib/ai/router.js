import { AiError } from "../../convex/lib/ai/errors.js";
import { normalizeModelChoice } from "./models.js";

const HIGH_COMPLEXITY_PATTERNS = [
  /\b(ex[eé]g[eè]se|herm[eé]neutique|th[eé]ologi|doctrin|apolog[eé]tique)\b/i,
  /\b(contexte\s+(historique|litt[eé]raire|culturel)|arri[eè]re[- ]plan)\b/i,
  /\b(plan\s+de\s+sermon|pr[eé]dication|hom[eé]l[eé]tique|structure|esquisse)\b/i,
  /\b(compar|diff[eé]rence|parall[eè]le|synth[eè]se|approfondi|d[eé]taill[eé]|analys)\b/i,
  /\b(grec|h[eé]breu|aram[eé]en|original|manuscrit|traductions?)\b/i,
];

function countReferences(text) {
  const matches = text.match(/\b(?:[1-3]\s+)?[A-ZÀ-Ÿa-zà-ÿ']+\s+\d{1,3}:\d{1,3}\b/g);
  return matches ? matches.length : 0;
}

/**
 * Évalue la complexité d'une requête pour décider du modèle et du budget de tokens.
 * Retourne { level: "low" | "high", score: number, reason: string }.
 */
export function classifyComplexity({ task = "assistant", prompt = "", action = "", params = null, historyLength = 0 }) {
  if (task === "sermon") {
    const isDetailed = params?.detailLevel === "detaille" || (params?.pointsCount ?? 3) >= 4 || (params?.durationMinutes ?? 30) >= 45;
    return {
      level: "high",
      score: isDetailed ? 5 : 4,
      reason: "Génération structurée d'une prédication complète",
    };
  }

  if (task === "suggest") {
    if (["shorten", "simplify"].includes(action) && prompt.length < 120) {
      return { level: "low", score: 1, reason: "Ajustement bref de section" };
    }
    if (["expand", "regenerate", "illustrate"].includes(action) || prompt.length >= 120) {
      return { level: "high", score: 3, reason: `Retravail approfondi de section (${action})` };
    }
    return { level: "low", score: 2, reason: "Ajustement ciblé de section" };
  }

  const text = String(prompt || "").trim();
  let score = 0;
  const reasons = [];

  if (text.length > 240) {
    score += 2;
    reasons.push("demande longue");
  }
  if ((text.match(/\?/g) ?? []).length >= 2) {
    score += 1;
    reasons.push("questions multiples");
  }
  if (countReferences(text) >= 2) {
    score += 1;
    reasons.push("plusieurs passages bibliques");
  }
  if (historyLength >= 6) {
    score += 1;
    reasons.push("historique de conversation dense");
  }
  for (const pattern of HIGH_COMPLEXITY_PATTERNS) {
    if (pattern.test(text)) {
      score += 2;
      reasons.push("analyse théologique ou structurelle");
      break;
    }
  }

  if (score >= 2) {
    return {
      level: "high",
      score,
      reason: reasons.join(", ") || "Question complexe nécessitant un raisonnement approfondi",
    };
  }
  return {
    level: "low",
    score,
    reason: "Question directe à faible coût en tokens",
  };
}

/**
 * Sélectionne le fournisseur (gemini ou openai), le modèle exact et le niveau de réflexion/tokens.
 */
export function routeModel({ choice = "auto", complexity, env = process.env }) {
  const requestedChoice = normalizeModelChoice(choice);
  const hasGemini = Boolean(env.GEMINI_API_KEY?.trim());
  const hasOpenAi = Boolean(env.OPENAI_API_KEY?.trim());

  if (!hasGemini && !hasOpenAi) {
    throw new AiError(
      "config",
      "Aucune clé API IA n'est configurée sur le serveur (GEMINI_API_KEY ou OPENAI_API_KEY).",
      { retryable: false }
    );
  }

  const isHigh = complexity?.level === "high";

  const pickGemini = () => {
    if (!hasGemini) {
      throw new AiError("config", "GEMINI_API_KEY n'est pas défini sur le serveur.", { retryable: false });
    }
    return {
      requestedChoice,
      provider: "gemini",
      model: env.GEMINI_MODEL?.trim() || "gemini-4-hydrogen",
      thinkingLevel: isHigh ? "HIGH" : "LOW",
      maxOutputTokens: isHigh ? 6000 : 1400,
      complexity: complexity.level,
      reason: complexity.reason,
    };
  };

  const pickOpenAi = () => {
    if (!hasOpenAi) {
      throw new AiError("config", "OPENAI_API_KEY n'est pas défini sur le serveur.", { retryable: false });
    }
    return {
      requestedChoice,
      provider: "openai",
      model: isHigh ? (env.OPENAI_HIGH_MODEL?.trim() || "gpt-4o") : (env.OPENAI_LOW_MODEL?.trim() || "gpt-4o-mini"),
      thinkingLevel: null,
      maxOutputTokens: isHigh ? 4096 : 1200,
      complexity: complexity.level,
      reason: complexity.reason,
    };
  };

  if (requestedChoice === "gemini") return pickGemini();
  if (requestedChoice === "openai") return pickOpenAi();

  // Mode Auto :
  // - Question simple (low) -> Gemini (gemini-4-hydrogen, LOW thinking) si disponible, sinon OpenAI gpt-4o-mini.
  // - Question complexe (high) -> OpenAI (gpt-4o) si disponible, sinon Gemini (gemini-4-hydrogen, HIGH thinking).
  if (isHigh) {
    return hasOpenAi ? pickOpenAi() : pickGemini();
  }
  return hasGemini ? pickGemini() : pickOpenAi();
}
