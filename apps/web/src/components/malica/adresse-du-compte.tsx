/**
 * L'adresse du compte — la dire, la corriger, et attendre le geste qui la prouve.
 *
 * On entre dans Malica sans attendre : un e-mail de bienvenue prouve l'adresse quand la personne
 * touche son bouton. D'ici là, trois endroits en parlent, et aucun autre :
 *
 *   — `LigneDeLAdresse` : « Votre compte : … Modifier », là où une faute de frappe se voit ;
 *   — `AdresseAProuver` : au moment d'écrire au nom de la personne (inviter, mandater, ouvrir une
 *     clé). L'écran se relit seul, et le bouton s'ouvre dès que l'e-mail est touché ;
 *   — `BandeauDeLAdresse` : une ligne en tête de l'accueil, une fois les rappels par e-mail finis,
 *     ou quand quelqu'un d'autre a prouvé l'adresse que ce compte avait déclarée.
 *
 * Tous lisent la même réponse du serveur (`/auth/adresse`) : l'écran n'en déduit rien.
 */
import type { EtatDeLAdresse } from "@malica/socle/ports/auth";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { CadreArrivee } from "@/components/malica/cadre-arrivee";
import { SeDeconnecter } from "@/components/malica/se-deconnecter";
import { CLE_DE_L_ADRESSE, useAdresseDuCompte } from "@/hooks/use-adresse-du-compte";
import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLEchecAuth } from "@/lib/echec-d-authentification";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";

/** Une phrase qui porte une adresse : l'adresse se lit en gras, et de gauche à droite. */
function AvecAdresse({ cle, adresse }: { cle: MessageKey; adresse: string }) {
  const { t } = useI18n();
  const repere = "\u0000";
  const [avant, apres] = t(cle, { adresse: repere }).split(repere);
  return (
    <>
      {avant}
      <b dir="ltr" className="arv-adresse">
        {adresse}
      </b>
      {apres}
    </>
  );
}

/** « Renvoyer l'e-mail », et ce qu'il en est advenu. */
function RenvoyerLEmail({ className }: { className: string }) {
  const { t, locale } = useI18n();
  const renvoyer = useMutation({ mutationFn: () => office().auth.renvoyerConfirmation() });
  if (renvoyer.data === true) return <span role="status">{t("adresse.renvoye")}</span>;
  const echec = renvoyer.isError
    ? texteDeLEchecAuth(renvoyer.error, t, locale, "auth.error.unreachable")
    : renvoyer.data === false
      ? t("adresse.nonEnvoye")
      : null;
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={renvoyer.isPending}
        aria-busy={renvoyer.isPending || undefined}
        onClick={() => renvoyer.mutate()}
      >
        {t("adresse.renvoyer")}
      </button>
      {echec ? <span role="alert"> {echec}</span> : null}
    </>
  );
}

/** Le formulaire, plein écran : la nouvelle adresse, et le mot de passe quand le compte en a un. */
function EcranDeLAdresse({ etat, fermer }: { etat: EtatDeLAdresse; fermer: () => void }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [email, setEmail] = useState(etat.adresse ?? "");
  const [motDePasse, setMotDePasse] = useState("");
  const changer = useMutation({
    mutationFn: () => office().auth.changerDAdresse(email.trim(), motDePasse || undefined),
    onSuccess: (neuf) => {
      qc.setQueryData(CLE_DE_L_ADRESSE, neuf);
      void qc.invalidateQueries({ queryKey: ["compte"] });
      fermer();
    },
  });
  useSuperposition(true, fermer);
  return createPortal(
    <CadreArrivee retour={fermer}>
      <form
        className="arv-colonne arv-acces"
        data-changer-d-adresse
        onSubmit={(e) => {
          e.preventDefault();
          // Le portail reste dans l'arbre de l'écran qui l'ouvre : son formulaire ne doit pas partir.
          e.stopPropagation();
          changer.mutate();
        }}
      >
        <h1>{t("adresse.changer.titre")}</h1>
        <p className="arv-sous">{t("adresse.changer.sous")}</p>
        <label className="arv-champ">
          {t("auth.email")}
          <input
            type="email"
            value={email}
            required
            autoFocus
            autoComplete="email"
            inputMode="email"
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        {etat.mot_de_passe ? (
          <label className="arv-champ">
            {t("adresse.changer.motDePasse")}
            <input
              type="password"
              value={motDePasse}
              required
              autoComplete="current-password"
              onChange={(e) => setMotDePasse(e.target.value)}
            />
          </label>
        ) : null}
        {changer.isError ? (
          <p role="alert" className="arv-msg" data-ton="erreur">
            {texteDeLEchecAuth(changer.error, t, locale, "auth.error.unreachable")}
          </p>
        ) : null}
        <span className="arv-espace" />
        <button type="submit" className="arv-bouton" disabled={changer.isPending}>
          {changer.isPending ? t("auth.pending") : t("arrivee.continuer")}
        </button>
        <p className="arv-pied">
          <SeDeconnecter className="arv-lien" data-discret />
        </p>
      </form>
    </CadreArrivee>,
    document.body,
  );
}

function Modifier({ etat, className }: { etat: EtatDeLAdresse; className: string }) {
  const { t } = useI18n();
  const [ouvert, setOuvert] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOuvert(true)}>
        {t(etat.adresse ? "adresse.modifier" : "adresse.indiquer")}
      </button>
      {ouvert ? <EcranDeLAdresse etat={etat} fermer={() => setOuvert(false)} /> : null}
    </>
  );
}

/**
 * L'adresse et « Modifier », tant qu'elle peut encore se corriger. `children` : ce que l'écran met
 * à la place quand elle est prouvée.
 */
export function LigneDeLAdresse({
  dire,
  children = null,
}: {
  dire: (adresse: ReactNode) => ReactNode;
  children?: ReactNode;
}) {
  const etat = useAdresseDuCompte().data;
  if (!etat) return null;
  if (etat.confirmee) return children;
  return dire(
    <>
      {etat.adresse ? (
        <b dir="ltr" className="arv-adresse">
          {etat.adresse}
        </b>
      ) : null}{" "}
      <Modifier etat={etat} className="arv-lien" />
    </>,
  );
}

/** Un geste avant d'écrire à quelqu'un au nom de la personne. Rien, dès que l'adresse est prouvée. */
export function AdresseAProuver({
  etat,
  variante = "ecran",
}: {
  etat: EtatDeLAdresse | undefined;
  variante?: "arrivee" | "ecran";
}) {
  const { t } = useI18n();
  if (!etat?.attendue) return null;
  const arrivee = variante === "arrivee";
  const lien = arrivee ? "arv-lien" : "font-semibold text-foreground underline underline-offset-4";
  return (
    <div data-adresse-a-prouver className={arrivee ? "arv-geste" : "my-3 space-y-2 text-[13px]"}>
      <p role="status" className={arrivee ? "arv-msg" : "rounded-[12px] bg-secondary p-3"}>
        <b className="font-semibold">{t("adresse.geste.titre")}</b>
        <br />
        {etat.adresse ? (
          <AvecAdresse cle="adresse.geste.texte" adresse={etat.adresse} />
        ) : (
          t("adresse.geste.sansAdresse")
        )}
      </p>
      <p className={arrivee ? "arv-pied" : "flex flex-wrap items-center gap-x-4 gap-y-1"}>
        {etat.adresse ? (
          <>
            <RenvoyerLEmail className={lien} />
            {arrivee ? " · " : null}
          </>
        ) : null}
        <Modifier etat={etat} className={lien} />
      </p>
    </div>
  );
}

/**
 * Une ligne discrète, quand l'application est seule à pouvoir encore le dire. `toujours` : la page
 * d'une invitation, qui ne s'ouvre qu'à une adresse prouvée, n'attend pas la fin des rappels.
 */
export function BandeauDeLAdresse({ toujours = false }: { toujours?: boolean }) {
  const { t } = useI18n();
  const etat = useAdresseDuCompte({ attendre: toujours }).data;
  if (!etat || etat.confirmee || !(toujours || etat.bandeau || etat.rendue)) return null;
  const lien = "font-semibold text-foreground underline underline-offset-4";
  return (
    <div
      role="status"
      data-adresse-du-compte
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[18px] bg-secondary px-4 py-3 text-start text-[13px] leading-[1.5] text-text-2",
        toujours ? "mt-6" : "my-3",
      )}
    >
      <p className="min-w-0 flex-1 basis-64">
        {etat.adresse ? (
          <>
            {t("adresse.bandeau")} <span dir="ltr">{etat.adresse}</span>
          </>
        ) : (
          t(etat.rendue ? "adresse.bandeau.rendue" : "adresse.geste.sansAdresse", {
            adresse: etat.rendue ?? "",
          })
        )}
      </p>
      {etat.adresse ? <RenvoyerLEmail className={lien} /> : null}
      <Modifier etat={etat} className={lien} />
    </div>
  );
}
