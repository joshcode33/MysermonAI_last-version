"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useSignUpWithUsernamePassword } from "@convex-dev/auth/methods/username-password/react";
import { DEFAULT_MIN_PASSWORD_LENGTH } from "@convex-dev/auth/methods/username-password";
import { api } from "@/convex/_generated/api";
import { useMutation } from "@/lib/convex";
import AuthInput from "@/components/AuthInput";
import AuthLayout from "@/components/AuthLayout";
import { authErrorMessage } from "@/lib/authErrorMessage";

export default function InscriptionPage() {
  const { signUp, pending } = useSignUpWithUsernamePassword(api.auth);
  const updateProfile = useMutation(api.users.updateProfile);
  const router = useRouter();
  const [message, setMessage] = useState(null);

  const onSubmit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (form.get("password") !== form.get("confirmPassword")) {
      setMessage("Les mots de passe ne correspondent pas.");
      return;
    }
    if (String(form.get("password")).length < DEFAULT_MIN_PASSWORD_LENGTH) {
      setMessage(`Utilisez au moins ${DEFAULT_MIN_PASSWORD_LENGTH} caractères.`);
      return;
    }
    setMessage(null);
    try {
      const username = String(form.get("username") || "").trim();
      const result = await signUp({ username, password: String(form.get("password") || "") });
      if (result.status !== "complete") {
        setMessage(authErrorMessage(result.userError));
        return;
      }
      try {
        await updateProfile({
          displayName: String(form.get("name") || "").trim() || username,
        });
      } catch (error) {
        console.error("Le compte est créé, mais le profil n’a pas pu être initialisé :", error);
      }
      router.replace("/dashboard");
    } catch (error) {
      console.error("Inscription impossible :", error);
      setMessage("Inscription impossible. Réessaie avec un autre identifiant.");
    }
  };

  return (
    <AuthLayout mode="register" title="Créez votre compte" description="Préparez des prédications mieux structurées avec MySermon AI.">
      <form onSubmit={onSubmit} className="space-y-4">
        <AuthInput label="Nom complet" name="name" autoComplete="name" required />
        <AuthInput label="Identifiant" name="username" autoComplete="username" required />
        <AuthInput label="Mot de passe" name="password" type="password" autoComplete="new-password" minLength={DEFAULT_MIN_PASSWORD_LENGTH} required />
        <AuthInput label="Confirmer le mot de passe" name="confirmPassword" type="password" autoComplete="new-password" required />
        <label className="flex gap-3 text-xs leading-5 text-slate-500">
          <input type="checkbox" name="terms" required className="mt-1 accent-violet-600" />
          <span>J’accepte les conditions d’utilisation et la politique de confidentialité.</span>
        </label>
        {message && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{message}</p>}
        <button type="submit" disabled={pending} className="flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 px-5 text-sm font-bold text-white disabled:opacity-60">
          {pending ? "Création du compte…" : "Créer mon compte"}
        </button>
      </form>
      <p className="mt-7 text-center text-sm text-slate-500">
        Vous avez déjà un compte ? <Link href="/Connexion" className="font-bold text-violet-600">Se connecter</Link>
      </p>
    </AuthLayout>
  );
}
