import test from "node:test";
import assert from "node:assert/strict";
import { classifyComplexity, routeModel } from "../lib/ai/router.js";
import { normalizeModelChoice } from "../lib/ai/models.js";
import { AiError } from "../convex/lib/ai/errors.js";

test("normalizeModelChoice : accepte auto, gemini, openai et replie sinon sur auto", () => {
  assert.equal(normalizeModelChoice("auto"), "auto");
  assert.equal(normalizeModelChoice("gemini"), "gemini");
  assert.equal(normalizeModelChoice("openai"), "openai");
  assert.equal(normalizeModelChoice("anthropic"), "auto");
  assert.equal(normalizeModelChoice(undefined), "auto");
});

test("classifyComplexity : question simple -> low, analyse théologique -> high, sermon -> high", () => {
  const simple = classifyComplexity({ task: "ask", prompt: "Où se trouve Jean 3:16 ?" });
  assert.equal(simple.level, "low");

  const deep = classifyComplexity({
    task: "assistant",
    prompt: "Fais une exégèse détaillée du contexte historique de Romains 8:28 et compare avec le texte grec.",
  });
  assert.equal(deep.level, "high");

  const sermon = classifyComplexity({
    task: "sermon",
    params: { pointsCount: 4, detailLevel: "detaille", durationMinutes: 45 },
  });
  assert.equal(sermon.level, "high");

  const shortEdit = classifyComplexity({ task: "suggest", action: "shorten", prompt: "Raccourcis cette phrase." });
  assert.equal(shortEdit.level, "low");
});

test("routeModel : en mode auto, faible complexité -> Gemini, forte complexité -> OpenAI quand les deux clés existent", () => {
  const env = { GEMINI_API_KEY: "gem-test", OPENAI_API_KEY: "oai-test" };

  const lowRoute = routeModel({ choice: "auto", complexity: { level: "low", reason: "Simple" }, env });
  assert.equal(lowRoute.provider, "gemini");
  assert.equal(lowRoute.model, "gemini-4-hydrogen");
  assert.equal(lowRoute.thinkingLevel, "LOW");

  const highRoute = routeModel({ choice: "auto", complexity: { level: "high", reason: "Complexe" }, env });
  assert.equal(highRoute.provider, "openai");
  assert.equal(highRoute.model, "gpt-4o");
  assert.equal(highRoute.thinkingLevel, null);
});

test("routeModel : respecte le choix explicite gemini ou openai et ajuste les tokens", () => {
  const env = { GEMINI_API_KEY: "gem-test", OPENAI_API_KEY: "oai-test" };

  const forcedGeminiHigh = routeModel({ choice: "gemini", complexity: { level: "high", reason: "Complexe" }, env });
  assert.equal(forcedGeminiHigh.provider, "gemini");
  assert.equal(forcedGeminiHigh.thinkingLevel, "HIGH");
  assert.equal(forcedGeminiHigh.maxOutputTokens, 6000);

  const forcedOpenAiLow = routeModel({ choice: "openai", complexity: { level: "low", reason: "Simple" }, env });
  assert.equal(forcedOpenAiLow.provider, "openai");
  assert.equal(forcedOpenAiLow.model, "gpt-4o-mini");
  assert.equal(forcedOpenAiLow.maxOutputTokens, 1200);
});

test("routeModel : lève AiError(config) si aucune clé ou la clé demandée manque", () => {
  assert.throws(
    () => routeModel({ choice: "auto", complexity: { level: "low", reason: "Simple" }, env: {} }),
    (err) => err instanceof AiError && err.code === "config"
  );
  assert.throws(
    () => routeModel({ choice: "openai", complexity: { level: "low", reason: "Simple" }, env: { GEMINI_API_KEY: "g" } }),
    (err) => err instanceof AiError && err.code === "config"
  );
});
