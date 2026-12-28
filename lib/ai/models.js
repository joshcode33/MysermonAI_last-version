export const MODEL_CHOICES = [
  {
    id: "auto",
    label: "Automatique (orchestration)",
    shortLabel: "Auto",
    description: "Choisit Gemini ou OpenAI selon la complexité de la question et le coût en tokens.",
  },
  {
    id: "gemini",
    label: "Gemini",
    shortLabel: "Gemini",
    description: "gemini-4-hydrogen (rapide pour questions simples, raisonnement avancé si complexe).",
  },
  {
    id: "openai",
    label: "OpenAI",
    shortLabel: "OpenAI",
    description: "gpt-4o-mini (questions simples) ou gpt-4o (questions complexes).",
  },
];

export const VALID_MODEL_CHOICES = new Set(MODEL_CHOICES.map((m) => m.id));

export function normalizeModelChoice(value) {
  return VALID_MODEL_CHOICES.has(value) ? value : "auto";
}
