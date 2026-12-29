/**
 * Les cours de change du cabinet (31 octobre 2026).
 *
 * Une facture en devise se convertit au cours que la règle de change du
 * dossier désigne. Ce cours est une donnée : importé par l'exploitation pour
 * tous (l'officiel), ou saisi ici par le cabinet pour ses dossiers. À date
 * égale, l'officiel passe devant une saisie ; une DÉROGATION motivée du
 * cabinet passe devant l'officiel (`ref.rangs_des_cours`, revue de #148).
 * L'écran montre ceux que les dossiers du cabinet lisent, chacun avec son
 * origine, et en saisit un. Une correction s'ajoute (R7), motivée : la plus
 * récente fait foi, et les pièces en devise se rejugent à leur ouverture.
 *
 * Le geste le plus courant reste celui de la pièce (« Taux … à saisir »,
 * `components/malica/cours-de-change.tsx`) : même formulaire, même porte.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";

import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { FormulaireDuCours, type CoursAEnregistrer } from "@/components/malica/cours-de-change";
import { EnteteDesLivres } from "@/components/malica/entete-des-livres";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { Fleche } from "@/components/malica/fleche";
import { MalicaNote } from "@/components/malica/office-ui";
import { TableauDuLivre, TuilesDuLivre } from "@/components/malica/page-de-livre";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, jourLocal, montant } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

export const Route = createFileRoute("/_authenticated/cabinet/cours")({
  staticData: { titre: "cab.cours.titre" },
  head: () => ({
    meta: [
      {
        name: "description",
        content: "Les cours de change que lisent les dossiers de la comptabilité.",
      },
    ],
  }),
  component: CabinetCours,
});

const OU = "routes/_authenticated/cabinet.cours";

function CabinetCours() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const [devise, setDevise] = useState("");
  const [vers, setVers] = useState(org.currency ?? "");
  const [date, setDate] = useState("");
  const [source, setSource] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const [saisie, setSaisie] = useState(false);

  useMalicaPanel(<MalicaNote>{t("cab.cours.malica")}</MalicaNote>, [locale]);

  const cours = useQuery({
    queryKey: ["cours-de-change", org.id, locale],
    queryFn: () => office().office.coursDeChange(org.id, locale),
  });

  const saisir = useMutation({
    mutationFn: (c: CoursAEnregistrer) =>
      office().office.saisirUnCours({
        orgId: org.id,
        devise,
        versDevise: vers,
        date,
        source,
        taux: c.taux,
        unite: c.unite,
        // Depuis cet écran, une dérogation vaut pour tout le cabinet ; celle
        // d'un seul dossier se fait depuis sa pièce.
        motif: c.derogation?.motif ?? null,
        ...(c.tauxConfirme ? { tauxConfirme: c.tauxConfirme } : {}),
      }),
    onMutate: () => setErreur(null),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["cours-de-change", org.id] });
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  // Un autre cours se prépare : la coche du précédent ne se rejoue pas sur lui.
  const choisir = (poser: (v: string) => void, v: string) => {
    saisir.reset();
    poser(v);
  };
  const devises = cours.data?.devises ?? [];
  const sources = cours.data?.sources ?? [];
  const pret = Boolean(devise && vers && devise !== vers && date && source);
  const champ =
    "h-[48px] border border-border bg-background px-2 text-[14px] font-normal text-foreground";

  const liste = cours.data?.cours ?? [];
  // Le dernier cours de chaque devise, du plus récent au plus ancien : les tuiles en montrent deux.
  const derniers = [...liste]
    .sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : 0))
    .filter((c, i, tous) => tous.findIndex((d) => d.devise === c.devise) === i);

  return (
    <div className="cb-page">
      <EnteteDesLivres
        gestes={
          <button type="button" className="cb-bouton" data-plein="" onClick={() => setSaisie(true)}>
            <Plus className="h-4 w-4" aria-hidden />
            {t("cab.cours.nouveau")}
          </button>
        }
      />

      <TuilesDuLivre
        tuiles={[
          { cle: "devises", intitule: t("cab.cours.kpi.devises"), valeur: derniers.length },
          ...[0, 1].map((n) => {
            const c = derniers[n];
            return {
              cle: `devise-${n}`,
              intitule: c?.devise ?? "—",
              valeur: c ? montant(c.taux, locale) : "—",
            };
          }),
          {
            cle: "dernier",
            intitule: t("cab.cours.kpi.dernier"),
            valeur: derniers[0] ? dateEnChiffres(derniers[0].date, locale) : "—",
          },
        ]}
      />

      {cours.isPending ? (
        <p role="status" className="text-[13px] text-muted-foreground">
          {t("common.loading")}
        </p>
      ) : cours.isError ? (
        <p role="alert" className="text-[13px] text-signal-stop">
          {texteDeLErreur(cours.error, OU, t("common.error"))}
        </p>
      ) : liste.length === 0 ? (
        <p className="cb-vide">{t("cab.cours.vide")}</p>
      ) : (
        <TableauDuLivre
          legende={t("cab.cours.titre")}
          colonnes={[
            { titre: t("cab.cours.date"), largeur: "120px" },
            { titre: t("cab.cours.devise"), largeur: "120px" },
            { titre: t("cab.cours.source"), largeur: "minmax(0,1fr)" },
            { titre: t("cab.cours.col.cours"), largeur: "160px", fin: true, chiffres: true },
          ]}
          lignes={liste.map((c) => ({
            cle: c.id,
            cellules: [
              <span key="d" className="num">
                {dateEnChiffres(c.date, locale)}
              </span>,
              <span key="v" className="num">
                {c.unite > 1 ? `${c.unite} ` : ""}
                {c.devise} <Fleche /> {c.versDevise}
              </span>,
              <span key="s" dir="auto">
                {c.libelleOrigine} · {c.source}
                {c.motif ? ` · ${c.motif}` : ""}
              </span>,
              montant(c.taux, locale),
            ],
          }))}
        />
      )}

      {saisie ? (
        <FenetreDuGeste
          titre={t("cab.cours.nouveau")}
          lede={t("cab.cours.surtitre")}
          onFermer={() => setSaisie(false)}
        >
          <div className="flex flex-col gap-4">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted-foreground">
                {t("cab.cours.devise")}
                <select
                  value={devise}
                  onChange={(e) => choisir(setDevise, e.target.value)}
                  className={champ}
                >
                  <option value="">—</option>
                  {devises.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted-foreground">
                {t("cab.cours.vers")}
                <select
                  value={vers}
                  onChange={(e) => choisir(setVers, e.target.value)}
                  className={champ}
                >
                  <option value="">—</option>
                  {devises.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted-foreground">
                {t("cab.cours.date")}
                <input
                  type="date"
                  value={date}
                  max={jourLocal(new Date())}
                  onChange={(e) => choisir(setDate, e.target.value)}
                  className={`num ${champ}`}
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted-foreground">
                {t("cab.cours.source")}
                <select
                  value={source}
                  onChange={(e) => choisir(setSource, e.target.value)}
                  className={champ}
                >
                  <option value="">—</option>
                  {sources.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.code} — {s.nom}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {pret ? (
              <FormulaireDuCours
                devise={devise}
                vers={vers}
                enCours={saisir.isPending}
                portees={["cabinet"]}
                faitLe={saisir.isSuccess ? saisir.submittedAt : 0}
                refus={saisir.error}
                onEnregistrer={(c) => saisir.mutate(c)}
              />
            ) : null}
            {erreur ? (
              <p role="alert" className="text-[12.5px] text-signal-stop">
                {erreur}
              </p>
            ) : null}
          </div>
        </FenetreDuGeste>
      ) : null}
    </div>
  );
}
