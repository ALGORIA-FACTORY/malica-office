/**
 * Tour › Suivi des lectures : ce qui attend, le chemin d'une pièce, et ce qu'une recette doit atteindre
 * avant de lire seule. Trois onglets, une seule entrée de menu (maquette approuvée le 25 décembre 2026).
 *
 * L'écran ne calcule ni ne décide : l'alerte, la cause et le refus viennent de la base. Le parcours d'une
 * pièce ne porte aucun montant ; il demande un motif, et la consultation s'inscrit au journal d'audit.
 */
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useI18n, type MessageKey } from "@/i18n";
import { quantite } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import type {
  ControleDansLeParcours,
  EtapeDuParcours,
  LectureEnAttente,
  OrganisationEmettrice,
  ParcoursDUnePiece,
  SeuilDeLecture,
} from "@malica/socle/ports/repositories";

import { ChoisirUneOrganisation } from "./choisir-une-organisation";
import {
  BOUTON,
  CARTE,
  CHAMP,
  TEXTE,
  TITRE,
  OU,
  dateLisible,
  ltr,
  useRetour,
  montantTape,
} from "./commun";
import { duree } from "./duree";
import { BandeauDeChiffres, Marque, PuceDeFiltre, Squelette, Tableau, Vide } from "./ui";

const ONGLETS = ["attente", "piece", "seuils"] as const;
type Onglet = (typeof ONGLETS)[number];

export function LeSuiviDesLectures() {
  const { t } = useI18n();
  const [onglet, setOnglet] = useState<Onglet>("attente");
  return (
    <div className="space-y-6">
      <div role="group" aria-label={t("tour.menu.suivi")} className="flex flex-wrap gap-2">
        {ONGLETS.map((o) => (
          <PuceDeFiltre
            key={o}
            libelle={t(`tour.suivi.onglet.${o}`)}
            actif={onglet === o}
            onClick={() => setOnglet(o)}
          />
        ))}
      </div>
      {onglet === "attente" ? <EnAttente /> : onglet === "piece" ? <Parcours /> : <Seuils />}
    </div>
  );
}

/* ------------------------------------------------------------------ en attente -- */

/** L'état d'un travail de lecture : son mot, et sa couleur de fonction. */
const ETATS: Record<string, { libelle: MessageKey; ton: "stop" | "warn" | "info" | "neutre" }> = {
  a_faire: { libelle: "tour.suivi.etat.a_faire", ton: "warn" },
  en_cours: { libelle: "tour.suivi.etat.en_cours", ton: "info" },
  en_panne: { libelle: "tour.suivi.etat.en_panne", ton: "stop" },
  en_erreur: { libelle: "tour.suivi.etat.en_erreur", ton: "stop" },
  abandonne: { libelle: "tour.suivi.etat.abandonne", ton: "stop" },
  epuise: { libelle: "tour.suivi.etat.epuise", ton: "stop" },
  refuse: { libelle: "tour.suivi.etat.refuse", ton: "neutre" },
};

function EnAttente() {
  const { t, locale } = useI18n();
  const attente = useQuery({
    queryKey: ["tour-lectures-en-attente"],
    queryFn: () => office().tour.lecturesEnAttente(),
    refetchInterval: 60_000,
  });
  const { data, isPending } = attente;
  const panne = <LectureEnEchec lectures={[attente]} ou={`${OU}/suivi-des-lectures`} />;
  if (isPending) return <Squelette />;
  if (!data) return panne;
  if (data.length === 0)
    return (
      <>
        {panne}
        <Vide titre={t("tour.suivi.vide")} texte={t("tour.suivi.vide.texte")} />
      </>
    );
  const alertes = data.filter((l) => l.alerte);
  const pieces = data.reduce((n, l) => n + l.pieces, 0);
  const dossiers = new Set(alertes.map((l) => l.tenant_id)).size;
  const plusAncienne = Math.max(0, ...alertes.map((l) => l.plus_ancienne_min));
  const n = (v: number) => quantite(String(v), locale);
  return (
    <>
      {panne}
      <BandeauDeChiffres
        chiffres={[
          { cle: "pieces", libelle: t("tour.suivi.pieces"), valeur: n(pieces) },
          { cle: "dossiers", libelle: t("tour.suivi.dossiers"), valeur: n(dossiers), ton: "warn" },
          {
            cle: "ancienne",
            libelle: t("tour.suivi.ancienne"),
            valeur: plusAncienne > 0 ? duree(plusAncienne * 60_000, t, locale) : "—",
            ton: plusAncienne > 0 ? "stop" : undefined,
          },
        ]}
      />
      <section className={CARTE}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className={TITRE}>{t("tour.suivi.parDossier")}</h2>
          <p className={TEXTE}>
            {t("tour.suivi.alerteApres", {
              minutes: n(Math.min(...data.map((l) => l.seuil_min))),
            })}
          </p>
        </div>
        <Tableau
          legende={t("tour.suivi.parDossier")}
          colonnes={[
            { libelle: t("tour.suivi.col.dossier") },
            { libelle: t("tour.col.etat") },
            { libelle: t("tour.suivi.col.cause") },
            { libelle: t("tour.suivi.col.pieces"), fin: true },
            { libelle: t("tour.suivi.col.depuis"), fin: true },
          ]}
        >
          {data.map((l) => (
            <LigneEnAttente key={`${l.tenant_id}-${l.etat}-${l.motif ?? ""}`} ligne={l} />
          ))}
        </Tableau>
      </section>
    </>
  );
}

function LigneEnAttente({ ligne: l }: { ligne: LectureEnAttente }) {
  const { t, locale } = useI18n();
  const etat = ETATS[l.etat];
  return (
    <tr data-lecture-en-attente={l.etat}>
      <td className="font-medium">{l.dossier}</td>
      <td>
        <Marque ton={etat?.ton ?? "neutre"}>{etat ? t(etat.libelle) : l.etat}</Marque>
      </td>
      {/* La cause telle que la base la garde : la tour est l'outil des opérateurs. */}
      <td className="max-w-[28rem] break-words text-muted-foreground">
        {l.motif ?? t("tour.suivi.sansCause")}
      </td>
      <td className="num text-end">{quantite(String(l.pieces), locale)}</td>
      <td className="num whitespace-nowrap text-end">
        {duree(l.plus_ancienne_min * 60_000, t, locale)}
      </td>
    </tr>
  );
}

/* ------------------------------------------------------------ le parcours d'une pièce -- */

const ISSUES: Record<
  EtapeDuParcours["issue"],
  { libelle: MessageKey; ton: "ok" | "warn" | "stop" | "neutre" }
> = {
  ok: { libelle: "tour.suivi.issue.ok", ton: "ok" },
  refus: { libelle: "tour.suivi.issue.refus", ton: "warn" },
  erreur: { libelle: "tour.suivi.issue.erreur", ton: "stop" },
  ignore: { libelle: "tour.suivi.issue.ignore", ton: "neutre" },
};

/** Les étapes que la lecture inscrit ; une étape que ce tableau ignore se dit par son nom de base. */
const ETAPES: Record<string, MessageKey> = {
  upload: "tour.suivi.etape.upload",
  ocr: "tour.suivi.etape.ocr",
  extraction: "tour.suivi.etape.extraction",
  sudoku: "tour.suivi.etape.sudoku",
  regles: "tour.suivi.etape.regles",
  rattrapage: "tour.suivi.etape.rattrapage",
  persistance: "tour.suivi.etape.persistance",
  jugement: "tour.suivi.etape.jugement",
  affiche: "tour.suivi.etape.affiche",
  correction: "tour.suivi.etape.correction",
  validation: "tour.suivi.etape.validation",
  retour: "tour.suivi.etape.retour",
  comptabilisation: "tour.suivi.etape.comptabilisation",
};

function Parcours() {
  const { t } = useI18n();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const [reference, setReference] = useState("");
  const [motif, setMotif] = useState("");
  const [vu, setVu] = useState<ParcoursDUnePiece | null>(null);
  const consulter = useGesteUnique({
    mutationFn: () => office().tour.parcoursDUnePiece(reference.trim(), motif.trim()),
    onMutate: () => {
      setRetour(null);
      setVu(null);
    },
    onSuccess: (p) => {
      setVu(p);
      setMotif("");
    },
    onError: echec,
  });
  const prete = reference.trim().length >= 8 && motif.trim() !== "" && !consulter.isPending;
  return (
    <>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (prete) consulter.mutate();
        }}
      >
        <label className="min-w-[16rem] flex-1 space-y-1 text-[12.5px]">
          <span>{t("tour.suivi.reference")}</span>
          <input
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            dir="ltr"
            autoComplete="off"
            className={`${CHAMP} num min-h-[44px] w-full`}
          />
        </label>
        <label className="min-w-[16rem] flex-[2] space-y-1 text-[12.5px]">
          <span>{t("common.motif")}</span>
          <input
            value={motif}
            onChange={(e) => setMotif(e.target.value)}
            className={`${CHAMP} min-h-[44px] w-full`}
          />
        </label>
        <button type="submit" disabled={!prete} className={`${BOUTON} min-h-[44px]`}>
          {t("tour.suivi.consulter")}
        </button>
      </form>
      <p className={TEXTE}>{t("tour.suivi.masque")}</p>
      {retour ? (
        <p role={role} className={classe}>
          {retour}
        </p>
      ) : null}
      {vu ? <LeParcours parcours={vu} /> : null}
    </>
  );
}

/**
 * Ce que les règles de la grille signalent, sans aucune valeur lue. Seule une règle contredite alerte :
 * un champ non trouvé est le plus souvent imprimé et mal lu, pas absent (mesuré sur le jeu synthétique).
 */
function LesRegles({ controle: c }: { controle: ControleDansLeParcours }) {
  const { t, locale } = useI18n();
  const comptes: [MessageKey, number | undefined, boolean][] = [
    ["tour.suivi.regles.respectees", c.comptes.regles.respectee, false],
    ["tour.suivi.regles.contredites", c.comptes.regles.contredite, true],
    ["tour.suivi.regles.nonVerifiables", c.comptes.regles.non_evaluable, false],
    ["tour.suivi.regles.manquants", c.comptes.champs.manquant, false],
    ["tour.suivi.regles.illisibles", c.comptes.champs.illisible, false],
  ];
  return (
    <section className={CARTE} data-regles>
      <h2 className={TITRE}>{t("tour.suivi.regles.controle")}</h2>
      <ul className="flex flex-wrap gap-2">
        {comptes.map(([cle, n, alerte]) =>
          n ? (
            <li key={cle}>
              <Marque ton={alerte && !c.corrigee ? "warn" : "neutre"}>
                {t(cle)} <span className="num">{quantite(String(n), locale)}</span>
              </Marque>
            </li>
          ) : null,
        )}
      </ul>
      {c.corrigee ? <p className={TEXTE}>{t("tour.suivi.regles.corrigee")}</p> : null}
      {c.regles.length > 0 ? (
        <div className="text-[13px]">
          <p className="text-muted-foreground">
            {t("tour.suivi.regles.contredites")}
            {" : "}
          </p>
          <ul className="space-y-1">
            {c.regles.map((r) => (
              <li key={r.code}>
                <span dir="auto">{r.texte}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {(["manquant", "illisible"] as const).map((issue) => {
        const champs = c.champs.filter((x) => x.issue === issue);
        return champs.length > 0 ? (
          <p key={issue} className="text-[13px]">
            <span className="text-muted-foreground">
              {t(
                issue === "manquant"
                  ? "tour.suivi.regles.manquants"
                  : "tour.suivi.regles.illisibles",
              )}
              {" : "}
            </span>
            <span dir="auto">{champs.map((x) => x.libelle).join(", ")}</span>
          </p>
        ) : null;
      })}
    </section>
  );
}

function LeParcours({ parcours: { piece, etapes, controle } }: { parcours: ParcoursDUnePiece }) {
  const { t, locale } = useI18n();
  const types = useQuery({
    queryKey: ["types-document", locale],
    queryFn: () => office().referential.typesDeDocument(locale),
    staleTime: 60 * 60 * 1000,
  });
  const type = types.data?.find((x) => x.code === piece.type)?.libelle ?? piece.type;
  const nom = (e: EtapeDuParcours) => {
    const cle = ETAPES[e.etape];
    return cle ? t(cle) : e.etape;
  };
  const arret = etapes.filter((e) => e.issue === "refus" || e.issue === "erreur").at(-1);
  return (
    <>
      <LectureEnEchec lectures={[types]} ou={`${OU}/suivi-des-lectures`} />
      <p className="text-[13px]">
        {[
          piece.societe,
          type,
          t("tour.suivi.deposee", { date: ltr(dateLisible(piece.deposee_le)) }),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <section className={CARTE} data-arret>
        <h2 className={TITRE}>{t("tour.suivi.arret")}</h2>
        {arret ? (
          <>
            <p>
              <Marque ton={ISSUES[arret.issue].ton}>{nom(arret)}</Marque>
            </p>
            {arret.code ? (
              <p className={`${TEXTE} num`} dir="ltr">
                {arret.code}
              </p>
            ) : null}
          </>
        ) : (
          <p>
            <Marque ton={etapes.length > 0 ? "ok" : "neutre"}>
              {t(etapes.length > 0 ? "tour.suivi.sansArret" : "tour.suivi.sansEtape")}
            </Marque>
          </p>
        )}
      </section>
      {controle ? <LesRegles controle={controle} /> : null}
      {etapes.length > 0 ? (
        <section className={CARTE}>
          <h2 className={TITRE}>{t("tour.suivi.etapes")}</h2>
          <Tableau
            legende={t("tour.suivi.etapes")}
            colonnes={[
              { libelle: t("tour.suivi.col.heure"), large: true },
              { libelle: t("tour.suivi.col.etape") },
              { libelle: t("tour.suivi.col.resultat") },
              { libelle: t("tour.suivi.col.detail"), large: true },
              { libelle: t("tour.suivi.col.duree"), fin: true },
            ]}
          >
            {etapes.map((e, i) => (
              <tr key={i} data-etape={e.etape}>
                <td className="num hidden whitespace-nowrap text-muted-foreground sm:table-cell">
                  <span dir="ltr">{dateLisible(e.le, true)}</span>
                </td>
                <td className="font-medium">
                  {nom(e)}
                  {e.repetitions > 0 ? (
                    <span className="num ms-1 text-muted-foreground">×{e.repetitions + 1}</span>
                  ) : null}
                  <span className="num block font-normal text-muted-foreground sm:hidden">
                    <span dir="ltr">{dateLisible(e.le, true)}</span>
                    {e.code ? (
                      <span dir="ltr" className="block [overflow-wrap:anywhere]">
                        {e.code}
                      </span>
                    ) : null}
                  </span>
                </td>
                <td>
                  <Marque ton={ISSUES[e.issue].ton}>{t(ISSUES[e.issue].libelle)}</Marque>
                </td>
                <td className="num hidden text-muted-foreground sm:table-cell">
                  <span dir="ltr" className="[overflow-wrap:anywhere]">
                    {e.code ?? ""}
                  </span>
                </td>
                <td className="num whitespace-nowrap text-end">
                  {e.duree_ms === null ? "—" : duree(e.duree_ms, t, locale)}
                </td>
              </tr>
            ))}
          </Tableau>
        </section>
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------------ les seuils -- */

const MESURES: Record<string, MessageKey> = {
  exactitude_champs_critiques: "tour.suivi.seuil.exactitude_champs_critiques",
  montants_faux_acceptes: "tour.suivi.seuil.montants_faux_acceptes",
  taux_abstention: "tour.suivi.seuil.taux_abstention",
};

/** Une part (0,98) dite en pour cent, sans arithmétique flottante visible. */
const enPourCent = (part: number) => String(Math.round(part * 1_000_000) / 10_000);
/** Un pour cent saisi (« 99,5 »), rendu en part décimale exacte ; `null` si ce n'est pas un nombre. */
function enPart(saisi: string): string | null {
  const lu = montantTape(saisi, 4);
  return lu === null || Number(lu) > 100 ? null : (Number(lu) / 100).toFixed(6);
}

function Seuils() {
  const [organisation, setOrganisation] = useState<OrganisationEmettrice | null>(null);
  return (
    <>
      <div className="max-w-[26rem]">
        <ChoisirUneOrganisation choisie={organisation} choisir={setOrganisation} />
      </div>
      {organisation ? (
        <SeuilsDe key={organisation.organisation_id} organisation={organisation.organisation_id} />
      ) : null}
    </>
  );
}

function SeuilsDe({ organisation }: { organisation: string }) {
  const { t, locale } = useI18n();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const seuils = useQuery({
    queryKey: ["tour-seuils", organisation],
    queryFn: () => office().tour.seuilsDeLecture(organisation),
  });
  const [saisis, setSaisis] = useState<Record<string, string>>({});
  const [motif, setMotif] = useState("");
  const enBase = (s: SeuilDeLecture) => (s.propre === null ? "" : enPourCent(s.propre));
  const changes = (seuils.data ?? []).filter(
    (s) => s.modifiable && saisis[s.code] !== undefined && saisis[s.code]!.trim() !== enBase(s),
  );
  const valides = changes.every(
    (s) => saisis[s.code]!.trim() === "" || enPart(saisis[s.code]!) !== null,
  );
  const enregistrer = useGesteUnique({
    mutationFn: async () => {
      // L'un après l'autre : un refus arrête la suite et se dit ; la relecture montre ce qui est posé.
      for (const s of changes)
        await office().tour.reglerSeuilDeLecture(
          organisation,
          s.code,
          enPart(saisis[s.code]!),
          motif.trim(),
        );
    },
    onSuccess: () => {
      setRetour(t("tour.fait"));
      setMotif("");
      setSaisis({});
    },
    onError: echec,
    onSettled: () => seuils.refetch(),
  });
  if (seuils.isPending) return <Squelette lignes={3} />;
  if (!seuils.data) return <LectureEnEchec lectures={[seuils]} ou={`${OU}/suivi-des-lectures`} />;
  return (
    <form
      className={CARTE}
      onSubmit={(e) => {
        e.preventDefault();
        enregistrer.mutate();
      }}
    >
      <h2 className={TITRE}>{t("tour.suivi.seuils")}</h2>
      <p className={TEXTE}>{t("tour.suivi.seuils.aide")}</p>
      <LectureEnEchec lectures={[seuils]} ou={`${OU}/suivi-des-lectures`} />
      <ul className="divide-y divide-border">
        {seuils.data.map((s) => {
          const cle = MESURES[s.mesure];
          const libelle = cle ? t(cle) : s.mesure;
          const general = `${quantite(enPourCent(s.general), locale)} %`;
          return (
            <li
              key={s.code}
              data-seuil={s.mesure}
              className="flex flex-wrap items-center gap-4 py-3"
            >
              <span className="min-w-[14rem] flex-1 text-[13px] font-medium">{libelle}</span>
              {s.modifiable ? (
                <>
                  <span className="w-28 text-[12px] text-muted-foreground">
                    {t("tour.suivi.seuils.general")}
                    <span className="num block text-[13px] text-foreground">{ltr(general)}</span>
                  </span>
                  <label className="w-40 text-[12px] text-muted-foreground">
                    {t("tour.suivi.seuils.propre")}
                    <input
                      value={saisis[s.code] ?? enBase(s)}
                      onChange={(e) => setSaisis((x) => ({ ...x, [s.code]: e.target.value }))}
                      inputMode="decimal"
                      dir="ltr"
                      placeholder={enPourCent(s.general)}
                      aria-label={`${libelle}, ${t("tour.suivi.seuils.propre")}`}
                      className={`${CHAMP} num mt-1 min-h-[44px] w-full text-foreground`}
                    />
                  </label>
                </>
              ) : (
                <span className="text-[13px]">
                  <span className="num">{quantite(String(s.general), locale)}</span>
                  <span className="ms-4 text-muted-foreground">
                    {t("tour.suivi.seuils.nonModifiable")}
                  </span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-end gap-3 border-t border-border pt-4">
        <label className="min-w-[14rem] flex-1 space-y-1 text-[12.5px]">
          <span>{t("common.motif")}</span>
          <input
            value={motif}
            onChange={(e) => setMotif(e.target.value)}
            className={`${CHAMP} min-h-[44px] w-full`}
          />
        </label>
        <button
          type="submit"
          disabled={
            changes.length === 0 || !valides || motif.trim() === "" || enregistrer.isPending
          }
          className={`${BOUTON} min-h-[44px]`}
        >
          {t("tour.enregistrer")}
        </button>
      </div>
      {retour ? (
        <p role={role} className={classe}>
          {retour}
        </p>
      ) : null}
    </form>
  );
}
