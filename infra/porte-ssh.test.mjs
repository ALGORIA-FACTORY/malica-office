/**
 * La porte SSH du déploiement ne laisse passer que six phrases.
 *
 * ================================================================= POURQUOI
 *
 * La clé de la CI est posée dans `authorized_keys` derrière un
 * `command="…/porte-ssh.sh"` : sshd lance ce script À LA PLACE de ce que le
 * client demande. C'est tout ce qui empêche une clé volée d'ouvrir un shell
 * sur le serveur de production.
 *
 * Ce garde-fou ne tient que par un `case` de cinq lignes, et rien ne le
 * vérifiait. Le 12 octobre 2026, en ajoutant la commande `deposer`, il a
 * fallu rouvrir ce `case` — et une porte qu'on modifie sans épreuve est une
 * porte qu'on finit par laisser ouverte.
 *
 * Ces épreuves lancent le vrai script, avec un faux déployeur, et vérifient ce
 * qui passe et ce qui est refusé. Elles tournent dans `npm test`.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

// Le chemin passe par `fileURLToPath` : le dossier du dépôt contient des
// espaces, et une URL les porte encodés — « %20 » n'a jamais lancé un script.
const PORTE = fileURLToPath(new URL("./porte-ssh.sh", import.meta.url));

/*
 * ===================================== POURQUOI CETTE SUITE PEUT SE SAUTER
 *
 * Elle lance le VRAI script par `bash`. Sur un poste sans bash — mesuré le
 * 18 octobre sur celui du dirigeant, Windows sans Git Bash dans le PATH —
 * `execFileSync("bash", …)` rend `ENOENT`, et `demander()` traduit tout échec
 * de lancement en `code = 1`, `erreur = ""`.
 *
 * La conséquence n'est pas trois épreuves rouges, elle est pire : les épreuves
 * de REFUS passent alors pour la mauvaise raison. « code 1, aucun appel au
 * déployeur » est exactement ce qu'on observe quand la porte refuse — et
 * exactement ce qu'on observe quand elle n'a jamais été jouée. Une porte
 * déclarée sûre par une épreuve qui ne l'a pas ouverte ne garde rien.
 *
 * Elle se saute donc tout entière, et le dit — même convention que
 * `db/registre.test.mjs`, qui se saute sans base de travail. En CI, sous
 * Linux, bash est là et la suite tourne : c'est là que ce garde-fou compte,
 * puisque c'est la CI qui détient la clé posée derrière `command=`.
 */
const BASH = (() => {
  try {
    execFileSync("bash", ["-c", "exit 0"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/** Un faux déployeur : il écrit ses arguments dans un fichier, et rend 0. */
function fauxDeployeur() {
  const dossier = mkdtempSync(join(tmpdir(), "porte-"));
  const trace = join(dossier, "appel.txt");
  const script = join(dossier, "deployeur.sh");
  writeFileSync(script, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "${trace}"\nexit 0\n`);
  chmodSync(script, 0o755);
  return { script, trace };
}

/** Joue la porte avec une demande, et rend le code de sortie et la trace. */
function demander(demande) {
  const { script, trace } = fauxDeployeur();
  let code = 0;
  let erreur = "";
  try {
    execFileSync("bash", [PORTE], {
      env: { ...process.env, SSH_ORIGINAL_COMMAND: demande, DEPLOYEUR: script },
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (e) {
    code = e.status ?? 1;
    erreur = String(e.stderr ?? "");
  }
  let args = null;
  try {
    args = readFileSync(trace, "utf8").trim().split("\n");
  } catch {
    args = null;
  }
  return { code, erreur, args };
}

describe(
  "la porte SSH du déploiement",
  {
    skip: BASH
      ? false
      : "bash absent du PATH : la porte ne peut pas être jouée, et une épreuve qui ne l'ouvre pas ne la garde pas",
  },
  () => {
    it("laisse passer « deployer <version> », et transmet la version", () => {
      const r = demander("deployer main");
      assert.equal(r.code, 0);
      assert.deepEqual(r.args, ["main"]);
    });

    it("laisse passer « deposer <version> », en le marquant comme tel", () => {
      // Le dépôt du code et le déploiement sont deux gestes : le premier écrit
      // dans le dépôt git, le second démarre des conteneurs. Les confondre
      // ferait d'un envoi de code un redémarrage de production.
      const r = demander("deposer main");
      assert.equal(r.code, 0);
      assert.deepEqual(r.args, ["--deposer", "main"]);
    });

    it("laisse passer « journal <réf>[,<réf>…] », en le marquant comme tel", () => {
      // Relire une panne n'est ni déposer ni déployer : le déployeur doit le
      // savoir, sinon des références seraient prises pour une version.
      const r = demander("journal 28AE8D15,FE93C5BF");
      assert.equal(r.code, 0);
      assert.deepEqual(r.args, ["--journal", "28AE8D15,FE93C5BF"]);
    });

    it("refuse un « journal » dont la référence n'est pas huit chiffres hexadécimaux", () => {
      /*
       * La référence finit dans une requête : rien d'autre que [0-9A-F]{8}
       * ne doit passer la porte — ni minuscules, ni guillemet, ni point-virgule,
       * ni une vingt-et-unième référence.
       */
      const trop = Array.from({ length: 21 }, () => "28AE8D15").join(",");
      for (const demande of [
        "journal",
        "journal 28ae8d15",
        "journal 28AE8D1",
        "journal 28AE8D15;id",
        "journal 28AE8D15' or '1'='1",
        "journal 28AE8D15 FE93C5BF",
        `journal ${trop}`,
        "journaux 28AE8D15",
      ]) {
        const r = demander(demande);
        assert.equal(r.code, 1, demande);
        assert.equal(r.args, null, demande);
      }
    });

    it("laisse passer « lectures <jours> », en le marquant comme tel", () => {
      const r = demander("lectures 3");
      assert.equal(r.code, 0);
      assert.deepEqual(r.args, ["--lectures", "3"]);
    });

    it("refuse un « lectures » hors de 1 à 7 jours, ou qui porte autre chose", () => {
      // Le nombre finit dans une requête : un seul chiffre de 1 à 7, rien d'autre.
      for (const demande of [
        "lectures",
        "lectures 0",
        "lectures 8",
        "lectures 30",
        "lectures 3;id",
        "lectures 3 days'; delete",
        "lecturesx 3",
      ]) {
        const r = demander(demande);
        assert.equal(r.code, 1, demande);
        assert.equal(r.args, null, demande);
      }
    });

    it("laisse passer « corpus <geste> », en un seul argument", () => {
      for (const geste of ["etat", "charger", "etalonner", "encoder 2"]) {
        const r = demander(`corpus ${geste}`);
        assert.equal(r.code, 0, geste);
        assert.deepEqual(r.args, ["--corpus", geste]);
      }
    });

    it("refuse un encodage sans plafond, et tout autre geste sur le corpus", () => {
      // L'encodage se paie : le montant accepté fait partie de la demande.
      for (const demande of [
        "corpus",
        "corpus encoder",
        "corpus encoder 0",
        "corpus encoder 100",
        "corpus encoder 2;id",
        "corpus charger --remplacer",
        "corpus vider",
        "corpus etat\nid",
      ]) {
        const r = demander(demande);
        assert.equal(r.code, 1, JSON.stringify(demande));
        assert.equal(r.args, null, JSON.stringify(demande));
      }
    });

    it("laisse passer « remise-a-zero <confirmation> » avec la phrase exacte, et elle seule", () => {
      const r = demander("remise-a-zero EFFACER-LE-PILOTE");
      assert.equal(r.code, 0);
      assert.deepEqual(r.args, ["--remise-a-zero", "EFFACER-LE-PILOTE"]);
    });

    it("refuse une « remise-a-zero » sans la confirmation exacte", () => {
      // Effacer le pilote ne se devine pas : ni casse, ni phrase approchée, ni
      // espace de plus. Le déployeur ne doit pas même être appelé.
      for (const demande of [
        "remise-a-zero",
        "remise-a-zero ",
        "remise-a-zero effacer-le-pilote",
        "remise-a-zero EFFACER-LE-PILOT",
        "remise-a-zero EFFACER LE PILOTE",
        "remise-a-zero  EFFACER-LE-PILOTE",
        "remise-a-zero EFFACER-LE-PILOTE ",
        "remise-a-zero oui",
        "remise-a-zeros EFFACER-LE-PILOTE",
        "remise-a-zero-EFFACER-LE-PILOTE",
        "EFFACER-LE-PILOTE",
      ]) {
        const r = demander(demande);
        assert.equal(r.code, 1, JSON.stringify(demande));
        assert.equal(r.args, null, JSON.stringify(demande));
      }
    });

    it("refuse une « remise-a-zero » qui porte une injection", () => {
      for (const demande of [
        "remise-a-zero EFFACER-LE-PILOTE;id",
        "remise-a-zero EFFACER-LE-PILOTE && bash -i",
        "remise-a-zero EFFACER-LE-PILOTE $(id)",
        "remise-a-zero EFFACER-LE-PILOTE`id`",
        "remise-a-zero EFFACER-LE-PILOTE\nid",
        "remise-a-zero EFFACER-LE-PILOTE | sh",
        "remise-a-zero $(echo EFFACER-LE-PILOTE)",
        "remise-a-zero EFFACER-LE-PILOTE --deposer main",
      ]) {
        const r = demander(demande);
        assert.equal(r.code, 1, JSON.stringify(demande));
        assert.equal(r.args, null, JSON.stringify(demande));
      }
    });

    it("refuse un shell", () => {
      const r = demander("bash -i");
      assert.equal(r.code, 1);
      assert.match(r.erreur, /refusé/);
      assert.equal(r.args, null, "le déployeur ne doit pas même être appelé");
    });

    it("refuse une demande vide — c'est ce que fait « ssh serveur » tout court", () => {
      const r = demander("");
      assert.equal(r.code, 1);
      assert.equal(r.args, null);
    });

    it("refuse une copie de fichier", () => {
      // `scp` et `rsync` passent par SSH comme le reste : sans ce refus, la clé
      // de la CI pourrait lire ou écrire n'importe quel fichier du serveur.
      for (const demande of [
        "scp -t /srv/malica/.env",
        "rsync --server -vlogDtpre.iLsfxC . /srv",
      ]) {
        const r = demander(demande);
        assert.equal(r.code, 1, demande);
        assert.equal(r.args, null, demande);
      }
    });

    it("refuse un mot qui COMMENCE comme une commande permise", () => {
      /*
       * « deployeur » et « deposerai » ne sont pas « deployer » et « deposer ».
       * Le motif du `case` exige l'espace qui suit : sans lui, un verbe plus
       * long passerait, et son reste serait pris pour une version.
       */
      for (const demande of ["deployeur main", "deposerait main", "deployer", "deposer"]) {
        const r = demander(demande);
        assert.equal(r.code, 1, demande);
        assert.equal(r.args, null, demande);
      }
    });
  },
);

/**
 * Le dépôt du code se vérifie DANS le dépôt git.
 *
 * ================================================= LE DÉFAUT QUI L'A FAIT NAÎTRE
 *
 * Premier essai réel du nouveau chemin, 12 octobre 2026 : la CI a envoyé le
 * paquet, et le serveur a répondu « le paquet reçu n'est pas un bundle git
 * lisible ». Le paquet était parfait. `git bundle verify` exige seulement
 * d'être DANS un dépôt — « need a repository to verify a bundle » — et sshd
 * démarre dans le dossier personnel de l'utilisateur, qui n'en est pas un.
 *
 * Six épreuves tenaient la porte, aucune ne tenait ce qui se passe derrière.
 * Celle-ci lit le script : la vérification doit nommer le dépôt.
 */
describe("le déposeur", () => {
  const DEPLOYEUR = fileURLToPath(new URL("./deployer.sh", import.meta.url));
  const source = readFileSync(DEPLOYEUR, "utf8");

  it("vérifie le paquet en nommant le dépôt, et non le dossier courant", () => {
    assert.match(
      source,
      /git -C "\$DEPOT" bundle verify/,
      'sans `-C "$DEPOT"`, la vérification échoue depuis le dossier personnel où sshd démarre',
    );
    assert.doesNotMatch(
      source,
      /^\s*git bundle verify/m,
      "aucune commande git du déposeur ne doit dépendre du dossier courant",
    );
  });

  it("refuse un paquet vide, et le dit", () => {
    // Une entrée standard vide est le cas d'un `ssh` lancé à la main sans
    // redirection : il faut le dire, pas déployer la version d'avant.
    assert.match(source, /aucun paquet reçu sur l'entrée standard/);
  });

  it("efface le paquet dans tous les cas", () => {
    // Un bundle de sept mégaoctets par déploiement, laissé derrière, remplit
    // un disque de serveur en quelques semaines.
    // Confié au ménage unique, et non à un trap local qui aurait remplacé le
    // sien — sept mégaoctets par déploiement laissés derrière remplissent un
    // disque de serveur en quelques semaines.
    assert.match(source, /PAQUET_RECU="\$paquet"/);
  });
});

/**
 * Le jeton du registre ne survit pas au déploiement, même raté.
 *
 * ================================================= LE DÉFAUT QU'ELLES TIENNENT
 *
 * Première écriture du mécanisme : `trap … RETURN`. Elle ne se déclenche que
 * si la fonction rend la main — or ce script meurt par `exit 1` dès qu'une
 * étape échoue, et un `trap RETURN` ne court pas sur un `exit`. Le jeton
 * restait donc dans `~/.docker/config.json` exactement dans le cas où cela
 * compte : le déploiement raté, celui qu'on laisse en l'état pour aller voir.
 *
 * Tout le mécanisme existe pour qu'il n'y ait rien à voler sur cette machine
 * entre deux déploiements. Un `trap` posé sur le mauvais signal l'annulait.
 */
describe("le jeton prêté par la CI", () => {
  const source = readFileSync(fileURLToPath(new URL("./deployer.sh", import.meta.url)), "utf8");

  it("se retire sur EXIT, donc aussi quand le déploiement échoue", () => {
    // La déconnexion vit dans le ménage unique, lui-même posé sur EXIT : c'est
    // la suite voisine qui tient l'unicité du trap.
    assert.match(source, /docker logout "\$REGISTRE_CONNECTE"/);
    assert.doesNotMatch(
      source,
      /trap .*docker logout.* RETURN/,
      "un trap RETURN ne court pas sur un `exit` : le jeton survivrait au déploiement raté",
    );
  });

  it("vient avec le nom de son porteur, en deux lignes", () => {
    /*
     * Premiere ecriture : seul le jeton arrivait, et le nom valait
     * « x-access-token » — la convention de git sur HTTPS, qui n est pas celle
     * d un registre. GHCR a accepte la connexion et delivre une autorisation
     * VIDE : le login reussissait, le pull repondait « unauthorized », et
     * aucun des deux ne disait pourquoi. Une heure perdue a chercher une
     * permission d organisation qui n y etait pour rien.
     */
    assert.match(source, /read -r utilisateur/);
    assert.match(source, /read -r jeton/);
    assert.match(source, /docker login "\$registre" -u "\$utilisateur"/);
    // Le motif vise le CODE, pas le commentaire : la phrase qui raconte
    // l'erreur doit rester, c'est elle qui empêche de la refaire.
    assert.doesNotMatch(
      source,
      /-u +"?\$?\{?[A-Za-z_]*:-x-access-token/,
      "le nom du porteur ne se devine pas : il voyage avec le jeton",
    );
  });

  it("refuse un jeton arrive sans son nom", () => {
    // Sinon on retombe sur le defaut precedent : une connexion qui reussit et
    // une autorisation vide, ce qui est la pire des deux issues.
    assert.match(source, /un jeton de registre est arrivé sans son nom de porteur/);
  });
  it("arrive par l'entrée standard, jamais par un argument", () => {
    // Un argument se lit dans la liste des processus, par n'importe qui sur la
    // machine, pendant tout le déploiement.
    assert.match(source, /--password-stdin/);
    assert.doesNotMatch(source, /docker login[^|\n]*--password [^-]/);
  });

  it("ne touche pas le disque, et la variable est vidée après l'usage", () => {
    assert.match(source, /printf '%s' "\$jeton" \|/, "le jeton passe par un tuyau");
    assert.match(source, /\n\s*jeton=""\n/, "la variable est vidée dès que le login est fait");
  });

  it("et son absence n'est pas une erreur", () => {
    /*
     * Un déploiement local, sur des images déjà présentes, n'a personne à qui
     * demander un jeton. Exiger le jeton rendrait le déploiement manuel
     * impossible — c'est-à-dire le dernier recours quand la CI est en panne.
     */
    assert.match(source, /if \[ -n "\$jeton" \]; then/);
  });
});

/**
 * Le script se protège de lui-même.
 *
 * ============================================= DEUX DÉFAUTS QUE RIEN NE RÉVÈLE
 *
 * 1. `deployer` fait un `git checkout` du dépôt — et ce script EST dans le
 *    dépôt. Bash lit un script par morceaux, au fil de l'exécution : réécrire
 *    le fichier sous ses pieds lui fait reprendre la lecture à un décalage
 *    devenu faux, et il exécute une ligne coupée en deux. Le symptôme serait
 *    une erreur de syntaxe surgie au milieu d'un déploiement qui marchait la
 *    veille, sur une machine où le fichier est juste. Rien ne l'a déclenché
 *    les deux fois d'aujourd'hui, parce que l'amorçage à la main avait mis le
 *    script à jour AVANT que la CI ne le lance : le hasard, pas la rigueur.
 *
 * 2. Deux `trap … EXIT` dans un même script ne cohabitent pas : le second
 *    remplace le premier, sans un mot. Il y en a eu trois dans la journée —
 *    la déconnexion du registre, l'effacement du paquet reçu, l'effacement de
 *    la copie du script — et deux se seraient annulées, dont celle qui retire
 *    le jeton.
 */
describe("le script de déploiement", () => {
  const source = readFileSync(fileURLToPath(new URL("./deployer.sh", import.meta.url)), "utf8");

  it("se recopie hors du dépôt avant de le réécrire", () => {
    assert.match(source, /MALICA_DEPLOYEUR_FIGE/, "la garde contre la récursion doit exister");
    assert.match(source, /exec "\$copie" "\$@"/, "le script doit se relancer depuis sa copie");
  });

  it("ne pose QU'UN SEUL trap, et sur EXIT", () => {
    const traps = source.match(/^\s*trap\s/gm) ?? [];
    assert.equal(
      traps.length,
      1,
      `${traps.length} traps : le dernier posé remplace les autres, et celui qui tombe est perdu`,
    );
    assert.match(source, /^trap menage EXIT$/m);
  });

  it("et ce ménage retire les trois choses qui ne doivent pas rester", () => {
    const menage = source.slice(source.indexOf("menage() {"), source.indexOf("trap menage EXIT"));
    assert.match(menage, /docker logout/, "le jeton du registre");
    assert.match(menage, /PAQUET_RECU/, "le paquet git reçu, sept mégaoctets par déploiement");
    assert.match(menage, /MALICA_DEPLOYEUR_COPIE/, "la copie du script");
  });
});

/**
 * Une référence déposée ne vit pas dans l'espace d'un dépôt distant.
 *
 * ================================================= LE DÉFAUT QUI L'A FAIT NAÎTRE
 *
 * Première écriture : le paquet se rangeait sous `refs/remotes/origin/<version>`.
 * Cet espace APPARTIENT à un dépôt distant nommé `origin` — et en retirant de
 * ce serveur le dépôt distant devenu inutile (il n'a plus de clé pour le
 * joindre), `git remote remove origin` a effacé la référence déposée avec lui.
 *
 * Le déploiement suivant aurait dit « cette version n'a pas été déposée » sur
 * un serveur qui l'avait reçue dix minutes plus tôt. Le nettoyage d'une chose
 * morte emportait une chose vivante, parce qu'elles partageaient un nom.
 */
describe("l'espace des références déposées", () => {
  const source = readFileSync(fileURLToPath(new URL("./deployer.sh", import.meta.url)), "utf8");
  /** Le code, sans les commentaires : eux doivent garder la trace de l'erreur. */
  const code = source
    .split("\n")
    .filter((l) => !/^\s*#/.test(l))
    .join("\n");

  it("dépose sous `refs/depose`, et nulle part ailleurs", () => {
    assert.match(code, /fetch --quiet "\$paquet" "HEAD:refs\/depose\/\$version"/);
    assert.doesNotMatch(
      code,
      /refs\/remotes\//,
      "`git remote remove` emporterait la référence déposée avec le dépôt distant",
    );
  });

  it("et relit au même endroit — le dépôt et la lecture ne peuvent pas diverger", () => {
    assert.match(code, /rev-parse --verify --quiet "refs\/depose\/\$version"/);
    assert.match(code, /checkout --quiet --detach "refs\/depose\/\$version"/);
  });
});

describe(
  "le corpus légal, sur le serveur",
  { skip: BASH ? false : "bash absent du PATH : le déployeur ne peut pas être joué" },
  () => {
    const DEPLOYEUR = fileURLToPath(new URL("./deployer.sh", import.meta.url));

    /** Joue un geste avec un faux docker, qui écrit ses arguments. */
    function jouer(geste) {
      const racine = mkdtempSync(join(tmpdir(), "corpus-"));
      writeFileSync(join(racine, ".env"), "REGISTRE=r.test\n");
      const trace = join(racine, "docker.txt");
      const docker = join(racine, "docker");
      writeFileSync(docker, `#!/usr/bin/env bash\nprintf '%s\\n' "$*" > "${trace}"\n`);
      chmodSync(docker, 0o755);
      let code = 0;
      try {
        execFileSync("bash", [DEPLOYEUR, "--corpus", geste], {
          env: { MALICA_RACINE: racine, PATH: `${racine}:${process.env.PATH}` },
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (e) {
        code = e.status ?? 1;
      }
      let appel = "";
      try {
        appel = readFileSync(trace, "utf8");
      } catch {
        // Aucun appel : c'est ce que les refus vérifient.
      }
      return { code, appel };
    }

    it("se compte en lecture seule", () => {
      const { code, appel } = jouer("etat");
      assert.equal(code, 0);
      assert.match(appel, /default_transaction_read_only=on.* --etat/);
    });

    it("mesure le seuil de pertinence en lecture seule", () => {
      const { code, appel } = jouer("etalonner");
      assert.equal(code, 0);
      assert.match(appel, /default_transaction_read_only=on.*etalonner\.mjs$/m);
    });

    it("se charge depuis l'archive du dépôt, montée en lecture seule", () => {
      const { code, appel } = jouer("charger");
      assert.equal(code, 0);
      assert.match(appel, /Base de connaissance:ro migrer node .*charger-depuis-l-archive\.mjs$/m);
      assert.doesNotMatch(appel, /--remplacer/);
    });

    it("s'encode sous son plafond, sans clé", () => {
      const { code, appel } = jouer("encoder 2");
      assert.equal(code, 0);
      assert.match(appel.trim(), /vectoriser\.mjs --plafond 2$/);
      assert.doesNotMatch(appel, /API_KEY/);
    });

    it("refuse un geste inconnu sans appeler docker", () => {
      for (const geste of ["vider", "encoder", "encoder 0", "encoder 2 --limite 9"]) {
        const { code, appel } = jouer(geste);
        assert.equal(code, 2, geste);
        assert.equal(appel, "", geste);
      }
    });
  },
);

/**
 * La remise à zéro, derrière la porte : le vrai déployeur, de faux outils.
 *
 * ================================================================= POURQUOI
 *
 * 9 décembre 2026 : le dirigeant décide de remettre tout le pilote à zéro, et
 * ce geste efface une base et des pièces. La porte ne contrôle que la phrase ;
 * c'est le déployeur qui sait s'il tourne sur le pilote. Ces épreuves le
 * lancent pour de vrai, dans un dossier jetable (`MALICA_RACINE`), avec un
 * faux `docker` et un faux `curl` qui écrivent ce qu'on leur demande : hors
 * du pilote, AUCUN appel à docker ; sur le pilote, la sauvegarde d'abord,
 * l'effacement ensuite, la configuration intacte.
 */
describe(
  "la remise à zéro du pilote",
  { skip: BASH ? false : "bash absent du PATH : le déployeur ne peut pas être joué" },
  () => {
    const DEPLOYEUR = fileURLToPath(new URL("./deployer.sh", import.meta.url));

    /** Un serveur jetable : un .env, et de faux docker et curl dans le PATH. */
    function serveur(env) {
      const racine = mkdtempSync(join(tmpdir(), "remise-"));
      const outils = join(racine, "outils");
      mkdirSync(outils);
      const trace = join(racine, "docker.txt");
      writeFileSync(join(racine, ".env"), env);
      writeFileSync(
        join(outils, "docker"),
        `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "${trace}"
case "$*" in
*pg_database*) echo "encoding 'UTF8' lc_collate 'C.UTF-8' lc_ctype 'C.UTF-8'" ;;
*auth.users*) echo 0 ;;
esac
exit 0
`,
      );
      writeFileSync(join(outils, "curl"), "#!/usr/bin/env bash\nexit 0\n");
      chmodSync(join(outils, "docker"), 0o755);
      chmodSync(join(outils, "curl"), 0o755);
      return { racine, outils, trace };
    }

    function remettre(env, confirmation = "EFFACER-LE-PILOTE") {
      const s = serveur(env);
      let code = 0;
      let sortie = "";
      let erreur = "";
      try {
        sortie = execFileSync("bash", [DEPLOYEUR, "--remise-a-zero", confirmation], {
          env: { ...process.env, MALICA_RACINE: s.racine, PATH: `${s.outils}:${process.env.PATH}` },
          stdio: ["ignore", "pipe", "pipe"],
          encoding: "utf8",
        });
      } catch (e) {
        code = e.status ?? 1;
        erreur = String(e.stderr ?? "");
      }
      let appels = [];
      try {
        appels = readFileSync(s.trace, "utf8").trim().split("\n");
      } catch {
        appels = [];
      }
      return { code, sortie, erreur, appels, env: readFileSync(join(s.racine, ".env"), "utf8") };
    }

    const PILOTE =
      "DOMAINE=pilote.exemple.test\nVERSION=v0.0.1\nMALICA_ENVIRONNEMENT=pilote\nJWT_SECRET=garde-moi\n";

    it("refuse hors du pilote, sans appeler docker une seule fois", () => {
      for (const env of [
        "DOMAINE=app.exemple.test\nVERSION=v0.0.1\n",
        "DOMAINE=app.exemple.test\nMALICA_ENVIRONNEMENT=production\n",
        "DOMAINE=staging.exemple.test\nMALICA_ENVIRONNEMENT=staging\n",
        "MALICA_ENVIRONNEMENT=Pilote\n",
        "MALICA_ENVIRONNEMENT=pilote2\n",
        "MALICA_ENVIRONNEMENT=pilote \n",
        // La dernière ligne l'emporte, comme pour compose.
        "MALICA_ENVIRONNEMENT=pilote\nMALICA_ENVIRONNEMENT=production\n",
        "# MALICA_ENVIRONNEMENT=pilote\n",
      ]) {
        const r = remettre(env);
        assert.equal(r.code, 4, env);
        assert.match(r.erreur, /n'est pas le pilote/, env);
        assert.deepEqual(r.appels, [], `${env} : docker ne doit pas être appelé`);
      }
    });

    const STAGING =
      "DOMAINE=staging.exemple.test\nVERSION=v0.0.1\nMALICA_ENVIRONNEMENT=staging\nJWT_SECRET=garde-moi\n";

    it("la phrase du staging n'efface que le staging, et jamais le pilote", () => {
      for (const env of [
        PILOTE,
        "DOMAINE=app.exemple.test\nMALICA_ENVIRONNEMENT=production\n",
        "MALICA_ENVIRONNEMENT=Staging\n",
      ]) {
        const r = remettre(env, "EFFACER-LE-STAGING");
        assert.equal(r.code, 4, env);
        assert.match(r.erreur, /n'est pas le staging/, env);
        assert.deepEqual(r.appels, [], env);
      }
      const r = remettre(STAGING, "EFFACER-LE-STAGING");
      assert.equal(r.code, 0, r.erreur);
      assert.ok(r.appels.some((a) => /drop database malica with \(force\)/.test(a)));
      assert.equal(r.env, STAGING, "le .env reste tel quel");
      assert.match(r.sortie, /OK {2}staging remis à zéro/);
    });

    it("refuse sans la confirmation exacte, même lancé à la main sur le pilote", () => {
      for (const confirmation of ["", "effacer-le-pilote", "EFFACER-LE-PILOTE;id", "oui"]) {
        const r = remettre(PILOTE, confirmation);
        assert.equal(r.code, 2, confirmation);
        assert.deepEqual(r.appels, [], confirmation);
      }
    });

    it("sur le pilote : sauvegarde, arrêt, base recréée, pièces vidées, migrations, relance — dans cet ordre", () => {
      const r = remettre(PILOTE);
      assert.equal(r.code, 0, r.erreur);
      const rang = (motif) => {
        const i = r.appels.findIndex((a) => motif.test(a));
        assert.notEqual(i, -1, `appel attendu : ${motif}\n${r.appels.join("\n")}`);
        return i;
      };
      const sauvegarde = rang(/exec -T sauvegarde sauvegarder\.sh avant-remise-a-zero$/);
      const arret = rang(/ stop api web$/);
      const effacement = rang(/drop database malica with \(force\)/);
      const pieces = rang(
        /run --rm --no-deps -T --entrypoint sh api -c find \/pieces \/journal -mindepth 1 -delete/,
      );
      const migrations = rang(/ run --rm -T migrer$/);
      const relance = rang(/ up -d --remove-orphans$/);
      assert.ok(sauvegarde < arret, "la sauvegarde précède l'arrêt");
      assert.ok(arret < effacement, "l'API est arrêtée avant que la base ne tombe");
      assert.ok(effacement < pieces && pieces < migrations && migrations < relance);
      assert.match(
        r.appels[effacement],
        /create database malica template template0 encoding 'UTF8'/,
      );
      // Ce qui ne doit JAMAIS partir : les volumes (certificats, sauvegardes), les images.
      for (const a of r.appels) {
        assert.doesNotMatch(a, /\bdown\b|\bvolume\b|\brm -[a-z]*f|sauvegardes/, a);
      }
      assert.equal(r.env, PILOTE, "le .env — secrets, domaine, OCR — reste tel quel");
      assert.match(r.sortie, /comptes dans la base neuve : 0/);
    });
  },
);

/**
 * La phrase est la même partout, et le workflow refuse avant toute machine.
 *
 * Trois endroits la contrôlent — deployer.yml, porte-ssh.sh, deployer.sh — et
 * une divergence rendrait le geste impossible (au mieux) ou ferait croire
 * qu'un verrou existe alors qu'il n'est jamais atteint. La vérification de la
 * demande du workflow est extraite et JOUÉE, pas relue.
 */
describe("la remise à zéro dans le workflow de déploiement", () => {
  const WORKFLOW = readFileSync(
    fileURLToPath(new URL("../.github/workflows/deployer.yml", import.meta.url)),
    "utf8",
  );
  const PORTE_SOURCE = readFileSync(PORTE, "utf8");
  const DEPLOYEUR_SOURCE = readFileSync(
    fileURLToPath(new URL("./deployer.sh", import.meta.url)),
    "utf8",
  );
  const phrase = WORKFLOW.match(/^ {2}CONFIRMATION_REMISE_A_ZERO: (\S+)$/m)?.[1];
  const phraseStaging = WORKFLOW.match(/^ {2}CONFIRMATION_REMISE_A_ZERO_STAGING: (\S+)$/m)?.[1];

  /** Le bloc `run: |` d'une étape, désindenté. */
  function etape(nom) {
    const lignes = WORKFLOW.split("\n");
    const debut = lignes.findIndex((l) => l.trim() === `- name: ${nom}`);
    assert.notEqual(debut, -1, `étape « ${nom} » introuvable`);
    const run = lignes.findIndex((l, i) => i > debut && /^\s+run: \|$/.test(l));
    const retrait = lignes[run].search(/\S/);
    const corps = [];
    for (const l of lignes.slice(run + 1)) {
      if (l.trim() !== "" && l.search(/\S/) <= retrait) break;
      corps.push(l.slice(retrait + 2));
    }
    return corps.join("\n");
  }

  it("écrit la même phrase que la porte et le déployeur", () => {
    assert.ok(phrase, "CONFIRMATION_REMISE_A_ZERO absente de l'env du workflow");
    assert.ok(phraseStaging, "CONFIRMATION_REMISE_A_ZERO_STAGING absente de l'env du workflow");
    assert.notEqual(phraseStaging, phrase);
    assert.match(
      DEPLOYEUR_SOURCE,
      new RegExp(`^CONFIRMATION_REMISE_A_ZERO_STAGING=${phraseStaging}$`, "m"),
    );
    assert.match(PORTE_SOURCE, new RegExp(`--remise-a-zero ${phraseStaging}$`, "m"));
    assert.match(DEPLOYEUR_SOURCE, new RegExp(`^CONFIRMATION_REMISE_A_ZERO=${phrase}$`, "m"));
    assert.match(PORTE_SOURCE, new RegExp(`= "${phrase}" \\]`));
    assert.match(PORTE_SOURCE, new RegExp(`--remise-a-zero ${phrase}$`, "m"));
  });

  it(
    "refuse la production, une phrase inexacte, et tout mélange avec version, journal ou lectures",
    { skip: BASH ? false : "bash absent du PATH" },
    () => {
      const script = etape("Vérifier la demande");
      const jouer = (entrees) => {
        try {
          execFileSync("bash", ["-e", "-c", script], {
            env: {
              PATH: process.env.PATH,
              CONFIRMATION_REMISE_A_ZERO: phrase,
              CONFIRMATION_REMISE_A_ZERO_STAGING: phraseStaging,
              VERSION: "",
              JOURNAL: "",
              LECTURES: "",
              REMISE_A_ZERO: "",
              ENVIRONNEMENT: "pilote",
              ...entrees,
            },
            stdio: "ignore",
          });
          return 0;
        } catch (e) {
          return e.status ?? 1;
        }
      };
      assert.equal(jouer({ REMISE_A_ZERO: phrase }), 0);
      assert.equal(jouer({ REMISE_A_ZERO: phraseStaging, ENVIRONNEMENT: "staging" }), 0);
      assert.equal(jouer({ REMISE_A_ZERO: phraseStaging, ENVIRONNEMENT: "pilote" }), 1);
      assert.equal(jouer({ REMISE_A_ZERO: phraseStaging, ENVIRONNEMENT: "production" }), 1);
      for (const cas of [
        { REMISE_A_ZERO: phrase, ENVIRONNEMENT: "production" },
        { REMISE_A_ZERO: phrase, ENVIRONNEMENT: "staging" },
        { REMISE_A_ZERO: phrase, VERSION: "v0.2.141" },
        { REMISE_A_ZERO: phrase, JOURNAL: "28AE8D15" },
        { REMISE_A_ZERO: phrase, LECTURES: "3" },
        { REMISE_A_ZERO: phrase.toLowerCase() },
        { REMISE_A_ZERO: `${phrase} ` },
        { REMISE_A_ZERO: `${phrase}; id` },
        { REMISE_A_ZERO: "oui" },
      ]) {
        assert.equal(jouer(cas), 1, JSON.stringify(cas));
      }
      // Ce qui marchait avant marche encore.
      assert.equal(jouer({ VERSION: "v0.2.141" }), 0);
      assert.equal(jouer({ JOURNAL: "28AE8D15" }), 0);
      assert.equal(jouer({ LECTURES: "3" }), 0);
    },
  );

  it("prend l'instantané AVANT la remise à zéro, et ne touche que le pilote", () => {
    const instantane = WORKFLOW.indexOf(
      "- name: Remise à zéro — instantané des disques de la machine",
    );
    const remise = WORKFLOW.indexOf("- name: Remettre le pilote à zéro");
    assert.ok(instantane > 0 && remise > instantane, "l'instantané précède la demande à la porte");
    for (const debut of [instantane, remise]) {
      const condition = WORKFLOW.slice(debut).match(/\n\s+if: (.*)\n/)?.[1] ?? "";
      assert.match(condition, /github\.event\.inputs\.environnement == 'pilote'/);
      assert.match(condition, /github\.event\.inputs\.remise_a_zero != ''/);
    }
    // La relecture ne part pas à la place de la remise à zéro.
    const relecture = WORKFLOW.indexOf("- name: Relire le pilote");
    assert.match(
      WORKFLOW.slice(relecture).match(/\n\s+if: (.*)\n/)?.[1] ?? "",
      /remise_a_zero == ''/,
    );
    // Le serveur apprend qu'il est le pilote par le déploiement.
    assert.match(
      WORKFLOW,
      /MALICA_ENVIRONNEMENT: \$\{\{ github\.event\.inputs\.environnement \}\}/,
    );
    assert.match(DEPLOYEUR_SOURCE, /^\s+MALICA_ENVIRONNEMENT\)$/m);
  });
});

/**
 * La sauvegarde d'avant la remise à zéro ne se perd pas dans la rotation.
 *
 * `sauvegarder.sh` ne garde que les deux derniers `malica-*.dump`, et
 * `restaurer.sh` prend le dernier `malica-*.dump` pour « le plus récent ». Un
 * dump d'avant-effacement nommé comme eux serait supprimé à la sauvegarde
 * suivante — ou pris pour la base d'aujourd'hui.
 */
describe("la sauvegarde d'avant la remise à zéro", () => {
  const source = readFileSync(
    fileURLToPath(new URL("./sauvegarde/sauvegarder.sh", import.meta.url)),
    "utf8",
  );

  it("porte un nom que la rotation ne voit pas, et se relit avant de rendre la main", () => {
    const nom = source.match(
      /dump="\$DUMPS\/([a-z-]+)\$\(horodatage\)\.dump"\n\s+dumper "\$dump"\n\s+pg_restore --list/,
    )?.[1];
    assert.equal(nom, "avant-remise-a-zero-");
    assert.ok(!nom.startsWith("malica-"));
    assert.match(
      source,
      /find "\$DUMPS" -maxdepth 1 -name 'malica-\*\.dump' \| sort -r \| tail -n \+3/,
    );
    assert.match(source, /^avant-remise-a-zero\) avant_remise_a_zero ;;$/m);
  });
});

/**
 * Sans dump relu, rien ne migre. La règle vit dans la composition : le serveur joue le deployer.sh de
 * la version d'avant, mais la composition de la nouvelle.
 */
describe("la base d'avant une migration", () => {
  const compose = readFileSync(fileURLToPath(new URL("./compose.yml", import.meta.url)), "utf8");
  const service = (nom) =>
    compose.match(new RegExp(`^  ${nom}:\\n(?:(?:    .*|\\s*)\\n)+`, "m"))?.[0] ?? "";

  it("se garde avant que `migrer` ne parte, et son échec l'arrête", () => {
    assert.match(
      service("migrer"),
      /depends_on:[\s\S]*avant-migration:\n\s+condition: service_completed_successfully/,
    );
    const garde = service("avant-migration");
    assert.match(garde, /command: \["sauvegarder\.sh", "avant-migration"\]/);
    assert.match(garde, /- sauvegardes:\/sauvegardes/);
    assert.match(garde, /restart: "no"/);
  });

  /** Un serveur jetable, une version déposée, un faux docker qui échoue sur `echec`. */
  function deployer(echec) {
    const racine = mkdtempSync(join(tmpdir(), "deploiement-"));
    const depot = join(racine, "depot");
    const outils = join(racine, "outils");
    const trace = join(racine, "docker.txt");
    mkdirSync(join(depot, "infra"), { recursive: true });
    mkdirSync(outils);
    const git = (...args) => execFileSync("git", ["-C", depot, ...args], { stdio: "pipe" });
    git("init", "--quiet");
    git(
      ...["-c", "user.name=essai", "-c", "user.email=essai@exemple.test"],
      ...["-c", "commit.gpgsign=false", "commit", "--quiet", "--allow-empty", "-m", "essai"],
    );
    git("update-ref", "refs/depose/v0.0.2", "HEAD");
    writeFileSync(join(racine, ".env"), "DOMAINE=essai.exemple.test\nVERSION=v0.0.1\n");
    writeFileSync(
      join(outils, "docker"),
      `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "${trace}"\ncase "$*" in\n*"${echec}"*) exit 1 ;;\nesac\nexit 0\n`,
    );
    writeFileSync(join(outils, "curl"), "#!/usr/bin/env bash\nexit 0\n");
    for (const o of ["docker", "curl"]) chmodSync(join(outils, o), 0o755);
    const r = spawnSync(
      "bash",
      [fileURLToPath(new URL("./deployer.sh", import.meta.url)), "v0.0.2"],
      {
        env: { ...process.env, MALICA_RACINE: racine, PATH: `${outils}:${process.env.PATH}` },
        input: "",
        encoding: "utf8",
      },
    );
    return { ...r, appels: readFileSync(trace, "utf8").trim().split("\n") };
  }

  it("se garde avant que les services ne changent", { skip: !BASH }, () => {
    const r = deployer("jamais");
    assert.equal(r.status, 0, r.stderr);
    const garde = r.appels.findIndex((a) => a.endsWith("run --rm -T avant-migration"));
    const demarrage = r.appels.findIndex((a) => a.endsWith("up -d --remove-orphans"));
    assert.ok(garde >= 0 && garde < demarrage, r.appels.join("\n"));
  });

  it("ne touche à aucun service quand la base n'a pas pu être gardée", { skip: !BASH }, () => {
    const r = deployer("run --rm -T avant-migration");
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /la version en service reste servie/);
    assert.ok(!r.appels.some((a) => / up /.test(a)), r.appels.join("\n"));
  });
});
