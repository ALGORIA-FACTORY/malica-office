-- Le carburant est une fourniture (606), et un leasing se choisit.
--
-- ================================================================== POURQUOI
--
-- Constat des schémas du 24 décembre 2026. Deux règles de libellé se trompaient de compte :
--
--   - le CARBURANT se rangeait avec le transport (624, « transports de biens et transports
--     collectifs du personnel »). C'est un achat non stocké de fournitures : NC 01, compte 606 ;
--   - le LEASING se rangeait d'office en loyer (613). Un contrat de location-financement se juge
--     d'abord sur ses clauses (NC 41, § 6 à 16) : selon le résultat, la redevance est une charge,
--     ou le bien entre au bilan et la redevance rembourse une dette. Le mot seul ne le dit pas.
--     La nature est donc à choisir, et la comptabilité décide.
--
-- Une location SIMPLE de matériel, de véhicule ou d'engin reste en loyer.
--
-- ================================================================== CE QUI SE FAIT
--
-- Les règles fausses se closent, elles ne s'effacent pas ; celles qui les remplacent disent le
-- reste mot pour mot. Aucune écriture passée n'est touchée : seule une proposition à venir change.

begin;

do $$
declare
  v_regle ref.charge_famille_rules;
  v_reste text;
  v_n     integer := 0;
begin
  for v_regle in
    select r.* from ref.charge_famille_rules r
     where r.match_kind = 'designation_pattern' and r.valid_to is null
       and ((r.famille_code = 'TRANSPORT' and r.pattern like '%carburant%')
         or (r.famille_code = 'LOYER' and r.pattern like '%leasing%'))
  loop
    v_reste := replace(v_regle.pattern, '|leasing', '');
    v_reste := regexp_replace(v_reste,
      '\(carburant\|gasoil\|gazoil\|essence\|station \+(service|\([^)]*\))\|', '(');
    if v_reste ~ '(leasing|carburant|gasoil|gazoil|essence|station)' or v_reste !~ '^\(.*\)$' then
      raise exception 'règle % non reconnue : %', v_regle.famille_code, v_reste;
    end if;
    insert into ref.charge_famille_rules
      (pack_version_id, famille_code, match_kind, pattern, priority, valid_from)
    values (v_regle.pack_version_id, v_regle.famille_code, v_regle.match_kind, v_reste,
            v_regle.priority, v_regle.valid_from);
    update ref.charge_famille_rules set valid_to = valid_from - 1 where id = v_regle.id;
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then
    raise exception 'aucune règle de carburant ni de leasing à corriger';
  end if;
end
$$;

insert into ref.charge_famille_rules
  (pack_version_id, famille_code, match_kind, pattern, priority, valid_from)
select f.pack_version_id, f.code, 'designation_pattern', r.pattern, r.priority, f.valid_from
  from ref.charge_familles f
  join (values
    ('FOURNITURES', '606',
     '(carburant|gasoil|gazoil|gazole|essence|station +(service|shell|total|agil|ola))', 5),
    -- Le transporter reste un transport.
    ('TRANSPORT', '624', '(transport +(de +|du +|d.)?(carburant|gasoil|gazoil|gazole|essence))', 4),
    -- Un leasing NOMME presque toujours le bien loué : « Leasing ordinateur » suivrait la règle de
    -- l'ordinateur, et passerait pour un achat de matériel. Le contrat passe donc avant l'objet.
    ('NON_CLASSE', null, '(leasing|cr[eé]dit[- ]?bail|location[- ]financement)', 1)
  ) as r(famille, compte, pattern, priority)
    on r.famille = f.code and r.compte is not distinct from f.main_account
 where f.valid_to is null;

commit;
