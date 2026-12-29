/**
 * « Pour qui ? » : la société — planche 5, approuvée le 7 novembre 2026.
 *
 * En recette, choisir la société au dépôt a demandé une soixantaine de crans
 * de molette dans une liste de 113 pastilles. Désormais :
 *
 *   [AF] ALGORIA FACTORY SUARL · Société ouverte          (Choisie)
 *   [ Une autre société : nom ou matricule…   ]
 *   RÉCENTES   les dernières ouvertes (la même liste que l'en-tête)
 *
 * La société ouverte est déjà choisie ; les autres se trouvent en tapant deux
 * lettres. Avec une seule société, ce bloc n'existe pas (l'appelant ne le monte pas).
 *
 * La question se pose AVANT de ranger les photos (`FeuillePourQui`) : elles naissent dans la société
 * choisie, qui s'ouvre avec elles. Une fois rangées, l'écran de capture redit laquelle, sans la
 * faire rechoisir : changer là laissait les photos dans la première.
 */
import { useEffect, useMemo, useRef, useState } from "react";

import { useForfait } from "@/hooks/use-forfait";
import { usePiegeDeFocus } from "@/hooks/use-superposition";
import { useI18n } from "@/i18n";
import { licenceOuverte } from "@/lib/etat-de-la-licence";
import { initialesDe, noterRecente, plier, recentes } from "@/lib/mes-societes";

interface Societe {
  id: string;
  name: string;
  matricule?: string | null;
}

const RECENTES_MONTREES = 3;
const TROUVEES_MONTREES = 30;

/** La société où les photos sont rangées : dite, jamais rechoisie. */
export function SocieteDesPhotos({
  societes,
  ouverte,
}: {
  societes: readonly Societe[];
  ouverte: string;
}) {
  const societe = societes.find((s) => s.id === ouverte);
  return societe ? (
    <div className="pq">
      <SocieteChoisie societe={societe} ouverte />
    </div>
  ) : null;
}

/**
 * La feuille de la question, posée une fois pour tout le lot, avant la question du type. Rien n'est
 * encore rangé : elle ne se ferme qu'en répondant, pour ne pas perdre une photo.
 */
export function FeuillePourQui({
  societes,
  ouverte,
  nombre,
  onContinuer,
}: {
  societes: readonly Societe[];
  ouverte: string;
  nombre: number;
  onContinuer: (id: string) => void;
}) {
  const { t } = useI18n();
  const feuille = useRef<HTMLDivElement | null>(null);
  usePiegeDeFocus(true, feuille);
  // La réponse est déjà prête : le focus va sur « Continuer ». Sur la recherche, le premier champ de
  // la feuille, il ouvrirait le clavier du téléphone par-dessus.
  const continuer = useRef<HTMLButtonElement | null>(null);
  useEffect(() => continuer.current?.focus(), []);
  // Ouverte mais archivée, elle ne reçoit rien : la réponse est alors à donner.
  const [choisie, setChoisie] = useState(() =>
    societes.some((s) => s.id === ouverte) ? ouverte : null,
  );
  // Un abonnement arrêté n'empêche pas de ranger, il empêche de lire : dit avant de continuer.
  const sansLecture = !licenceOuverte(useForfait(choisie ?? undefined).data?.statut);
  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end bg-foreground/40">
      <div
        ref={feuille}
        role="dialog"
        aria-modal="true"
        aria-label={t("pme.capture.dest.titre")}
        data-ecran="capture"
        className="mx-auto max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-[28px] border-t border-border bg-background px-[18px] pb-safe pt-3"
      >
        <span aria-hidden className="mx-auto mb-3 block h-1 w-10 rounded-full bg-border" />
        <p className="text-[26px] font-extrabold leading-[1.15] tracking-[-0.03em]">
          {t("pme.capture.dest.titre")}
        </p>
        <p className="mt-1 text-[14px] text-text-2">
          {t("pme.capture.lot.nonLues", { count: nombre })}
        </p>
        <PourQuiSociete
          societes={societes}
          ouverte={ouverte}
          choisie={choisie}
          onChoisir={setChoisie}
        />
        <div role="status">
          {sansLecture ? (
            <p className="flag">
              <i />
              <span>{t("pme.refus.organisation_sans_licence")}</span>
            </p>
          ) : null}
        </div>
        <div className="go pb-4">
          <button
            ref={continuer}
            type="button"
            className="pr"
            disabled={choisie === null}
            onClick={() => choisie !== null && onContinuer(choisie)}
          >
            {t("pme.capture.continuer")}
          </button>
        </div>
      </div>
    </div>
  );
}

function LaSociete({
  societe,
  choisie = false,
  ouverte = false,
}: {
  societe: Societe;
  choisie?: boolean;
  ouverte?: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
      <span className="ini" aria-hidden>
        {initialesDe(societe.name)}
      </span>
      <span className="bd">
        <b>{societe.name}</b>
        <span>
          {ouverte ? t("pme.capture.dest.ouverte") : null}
          {ouverte && societe.matricule ? " · " : null}
          {societe.matricule ? <bdi dir="ltr">{societe.matricule}</bdi> : null}
        </span>
      </span>
      {choisie ? <em>{t("pme.capture.dest.choisie")}</em> : null}
    </>
  );
}

function SocieteChoisie({ societe, ouverte }: { societe: Societe; ouverte: boolean }) {
  return (
    <div className="pq-so choisie" aria-current="true">
      <LaSociete societe={societe} choisie ouverte={ouverte} />
    </div>
  );
}

function PourQuiSociete({
  societes,
  ouverte,
  choisie,
  onChoisir,
}: {
  societes: readonly Societe[];
  ouverte: string;
  choisie: string | null;
  onChoisir: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const [cherche, setCherche] = useState("");
  // Lues une fois à l'ouverture de l'étape : la liste ne saute pas sous le doigt.
  const [dernieres] = useState(recentes);

  const parId = useMemo(() => new Map(societes.map((s) => [s.id, s])), [societes]);
  const courante = choisie === null ? undefined : parId.get(choisie);
  const q = plier(cherche.trim());
  const trouvees = useMemo(
    () =>
      q
        ? societes
            .filter(
              (s) =>
                s.id !== choisie &&
                (plier(s.name).includes(q) || plier(s.matricule ?? "").includes(q)),
            )
            .sort((a, b) => a.name.localeCompare(b.name, locale))
        : [],
    [q, societes, choisie, locale],
  );
  // La société ouverte, quittée pour une autre, reste la première à reprendre.
  const recentesMontrees = [...new Set([ouverte, ...dernieres])]
    .filter((id) => id !== choisie)
    .map((id) => parId.get(id))
    .filter((s): s is Societe => !!s)
    .slice(0, RECENTES_MONTREES);

  const choisir = (id: string) => {
    noterRecente(id);
    setCherche("");
    onChoisir(id);
  };

  const ligne = (s: Societe) => (
    <li key={s.id}>
      <button type="button" className="pq-so" onClick={() => choisir(s.id)}>
        <LaSociete societe={s} ouverte={s.id === ouverte} />
      </button>
    </li>
  );

  return (
    <div className="pq">
      {courante ? <SocieteChoisie societe={courante} ouverte={courante.id === ouverte} /> : null}
      <label className="pq-cherche">
        <svg viewBox="0 0 24 24" className="g" aria-hidden>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          type="search"
          value={cherche}
          placeholder={t("pme.capture.dest.autre")}
          aria-label={t("pme.capture.dest.autre")}
          onChange={(e) => setCherche(e.target.value)}
        />
      </label>
      {q ? (
        trouvees.length > 0 ? (
          <ul>{trouvees.slice(0, TROUVEES_MONTREES).map((s) => ligne(s))}</ul>
        ) : (
          <p className="pq-rien">{t("pme.societes.aucune")}</p>
        )
      ) : recentesMontrees.length > 0 ? (
        <>
          <p className="pq-grp">{t("pme.societes.recentes")}</p>
          <ul>{recentesMontrees.map((s) => ligne(s))}</ul>
        </>
      ) : null}
    </div>
  );
}
