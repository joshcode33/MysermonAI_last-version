export function authErrorMessage(userError) {
  switch (userError?.error) {
    case "USER_NOT_FOUND":
      return "Aucun compte ne correspond à cet identifiant.";
    case "INVALID_CREDENTIALS":
      return "Identifiant ou mot de passe incorrect.";
    case "USERNAME_TAKEN":
      return "Cet identifiant est déjà utilisé.";
    case "USERNAME_TOO_SHORT":
      return `L’identifiant doit contenir au moins ${userError.minimumLength} caractères.`;
    case "USERNAME_TOO_LONG":
      return `L’identifiant doit contenir au plus ${userError.maximumLength} caractères.`;
    case "USERNAME_HAS_SURROUNDING_WHITESPACE":
      return "L’identifiant ne peut pas commencer ou finir par un espace.";
    case "USERNAME_HAS_INVALID_CHARACTERS":
      return "L’identifiant contient des caractères non autorisés.";
    case "PASSWORD_TOO_SHORT":
      return `Le mot de passe doit contenir au moins ${userError.minimumLength} caractères.`;
    case "PASSWORD_TOO_LONG":
      return `Le mot de passe doit contenir au plus ${userError.maximumLength} caractères.`;
    case "PASSWORD_HAS_SURROUNDING_WHITESPACE":
      return "Le mot de passe ne peut pas commencer ou finir par un espace.";
    case "PASSWORD_TOO_COMMON":
      return "Ce mot de passe est trop courant. Choisis-en un autre.";
    case "RATE_LIMITED":
      return `Trop de tentatives. Réessaie dans ${Math.ceil(userError.retryAfterMs / 1000)} secondes.`;
    case "OTHER_ERROR":
      console.error("Erreur Convex Auth :", userError.cause);
      return "Une erreur est survenue. Réessaie.";
    default:
      console.error("Erreur Convex Auth inattendue :", userError);
      return "Une erreur est survenue. Réessaie.";
  }
}
