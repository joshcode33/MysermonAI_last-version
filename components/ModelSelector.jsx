"use client";

import { useEffect, useState } from "react";
import { MODEL_CHOICES } from "@/lib/ai/models";

export default function ModelSelector({ value, onChange, dark = false, compact = false }) {
  const [status, setStatus] = useState(null);

  useEffect(() => {
    let active = true;
    fetch("/api/ai/status")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.providers) setStatus(data.providers);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const baseSelect = dark
    ? "border-white/20 bg-slate-900 text-slate-100 focus:border-violet-400"
    : "border-slate-200 bg-white text-slate-800 focus:border-violet-500";

  return (
    <div className={compact ? "flex flex-wrap items-center gap-2" : "space-y-1.5"}>
      <label className={`flex items-center gap-2 text-xs font-semibold ${dark ? "text-slate-300" : "text-slate-600"}`}>
        <span>Modèle IA</span>
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold outline-none ${baseSelect}`}
        >
          {MODEL_CHOICES.map((choice) => {
            const unavailable =
              (choice.id === "gemini" && status && !status.gemini?.configured) ||
              (choice.id === "openai" && status && !status.openai?.configured);
            return (
              <option key={choice.id} value={choice.id}>
                {choice.label}
                {unavailable ? " (non configuré)" : ""}
              </option>
            );
          })}
        </select>
      </label>
      {!compact && (
        <p className={`text-xs ${dark ? "text-slate-400" : "text-slate-500"}`}>
          {MODEL_CHOICES.find((c) => c.id === value)?.description}
        </p>
      )}
    </div>
  );
}
