/**
 * L'origine du fournisseur d'encodage et de lecture (Model Studio), un seul
 * endroit pour la tirer de `QWEN_BASE_URL`.
 *
 * `infra/env.exemple` fixe la variable avec le suffixe du mode compatible
 * (`…/compatible-mode/v1`), `.env.example` l'attend sans. Chaque appelant
 * ajoute son propre chemin (`/compatible-mode/v1/embeddings`, chemin natif de
 * la lecture, `/api/v1/services/embeddings/…`) : s'il part d'une valeur qui
 * porte déjà le suffixe, l'adresse se double et le fournisseur répond 404.
 *
 * On accepte donc l'une et l'autre forme, avec ou sans barre finale, et l'on
 * ne garde que l'origine. Les scripts de `db/corpus` importent ce fichier tel
 * quel : il ne dépend de rien.
 */
export function origineQwen(base: string): string {
  return base
    .trim()
    .replace(/\/+$/u, "")
    .replace(/\/compatible-mode(\/.*)?$/u, "");
}
