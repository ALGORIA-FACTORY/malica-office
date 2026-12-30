/**
 * L'arrivée de la comptabilité — la maquette du 13 décembre 2026 (« Arrivée du cabinet »).
 *
 * Quatre étapes qui ne bloquent rien : vérifier l'identité de l'espace, dire si l'on travaille
 * seul ou en équipe (et inviter), ouvrir ses clients, puis entrer dans Aujourd'hui. Rien n'est
 * saisi ici qui ne se saisisse déjà ailleurs : l'identité se corrige dans les Réglages, les
 * clients s'ajoutent dans Clients, l'équipe s'invite par le même formulaire que l'Équipe.
 *
 * L'arrivée vue est un fait du compte (`useArriveeVue`) : elle est marquée en entrant dans
 * Aujourd'hui, ou en passant les étapes, et l'écran ne revient plus.
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Check, UserRound, Users } from "lucide-react";
import { useState } from "react";

import { versionClient } from "@/capabilities/coque";
import { useCabinet } from "@/components/malica/cabinet-context";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { InviterLEquipe } from "@/components/malica/inviter-l-equipe";
import { MarqueRg } from "@/components/malica/office-ui";
import { useArriveeVue } from "@/hooks/use-arrivee-vue";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { nomDeLaPersonne } from "@/lib/nom-de-la-personne";
import { nomDuPays } from "@/lib/nom-du-pays";
import { roleDuCabinet } from "@/lib/role-lisible";
import { office } from "@/verticals/malica-office/composition";

type Etape = "verifier" | "equipe" | "clients" | "pret";

export const Route = createFileRoute("/_authenticated/cabinet/arrivee")({
  staticData: { titre: "cab.mer.titre" },
  // « Inviter un collaborateur » (Mise en route d'Aujourd'hui) rouvre l'arrivée à l'étape Équipe,
  // comme le prototype.
  validateSearch: (s: Record<string, unknown>): { etape?: "equipe" } =>
    s["etape"] === "equipe" ? { etape: "equipe" } : {},
  component: ArriveeDeLaComptabilite,
});

const ETAPES: Array<{ cle: Etape; libelle: MessageKey }> = [
  { cle: "verifier", libelle: "cab.arrivee.etape.verifier" },
  { cle: "equipe", libelle: "cab.arrivee.etape.equipe" },
  { cle: "clients", libelle: "cab.nav.clients" },
  { cle: "pret", libelle: "cab.arrivee.etape.pret" },
];

function ArriveeDeLaComptabilite() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const navigate = useNavigate();
  const arrivee = useArriveeVue();
  const acces = useMonAcces(org.id);
  const demandee = Route.useSearch().etape;
  const [etape, setEtape] = useState<Etape>(demandee ?? "verifier");
  const [enEquipe, setEnEquipe] = useState(demandee === "equipe");
  const [signaler, setSignaler] = useState(false);

  const profil = useQuery({
    queryKey: ["mon-profil"],
    queryFn: () => office().identity.monProfil(),
    staleTime: 10 * 60 * 1000,
  });

  const rang = ETAPES.findIndex((e) => e.cle === etape);

  const entrer = async () => {
    if (!arrivee.vue) arrivee.marquerVue();
    await navigate({ to: "/cabinet" });
  };

  return (
    <div className="cb-arrivee" role="main" aria-labelledby="cb-arrivee-titre">
      <aside className="cb-arrivee-cote">
        <p className="cb-arrivee-marque">
          <MarqueRg className="h-7 w-7" aria-hidden />
          <span>{t("brand.name")}</span>
        </p>
        <ol className="cb-arrivee-etapes">
          {ETAPES.map((e, i) => (
            <li
              key={e.cle}
              data-etat={i < rang ? "fait" : i === rang ? "courante" : "a-venir"}
              aria-current={i === rang ? "step" : undefined}
            >
              <span className="cb-arrivee-rang">{i < rang ? <Check size={14} /> : i + 1}</span>
              <span className="cb-arrivee-etape">{t(e.libelle)}</span>
            </li>
          ))}
        </ol>
        <p className="cb-arrivee-pied">{t("cab.arrivee.pied")}</p>
      </aside>

      <section className="cb-arrivee-corps">
        <div className="cb-arrivee-colonne">
          {etape === "verifier" ? (
            <>
              <div className="cb-arrivee-bandeau">
                <MarqueRg className="h-6 w-6 flex-none" aria-hidden />
                <span>
                  <strong>{t("cab.arrivee.verifier.titre")}</strong>
                  <span>{t("cab.arrivee.verifier.sous")}</span>
                </span>
              </div>
              <h1 id="cb-arrivee-titre" className="cb-arrivee-nom">
                {org.name}
              </h1>
              <dl className="cb-arrivee-fiche">
                <div>
                  <dt>{t("cab.identite.matricule")}</dt>
                  <dd className="num">{org.legalId ?? t("cab.identite.vide")}</dd>
                </div>
                <div>
                  <dt>{roleDuCabinet(acces.data?.role, t)}</dt>
                  <dd>{nomDeLaPersonne(profil.data) ?? "—"}</dd>
                </div>
                <div>
                  <dt>{t("cab.arrivee.pays")}</dt>
                  <dd>
                    {nomDuPays(org.jurisdiction, locale)} · {org.currency}
                  </dd>
                </div>
              </dl>
              <button
                type="button"
                className="cb-bouton cb-arrivee-action"
                data-plein=""
                onClick={() => setEtape("equipe")}
              >
                {t("cab.arrivee.juste")}
              </button>
              <button type="button" className="cb-arrivee-lien" onClick={() => setSignaler(true)}>
                {t("cab.arrivee.signaler")}
              </button>
              {signaler ? (
                <SignalerALaTour cabinetId={org.id} onFermer={() => setSignaler(false)} />
              ) : null}
            </>
          ) : null}

          {etape === "equipe" ? (
            <>
              <h1 id="cb-arrivee-titre" className="cb-arrivee-question">
                {t("cab.arrivee.equipe.titre")}
              </h1>
              <div className="cb-arrivee-choix">
                <button type="button" aria-pressed={!enEquipe} onClick={() => setEnEquipe(false)}>
                  <UserRound size={20} aria-hidden />
                  <strong>{t("cab.arrivee.seul")}</strong>
                  <span>{t("cab.arrivee.seul.detail")}</span>
                </button>
                <button type="button" aria-pressed={enEquipe} onClick={() => setEnEquipe(true)}>
                  <Users size={20} aria-hidden />
                  <strong>{t("cab.arrivee.enEquipe")}</strong>
                  <span>{t("cab.arrivee.enEquipe.detail")}</span>
                </button>
              </div>
              {enEquipe ? <InviterLEquipe /> : null}
              <button
                type="button"
                className="cb-bouton cb-arrivee-action"
                data-plein=""
                onClick={() => setEtape("clients")}
              >
                {t("arrivee.continuer")}
              </button>
            </>
          ) : null}

          {etape === "clients" ? (
            <>
              <h1 id="cb-arrivee-titre" className="cb-arrivee-question">
                {t("cab.arrivee.clients.titre")}
              </h1>
              <p className="cb-arrivee-texte">{t("cab.arrivee.clients.texte")}</p>
              <button
                type="button"
                className="cb-bouton cb-arrivee-action"
                data-plein=""
                onClick={async () => {
                  if (!arrivee.vue) arrivee.marquerVue();
                  await navigate({ to: "/cabinet/clients" });
                }}
              >
                {t("cab.arrivee.clients.ouvrir")}
              </button>
              <button type="button" className="cb-arrivee-lien" onClick={() => setEtape("pret")}>
                {t("arrivee.plusTard")}
              </button>
            </>
          ) : null}

          {etape === "pret" ? (
            <>
              <h1 id="cb-arrivee-titre" className="cb-arrivee-question">
                {t("cab.arrivee.pret.titre")}
              </h1>
              <p className="cb-arrivee-texte">{t("cab.arrivee.pret.texte")}</p>
              <button
                type="button"
                className="cb-bouton cb-arrivee-action"
                data-plein=""
                onClick={() => void entrer()}
              >
                {t("cab.arrivee.ouvrir")}
              </button>
            </>
          ) : null}
        </div>
      </section>
    </div>
  );
}

/**
 * « Signaler une erreur à la Tour » (maquette 12) : la fiche est celle que la Tour a
 * ouverte, c'est donc à elle de la corriger. Le message part par le canal des
 * signalements, que la Tour lit ; rien d'autre (ni pièce ni montant) n'est joint.
 */
function SignalerALaTour({ cabinetId, onFermer }: { cabinetId: string; onFermer: () => void }) {
  const { t } = useI18n();
  const [message, setMessage] = useState("");
  const envoi = useMutation({
    mutationFn: () =>
      office().signalements.deposer({
        tenantId: cabinetId,
        versionClient: versionClient(),
        appareil: typeof navigator === "undefined" ? null : navigator.userAgent.slice(0, 300),
        ou: "/cabinet/arrivee",
        message: message.trim(),
      }),
  });
  return (
    <FenetreDuGeste
      titre={t("cab.arrivee.signaler")}
      lede={t("cab.arrivee.signaler.lede")}
      onFermer={onFermer}
    >
      {envoi.isSuccess ? (
        <>
          <p role="status" className="cb-fen-note">
            {t("cab.arrivee.signaler.merci")}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="cb-bouton" data-plein="" onClick={onFermer}>
              {t("common.fermer")}
            </button>
          </div>
        </>
      ) : (
        <form
          className="cb-formulaire"
          onSubmit={(e) => {
            e.preventDefault();
            envoi.mutate();
          }}
        >
          <label className="cb-champ-bloc">
            {t("cab.arrivee.signaler.champ")}
            <textarea
              className="cb-champ"
              rows={5}
              maxLength={2000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </label>
          {envoi.isError ? (
            <p role="alert" className="cb-fen-alerte">
              {texteDeLErreur(
                envoi.error,
                "routes/_authenticated/cabinet.arrivee",
                t("common.error"),
              )}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="cb-bouton" onClick={onFermer}>
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              className="cb-bouton"
              data-plein=""
              disabled={message.trim() === "" || envoi.isPending}
            >
              {t("cab.arrivee.signaler.envoyer")}
            </button>
          </div>
        </form>
      )}
    </FenetreDuGeste>
  );
}
