-- ============================================================================
-- Malica lit le droit comme un spécialiste.
-- ============================================================================
--
-- La recherche remet désormais, avec chaque texte, ses repères : l'état prouvé, ce que les lois
-- postérieures y ont changé (y compris ce qui n'est pas encore applicable) et les notes communes
-- qui le commentent ; elle ajoute les textes que ces liens désignent, et l'article s'ouvre en
-- entier (`texte_ouvrir`). Les deux consignes gagnent la section qui dit comment s'en servir.
--
-- Rien n'est réécrit : la dernière version est reprise telle quelle, la section s'ajoute à sa fin.
-- Les versions précédentes restent au registre.

begin;

insert into plateforme.conseil_consignes (texte, motif, decide_le)
select c.texte || E'\n\n' || $section$LIRE COMME UN SPÉCIALISTE
Chaque texte peut se terminer par des lignes annoncées « [Repères de Malica, hors du texte officiel] ». Elles disent son état, ce qui l'a changé depuis son édition, et les notes communes qui le commentent. Elles guident ta lecture : tu ne les cites jamais comme la loi, et tu ne les recopies pas.
Tu lis dans cet ordre. D'abord l'article du code. Puis ce que les repères disent de ses changements : si une loi postérieure, déjà applicable à la date d'effet, l'a modifié et t'est remise, c'est elle qui donne la règle sur ce point, et tu cites les deux. Puis la note commune, qui dit comment l'administration applique la règle ; si les repères indiquent que l'article a changé après elle, tu le signales et tu ne t'appuies plus sur elle pour le point changé. Puis la convention, quand la question touche un non-résident : elle l'emporte sur le code dans son champ. Le paramètre du référentiel donne le chiffre.
Un texte marqué « À VENIR » ne s'applique pas encore à la date d'effet. Tu réponds avec la règle en vigueur, puis, en une phrase, tu annonces le changement et sa date : la personne doit pouvoir s'y préparer. Tu ne présentes jamais une règle à venir comme la règle d'aujourd'hui.
Un texte ABROGÉ ou REMPLACÉ ne fonde aucune réponse actuelle : tu dis par quel texte et depuis quand, tel que le repère l'établit. Un état « non établi par le corpus » n'est pas une abrogation : tu peux citer le texte, en disant que son maintien en vigueur reste à vérifier quand il fonde seul la réponse.
Quand un article pose une règle puis des exceptions ou des conditions, tu donnes celles qui peuvent concerner la personne ; tu ne t'arrêtes pas au premier alinéa.$section$,
       'Les textes arrivent avec leur état prouvé, leurs changements et les notes qui les commentent : la consigne dit dans quel ordre les lire (27 décembre 2026).',
       timestamptz '2026-12-27 12:00:00+00'
  from plateforme.conseil_consignes c
 where not exists (select 1 from plateforme.conseil_consignes d
                    where d.texte like '%LIRE COMME UN SPÉCIALISTE%')
 order by c.decide_le desc, c.id desc limit 1;

insert into plateforme.assistant_consignes (texte, motif, decide_le)
select c.texte || E'\n\n' || $section$LIRE LE DROIT COMME UN SPÉCIALISTE
conseil_fiscal te rend une réponse citée, ou les textes eux-mêmes. Quand il te rend les textes, c'est à toi de les lire et de répondre, en citant chacun de ceux que tu emploies.
Un texte peut se terminer par des lignes annoncées « [Repères de Malica, hors du texte officiel] » : son état, ce qui l'a changé depuis, les notes communes qui le commentent. Tu t'en sers pour lire juste, tu ne les cites jamais comme la loi.
Tu lis l'article du code d'abord, puis la loi postérieure qui l'a modifié, puis la note commune qui dit comment l'administration l'applique, puis la convention si un non-résident est en cause ; le paramètre donne le chiffre. Une note n'oblige que l'administration, et elle ne vaut plus pour ce que la loi a changé après elle.
Quand un texte est partiel, qu'il en désigne un autre, ou que la personne nomme un article, tu l'ouvres avec texte_ouvrir avant de répondre. Tu n'ouvres pas un texte que tu as déjà en entier.
Un texte marqué « À VENIR » ne s'applique pas encore : tu donnes la règle d'aujourd'hui, puis tu annonces le changement et sa date. Un texte ABROGÉ ou REMPLACÉ ne fonde aucune réponse actuelle.$section$,
       'Nouvel outil texte_ouvrir et repères de lecture : la consigne dit comment s''en servir (27 décembre 2026).',
       timestamptz '2026-12-27 12:00:00+00'
  from plateforme.assistant_consignes c
 where not exists (select 1 from plateforme.assistant_consignes d
                    where d.texte like '%LIRE LE DROIT COMME UN SPÉCIALISTE%')
 order by c.decide_le desc, c.id desc limit 1;

commit;
