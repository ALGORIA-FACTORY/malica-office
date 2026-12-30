/**
 * Ce qui attend de partir, dans « Vos documents » — et la pastille de l'accueil.
 *
 * Une pièce en file n'est pas une pièce de l'API : elle n'a ni lecture, ni
 * montant, ni statut comptable. Elle a un état à elle — en attente, envoi,
 * refusée — et deux gestes sur un refus. Elle se distingue d'un liseré, pour
 * qu'on ne la confonde jamais avec ce que le cabinet a déjà.
 *
 * Tant que des pièces attendent, l'accueil et la liste disent combien, et comment
 * elles partiront : seules, même application fermée, là où l'appareil sait le
 * faire ; à la prochaine ouverture avec du réseau, sinon.
 */
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { Fleche } from "@/components/malica/fleche";
import { Aide } from "@/components/malica/aide";
import { usePme } from "@/components/malica/pme-context";
import { usePhraseDAttente } from "@/hooks/use-envoi-application-fermee";
import { useReseau } from "@/hooks/use-reseau";
import { useI18n, type MessageKey } from "@/i18n";
import { direUnRefus, texteDeLErreur } from "@/lib/erreur-lisible";
import {
  CODE_DEJA_REMPLACEE,
  attendSonCompte,
  estAbandonne,
  partiraSeul,
  repriseRefusee,
  type ElementDeFile,
} from "@/lib/hors-ligne/file";
import { EffacementReporte } from "@/lib/hors-ligne/vidage";
import { office } from "@/verticals/malica-office/composition";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";

/** « Abandonner » un élément : la section porte le geste, et ce qu'il en advient. */
type Abandon = (cle: string) => void;

function tailleLisible(octets: number, locale: string): string {
  const mo = octets / (1024 * 1024);
  return `${new Intl.NumberFormat(langueDesNombres(locale), { maximumFractionDigits: 1 }).format(mo)} Mo`;
}

/** Pourquoi la reprise n'a pas abouti, par code de `piece_remplacer`. */
const POURQUOI_LA_REPRISE: Record<string, MessageKey> = {
  [CODE_DEJA_REMPLACEE]: "pme.file.reprise.pourquoi.remplacee",
  "refus.remplacement.inscrite": "pme.file.reprise.pourquoi.inscrite",
  "refus.remplacement.introuvable": "pme.file.reprise.pourquoi.introuvable",
};

/**
 * Une photo reprise hors ligne, que la reprise ne peut plus accueillir : la
 * garder comme une pièce à part (le geste premier — rien ne se perd), ou, si
 * l'ancienne a seulement été remplacée entre-temps, remplacer la version
 * actuelle. Abandonner reste possible, en dernier.
 */
function LigneDeReprise({ e, abandonner }: { e: ElementDeFile; abandonner: Abandon }) {
  const { t } = useI18n();
  const { file } = usePme();
  const [erreur, setErreur] = useState(false);
  const code = e.derniereErreur ?? "";
  const versLaCourante = code === CODE_DEJA_REMPLACEE;
  const remplacerLaCourante = async () => {
    try {
      // Lue au geste, pas avant : la chaîne a pu bouger depuis le refus.
      const d = await office().capture.dossier(e.remplace!);
      file.recibler(e.cle, d.piece.versionCourante);
    } catch {
      setErreur(true);
    }
  };
  return (
    <div className="border-t border-border border-s-2 border-s-line-strong py-2.5 ps-2">
      <span className="block truncate text-[14px] font-medium">{e.nomFichier}</span>
      <span className="mt-px flex items-center text-[11px] text-muted-foreground">
        {t("pme.file.reprise.etat")}
        <Aide
          titre={t("pme.file.reprise.aide.titre")}
          paragraphes={[
            { texte: t(POURQUOI_LA_REPRISE[code] ?? "pme.file.reprise.pourquoi.autre") },
            { titre: t("pme.file.reprise.libre"), texte: t("pme.file.reprise.aide.libre") },
            ...(versLaCourante
              ? [
                  {
                    titre: t("pme.file.reprise.courante"),
                    texte: t("pme.file.reprise.aide.courante"),
                  },
                ]
              : []),
          ]}
        />
      </span>
      <span className="mt-1 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => file.recibler(e.cle, null)}
          className="min-h-[44px] px-2 text-[11px] font-medium uppercase tracking-wider"
        >
          {t("pme.file.reprise.libre")}
        </button>
        {versLaCourante ? (
          <button
            type="button"
            onClick={() => void remplacerLaCourante()}
            className="min-h-[44px] px-2 text-[11px] uppercase tracking-wider"
          >
            {t("pme.file.reprise.courante")}
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => abandonner(e.cle)}
          className="min-h-[44px] px-2 text-[11px] uppercase tracking-wider text-muted-foreground"
        >
          {t("pme.file.abandonner")}
        </button>
      </span>
      {erreur ? (
        <p role="alert" className="text-[11px] text-signal-stop">
          {t("common.error")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Un abandon dont la pièce vide n'est pas encore effacée (recette H-24) : la
 * file reprend seule, et on le dit. « Abandonner » relance l'effacement tout
 * de suite ; rien ne renvoie la pièce.
 */
function LigneDAbandon({ e, abandonner }: { e: ElementDeFile; abandonner: Abandon }) {
  const { t } = useI18n();
  return (
    <div
      data-abandon-en-attente
      className="grid grid-cols-[auto_1fr_auto] items-center gap-2.5 border-t border-border border-s-2 border-s-line-strong py-2.5 ps-2"
    >
      <span aria-hidden className="h-[6px] w-[6px] bg-line-strong" />
      <span className="min-w-0">
        <span className="block truncate text-[14px] font-medium">{e.nomFichier}</span>
        <span role="status" className="mt-px block text-[11px] text-muted-foreground">
          {t("pme.file.etat.abandon")}
        </span>
      </span>
      <button
        type="button"
        onClick={() => abandonner(e.cle)}
        className="min-h-[44px] px-2 text-[11px] uppercase tracking-wider text-muted-foreground"
      >
        {t("pme.file.abandonner")}
      </button>
    </div>
  );
}

function Ligne({ e, abandonner }: { e: ElementDeFile; abandonner: Abandon }) {
  if (estAbandonne(e)) return <LigneDAbandon e={e} abandonner={abandonner} />;
  if (repriseRefusee(e)) return <LigneDeReprise e={e} abandonner={abandonner} />;
  return <LigneDEnvoi e={e} abandonner={abandonner} />;
}

function LigneDEnvoi({ e, abandonner }: { e: ElementDeFile; abandonner: Abandon }) {
  const { t, locale } = useI18n();
  const { file } = usePme();
  const { enLigne } = useReseau();
  // Avec du réseau, ce qui part seul n'attend pas le réseau : l'envoi se fait, ou se reprend.
  const enEnvoi = enLigne && e.etat === "a_envoyer" && partiraSeul(e);
  const etat = t(`pme.file.etat.${enEnvoi ? "enregistree" : e.etat}` as MessageKey, {
    raison: direUnRefus(e.derniereErreur ?? ""),
  });
  const jour = new Intl.DateTimeFormat(langueDesNombres(locale), {
    day: "2-digit",
    month: "2-digit",
  }).format(new Date(e.creeLe));
  return (
    <div className="grid grid-cols-[auto_38px_1fr_auto] items-center gap-2.5 border-t border-border border-s-2 border-s-line-strong py-2.5 ps-2">
      <span aria-hidden className="h-[6px] w-[6px] bg-line-strong" />
      <span className="num text-[11px] text-muted-foreground">{jour}</span>
      <span className="min-w-0">
        <span className="block truncate text-[14px] font-medium">{e.nomFichier}</span>
        <span className="mt-px block text-[11px] text-muted-foreground">{etat}</span>
      </span>
      {e.etat === "echec_definitif" || attendSonCompte(e) ? (
        <span className="flex gap-2">
          <button
            type="button"
            onClick={() => file.reessayer(e.cle)}
            className="min-h-[44px] px-2 text-[11px] font-medium uppercase tracking-wider"
          >
            {t("pme.file.reessayer")}
          </button>
          <button
            type="button"
            onClick={() => abandonner(e.cle)}
            className="min-h-[44px] px-2 text-[11px] uppercase tracking-wider text-muted-foreground"
          >
            {t("pme.file.abandonner")}
          </button>
        </span>
      ) : (
        <span className="num text-[11px] text-muted-foreground">
          {tailleLisible(e.taille, locale)}
        </span>
      )}
    </div>
  );
}

/** La section, en tête de la liste. Rien si rien n'attend. */
export function FileLocale({ vis }: { vis?: ElementDeFile["vis"] }) {
  const { t } = useI18n();
  const { file } = usePme();
  const attente = usePhraseDAttente();
  const elements = vis ? file.elements.filter((e) => e.vis === vis) : file.elements;
  /*
   * L'abandon retire la ligne quand la pièce vide est effacée. En panne
   * (H-24), la ligne reste et dit que l'effacement se fera seul : pas d'autre
   * message. Un refus de la base (H-23) se dit ici — la ligne n'est plus là.
   */
  const [erreur, setErreur] = useState<string | null>(null);
  const abandonner: Abandon = (cle) => {
    setErreur(null);
    file.abandonner(cle).catch((raison: unknown) => {
      if (raison instanceof EffacementReporte) return;
      setErreur(texteDeLErreur(raison, "components/malica/file-locale", t("common.error")));
    });
  };
  /* Ce qui partira encore : un abandon n'est plus « à envoyer ». */
  const aEnvoyer = elements.filter((e) => !estAbandonne(e)).length;
  const attendent = elements.filter(partiraSeul).length;
  if (elements.length === 0 && !erreur) return null;
  return (
    <div>
      {elements.length > 0 ? (
        <div className="mt-1.5 flex items-baseline justify-between gap-2.5 border-t border-foreground pb-[5px] pt-2.5">
          <span className="text-[10px] font-semibold uppercase tracking-[0.18em]">
            {t("pme.file.titre")}
          </span>
          {aEnvoyer > 0 ? (
            <span className="text-[10px] text-muted-foreground">
              {t("pme.file.pastille", { count: aEnvoyer })}
            </span>
          ) : null}
        </div>
      ) : null}
      {attendent > 0 ? (
        <p className="pb-2 text-[12px] text-text-2">{t(attente, { count: attendent })}</p>
      ) : null}
      {elements.map((e) => (
        <Ligne key={e.cle} e={e} abandonner={abandonner} />
      ))}
      {erreur ? (
        <p role="alert" className="text-[11px] text-signal-stop">
          {erreur}
        </p>
      ) : null}
    </div>
  );
}

/** Sur l'accueil : ce qui attend, et comment l'envoyer ; mène à la liste. Rien si rien n'attend. */
export function PastilleAEnvoyer() {
  const { t } = useI18n();
  const { file } = usePme();
  const attente = usePhraseDAttente();
  const aEnvoyer = file.elements.filter((e) => !estAbandonne(e)).length;
  if (aEnvoyer === 0) return null;
  const attendent = file.elements.filter(partiraSeul).length;
  return (
    <Link
      to="/pme/list"
      className="mx-[22px] mt-2 flex min-h-[44px] items-center justify-between gap-3 border border-border bg-card px-3 text-[12px]"
    >
      <span>
        {attendent > 0
          ? t(attente, { count: attendent })
          : t("pme.file.pastille", { count: aEnvoyer })}
      </span>
      <Fleche className="text-muted-foreground" />
    </Link>
  );
}
