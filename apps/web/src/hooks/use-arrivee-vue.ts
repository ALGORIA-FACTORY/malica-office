/**
 * L'arrivée vue — un fait du COMPTE (UX-06 / ONB-30).
 *
 * L'écran de présentation ne se rejoue ni à la reconnexion ni sur un autre
 * appareil : « cette personne l'a vue » vit dans son profil
 * (`identity.profiles.arrivee_vue_le`), lu sous la même clé que « Mon nom »
 * (`["mon-profil"]`) — une seule requête pour tout le profil.
 *
 * Le serveur est la seule mémoire. Il n'y a pas de copie dans le stockage de
 * l'appareil : elle redonnerait l'écran à qui change d'appareil, ce que cette
 * décision supprime. Tant que le serveur n'a pas répondu (chargement, échec),
 * `chargee` vaut faux et on ne présente rien : on ne devine pas. Une copie
 * remise par le cache de l'appareil, périmée par construction, ne compte pas
 * comme une réponse : on attend sa relecture (A-01).
 *
 * L'écriture se fait une fois. Elle est vue aussitôt dans le cache partagé,
 * pour que l'accueil ne renvoie pas à l'arrivée pendant que la requête part ;
 * si elle échoue, le cache garde « vue » pour la session (l'écran ne boucle
 * pas) et le serveur, resté à « non vue », la présentera une dernière fois à
 * la prochaine ouverture.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { MonProfil } from "@malica/socle/ports/repositories";

import { office } from "@/verticals/malica-office/composition";

export interface ArriveeVue {
  /** Le serveur a répondu : `vue` est un fait, pas une supposition. */
  chargee: boolean;
  vue: boolean;
}

export function useArriveeVue(): ArriveeVue & { marquerVue: () => void } {
  const qc = useQueryClient();
  const profil = useQuery({
    queryKey: ["mon-profil"],
    queryFn: () => office().identity.monProfil(),
    staleTime: 5 * 60_000,
  });
  const chargee = profil.isSuccess && !profil.isStale;
  const vue = profil.data?.arrivee_vue === true;

  const ecrire = useMutation({
    mutationFn: () => office().identity.marquerMonArriveeVue(),
    onMutate: () => {
      const avant = qc.getQueryData<MonProfil | null>(["mon-profil"]);
      // Le cache partagé porte le fait même quand le profil n'existe pas encore.
      qc.setQueryData<MonProfil>(["mon-profil"], {
        prenom: avant?.prenom ?? null,
        nom: avant?.nom ?? null,
        display_name: avant?.display_name ?? null,
        cote_du_plus: avant?.cote_du_plus ?? "droite",
        arrivee_vue: true,
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["mon-profil"] }),
  });

  return {
    chargee,
    vue,
    marquerVue: () => {
      if (vue) return;
      ecrire.mutate();
    },
  };
}

/**
 * Faut-il présenter l'arrivée ? Quatre conditions, et il faut toutes les
 * réunir : un dossier qui n'a jamais reçu de pièce, tenu par son titulaire,
 * une présentation que CE COMPTE n'a jamais écartée — lue sur le serveur —, et
 * une société qui n'est pas archivée : l'arrivée mène à des gestes d'écriture
 * qu'une archive ne propose plus (re-test F-21).
 */
export function arriveeAPresenter(etat: {
  dossierNeuf: boolean;
  titulaire: boolean;
  archivee: boolean;
  arrivee: ArriveeVue;
}): boolean {
  return (
    etat.dossierNeuf &&
    etat.titulaire &&
    !etat.archivee &&
    etat.arrivee.chargee &&
    !etat.arrivee.vue
  );
}
