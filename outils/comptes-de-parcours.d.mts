export interface ComptesDeParcours {
  motDePasse: string;
  dirigeant: { email: string; dossier: string };
  expert: { email: string; cabinet: string };
}
export function chargerComptes(env?: NodeJS.ProcessEnv): ComptesDeParcours;
