"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useSignInWithUsernamePassword } from "@convex-dev/auth/methods/username-password/react";
import { api } from "@/convex/_generated/api";
import AuthInput from "@/components/AuthInput";
import AuthLayout from "@/components/AuthLayout";
import { authErrorMessage } from "@/lib/authErrorMessage";

export default function ConnexionPage() {
  const { signIn, pending } = useSignInWithUsernamePassword(api.auth);
  const router = useRouter();
  const [message, setMessage] = useState(null);

  const onSubmit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setMessage(null);
    try {
      const result = await signIn({
        username: String(form.get("username") || "").trim(),
        password: String(form.get("password") || ""),
      });
      if (result.status !== "complete") {
        setMessage(authErrorMessage(result.userError));
        return;
      }
      router.replace("/dashboard");
    } catch (error) {
      console.error("Connexion impossible :", error);
      setMessage("Connexion impossible. Vérifie ton identifiant et réessaie.");
    }
  };

  return (
    <AuthLayout mode="login" title="Connectez-vous à votre espace" description="Retrouvez vos prédications, vos notes et vos outils de préparation.">
      <form onSubmit={onSubmit} className="space-y-5">
        <AuthInput label="Identifiant" name="username" autoComplete="username" required />
        <AuthInput label="Mot de passe" name="password" type="password" autoComplete="current-password" required />
        {message && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{message}</p>}
        <button type="submit" disabled={pending} className="flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 px-5 text-sm font-bold text-white disabled:opacity-60">
          {pending ? "Connexion…" : "Se connecter"}
        </button>
      </form>
      <p className="mt-8 text-center text-sm text-slate-500">
        Vous n’avez pas encore de compte ? <Link href="/inscription" className="font-bold text-violet-600">Créer un compte</Link>
      </p>
    </AuthLayout>
  );
}
