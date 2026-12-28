"use client";

import { useState } from "react";
import { useAction } from "@/lib/localConvex";
import { api } from "@/lib/localApi";
import { errorMessage } from "@/lib/sermonForm";
import ModelSelector from "@/components/ModelSelector";

export default function NoteAiPanel({
  contextType = "bible_note",
  reference = "",
  existingNotes = "",
  sermonTitle = "",
  onInsertToNotes,
  dark = false,
}) {
  const askNote = useAction(api.assistant.askNote);
  const [modelChoice, setModelChoice] = useState("auto");
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [reply, setReply] = useState(null);

  const submit = async (event) => {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      const data = await askNote({
        question: trimmed,
        contextType,
        reference,
        existingNotes,
        sermonTitle,
        modelChoice,
      });
      setReply(data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const cardCls = dark
    ? "rounded-xl border border-white/15 bg-white/5 p-4 text-slate-100"
    : "rounded-xl border border-slate-200 bg-slate-50 p-4 text-slate-800";

  const inputCls = dark
    ? "w-full rounded-lg border border-white/20 bg-slate-900 p-2.5 text-sm text-white placeholder:text-slate-400 outline-none focus:border-violet-400"
    : "w-full rounded-lg border border-slate-200 bg-white p-2.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-violet-500";

  return (
    <section className={cardCls} aria-label="Assistant IA pour vos notes">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold">
          {contextType === "preaching_note" ? "Assistant IA en prédication" : "Assistant IA sur ce passage"}
        </h3>
        <ModelSelector value={modelChoice} onChange={setModelChoice} dark={dark} compact />
      </div>

      <form onSubmit={submit} className="mt-3 space-y-2">
        <textarea
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          rows={2}
          maxLength={3000}
          placeholder="Posez une question ou décrivez ce dont vous avez besoin…"
          className={inputCls}
        />
        <div className="flex items-center justify-between gap-3">
          <span className={`text-xs ${dark ? "text-slate-400" : "text-slate-500"}`}>
            {modelChoice === "auto"
              ? "L'orchestrateur adapte le modèle et les tokens à la difficulté de la question."
              : `Modèle forcé : ${modelChoice === "gemini" ? "Gemini" : "OpenAI"}`}
          </span>
          <button
            type="submit"
            disabled={!question.trim() || busy}
            className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-bold text-white hover:bg-violet-700 disabled:opacity-50"
          >
            {busy ? "Analyse en cours…" : "Interroger l'IA"}
          </button>
        </div>
      </form>

      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-xs font-medium text-red-500">
          {error}
        </p>
      )}

      {reply && (
        <div className={`mt-3 space-y-2 rounded-lg border p-3 text-sm ${dark ? "border-white/15 bg-slate-900/70" : "border-slate-200 bg-white"}`}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className={dark ? "text-violet-300" : "text-violet-700"}>
              {reply.routing?.provider === "openai" ? "OpenAI" : "Gemini"} · {reply.routing?.model} · complexité{" "}
              {reply.routing?.complexity === "high" ? "élevée" : "faible"}
            </span>
            {reply.usage?.totalTokens > 0 && (
              <span className={dark ? "text-slate-400" : "text-slate-500"}>
                {reply.usage.totalTokens} tokens
              </span>
            )}
          </div>
          <p className="whitespace-pre-wrap leading-6">{reply.answer}</p>
          {reply.references?.length > 0 && (
            <p className={`text-xs ${dark ? "text-slate-400" : "text-slate-500"}`}>
              Références : {reply.references.join(" · ")}
            </p>
          )}
          {onInsertToNotes && (
            <button
              type="button"
              onClick={() => onInsertToNotes(reply.answer)}
              className="rounded-lg border border-violet-500/40 px-3 py-1.5 text-xs font-semibold text-violet-500 hover:bg-violet-500/10"
            >
              Ajouter à mes notes
            </button>
          )}
        </div>
      )}
    </section>
  );
}
