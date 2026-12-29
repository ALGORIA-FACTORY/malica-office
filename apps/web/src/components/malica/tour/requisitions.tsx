/**
 * Tour › Support : les réquisitions d'une autorité (maquette approuvée le 25 décembre 2026).
 *
 * Deux opérateurs signent avant toute remise : la base refuse la seconde signature à celui qui a déposé.
 * Servir remet l'INVENTAIRE des pièces, avec leurs empreintes, jamais leur contenu ; la remise s'inscrit au
 * journal du client. L'écran montre l'état que la base rend et transmet les gestes.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { enregistrerUnFichier } from "@/capabilities/enregistrer-un-fichier";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useI18n } from "@/i18n";
import { classeurXlsx, type Ligne } from "@/lib/classeur-xlsx";
import { quantite } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import type {
  AutoriteRequerante,
  OrganisationEmettrice,
  PorteeDeRequisition,
  RequisitionDeLaTour,
  RequisitionServie,
} from "@malica/socle/ports/repositories";

import { ChoisirUneOrganisation } from "./choisir-une-organisation";
import {
  BOUTON,
  CARTE,
  CHAMP,
  SECONDAIRE,
  TEXTE,
  TITRE,
  OU,
  dateLisible,
  useRetour,
} from "./commun";
import { Marque } from "./ui";

const CLE = ["tour-requisitions"] as const;
const AUTORITES = [
  "recette_des_finances",
  "controle_fiscal",
  "justice",
  "cnil_inpdp",
  "client_lui_meme",
] as const satisfies readonly AutoriteRequerante[];
const PORTEES = [
  "metadonnees",
  "archive",
  "pieces",
] as const satisfies readonly PorteeDeRequisition[];

export function LesRequisitions() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const requisitions = useQuery({ queryKey: CLE, queryFn: () => office().tour.requisitions() });
  const { data } = requisitions;
  const [nouvelle, setNouvelle] = useState(false);
  const poser = (liste: RequisitionDeLaTour[]) => qc.setQueryData(CLE, liste);
  return (
    <section className="space-y-4" aria-labelledby="requisitions-titre">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="requisitions-titre" className={TITRE}>
          {t("tour.requisitions.titre")}
        </h2>
        <button
          type="button"
          aria-expanded={nouvelle}
          onClick={() => setNouvelle(!nouvelle)}
          className={`${SECONDAIRE} min-h-[44px]`}
        >
          {t(nouvelle ? "common.cancel" : "tour.requisitions.nouvelle")}
        </button>
      </div>
      <LectureEnEchec lectures={[requisitions]} ou={`${OU}/requisitions`} />
      {nouvelle ? (
        <NouvelleRequisition
          surDepot={(liste) => {
            poser(liste);
            setNouvelle(false);
          }}
        />
      ) : null}
      {data?.length === 0 && !nouvelle ? (
        <p className={TEXTE}>{t("tour.requisitions.aucune")}</p>
      ) : null}
      {(data ?? []).map((r) => (
        <UneRequisition key={r.id} requisition={r} poser={poser} />
      ))}
    </section>
  );
}

function etatDe(r: RequisitionDeLaTour) {
  if (r.servie_le) return { cle: "tour.requisitions.etat.servie", ton: "ok" } as const;
  if (r.expiree) return { cle: "tour.requisitions.etat.expiree", ton: "stop" } as const;
  if (r.approuve_par) return { cle: "tour.requisitions.etat.prete", ton: "info" } as const;
  return { cle: "tour.requisitions.etat.a_signer", ton: "warn" } as const;
}

function UneRequisition({
  requisition: r,
  poser,
}: {
  requisition: RequisitionDeLaTour;
  poser: (liste: RequisitionDeLaTour[]) => void;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const signer = useGesteUnique({
    mutationFn: () => office().tour.signerRequisition(r.id),
    onSuccess: (liste) => {
      setRetour(t("tour.fait"));
      poser(liste);
    },
    onError: echec,
  });
  const servir = useGesteUnique({
    mutationFn: async () => {
      const remise = await office().tour.servirRequisition(r.id);
      await enregistrerUnFichier(await classeurDe(remise), `inventaire-${r.reference}.xlsx`);
      return remise;
    },
    onSuccess: (remise) =>
      setRetour(t("tour.requisitions.remise", { count: quantite(String(remise.pieces), locale) })),
    onError: echec,
    onSettled: () => qc.invalidateQueries({ queryKey: CLE }),
  });
  const etat = etatDe(r);
  const faits = [
    [t("tour.requisitions.autorite"), t(`tour.requisitions.autorite.${r.autorite}`)],
    [t("tour.requisitions.reference"), r.reference],
    [t("tour.requisitions.portee"), t(`tour.requisitions.portee.${r.portee}`)],
    [t("tour.requisitions.echeance"), dateLisible(r.close_le)],
    [t("tour.requisitions.premiere"), `${r.depose_par}, ${dateLisible(r.ouverte_le)}`],
    [
      t("tour.requisitions.seconde"),
      r.approuve_par && r.approuve_le ? `${r.approuve_par}, ${dateLisible(r.approuve_le)}` : "—",
    ],
  ] as const;
  return (
    <article className={CARTE} data-requisition={r.id}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className={TITRE}>{r.societe}</h3>
        <Marque ton={etat.ton}>{t(etat.cle)}</Marque>
      </div>
      <dl className="grid gap-4 border-t border-border pt-3 sm:grid-cols-3">
        {faits.map(([libelle, valeur]) => (
          <div key={libelle} className="min-w-0">
            <dt className="text-[12px] text-muted-foreground">{libelle}</dt>
            <dd className="break-words text-[13px] font-medium">
              <bdi>{valeur}</bdi>
            </dd>
          </div>
        ))}
      </dl>
      <p className={TEXTE}>{r.motif}</p>
      {!r.expiree && r.approuve_par ? (
        <>
          <button
            type="button"
            disabled={servir.isPending}
            onClick={() => servir.mutate()}
            className={`${BOUTON} min-h-[44px]`}
          >
            {t("tour.requisitions.servir")}
          </button>
          <p className={TEXTE}>{t("tour.requisitions.journal")}</p>
        </>
      ) : null}
      {!r.expiree && !r.approuve_par ? (
        r.depose_par_moi ? (
          <p className={TEXTE}>{t("tour.requisitions.autreOperateur")}</p>
        ) : (
          <button
            type="button"
            disabled={signer.isPending}
            onClick={() => signer.mutate()}
            className={`${SECONDAIRE} min-h-[44px]`}
          >
            {t("tour.requisitions.signer")}
          </button>
        )
      ) : null}
      {retour ? (
        <p role={role} className={classe}>
          {retour}
        </p>
      ) : null}
    </article>
  );
}

/** L'inventaire remis, en classeur : une ligne par pièce, avec les noms de colonnes que la base rend. */
async function classeurDe(remise: RequisitionServie): Promise<Blob> {
  const colonnes = Object.keys(remise.inventaire[0] ?? { piece_id: null });
  const lignes: Ligne[] = [
    { cellules: colonnes, gras: true },
    ...remise.inventaire.map((p) => ({
      cellules: colonnes.map((c) => (p[c] == null ? null : String(p[c]))),
    })),
  ];
  return classeurXlsx(
    "Inventaire",
    lignes,
    colonnes.map(() => 24),
  );
}

function NouvelleRequisition({ surDepot }: { surDepot: (liste: RequisitionDeLaTour[]) => void }) {
  const { t } = useI18n();
  const { retour, echec, classe, role } = useRetour();
  const [organisation, setOrganisation] = useState<OrganisationEmettrice | null>(null);
  const [autorite, setAutorite] = useState<AutoriteRequerante>(AUTORITES[0]);
  const [portee, setPortee] = useState<PorteeDeRequisition>(PORTEES[0]);
  const [reference, setReference] = useState("");
  const [closeLe, setCloseLe] = useState("");
  const [motif, setMotif] = useState("");
  const deposer = useGesteUnique({
    mutationFn: (o: OrganisationEmettrice) =>
      office().tour.deposerRequisition({
        organisationId: o.organisation_id,
        autorite,
        portee,
        reference: reference.trim(),
        motif: motif.trim(),
        closeLe,
      }),
    onSuccess: surDepot,
    onError: echec,
  });
  const prete =
    organisation !== null &&
    reference.trim() !== "" &&
    motif.trim() !== "" &&
    closeLe !== "" &&
    !deposer.isPending;
  const champ = `${CHAMP} mt-1 min-h-[44px] w-full`;
  return (
    <form
      className={CARTE}
      onSubmit={(e) => {
        e.preventDefault();
        if (prete) deposer.mutate(organisation);
      }}
    >
      <ChoisirUneOrganisation choisie={organisation} choisir={setOrganisation} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-[12.5px]">
          {t("tour.requisitions.autorite")}
          <select
            value={autorite}
            onChange={(e) => setAutorite(e.target.value as AutoriteRequerante)}
            className={champ}
          >
            {AUTORITES.map((a) => (
              <option key={a} value={a}>
                {t(`tour.requisitions.autorite.${a}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[12.5px]">
          {t("tour.requisitions.portee")}
          <select
            value={portee}
            onChange={(e) => setPortee(e.target.value as PorteeDeRequisition)}
            className={champ}
          >
            {PORTEES.map((p) => (
              <option key={p} value={p}>
                {t(`tour.requisitions.portee.${p}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[12.5px]">
          {t("tour.requisitions.reference")}
          <input
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            className={champ}
          />
        </label>
        <label className="text-[12.5px]">
          {t("tour.requisitions.echeance")}
          <input
            type="date"
            value={closeLe}
            onChange={(e) => setCloseLe(e.target.value)}
            className={champ}
          />
        </label>
      </div>
      <label className="block text-[12.5px]">
        {t("common.motif")}
        <input value={motif} onChange={(e) => setMotif(e.target.value)} className={champ} />
      </label>
      <button type="submit" disabled={!prete} className={`${BOUTON} min-h-[44px]`}>
        {t("tour.requisitions.deposer")}
      </button>
      {retour ? (
        <p role={role} className={classe}>
          {retour}
        </p>
      ) : null}
    </form>
  );
}
