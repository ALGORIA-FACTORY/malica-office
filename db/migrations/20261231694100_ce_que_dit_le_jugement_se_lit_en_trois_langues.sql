-- What a document's assessment says is read in the person's language.
--
-- The refusal of a recognised title (`ref.titres_de_piece.refus`) and the sentence of the
-- LIAISON_OBLIGATOIRE control were written in French only: the accountant's screen showed them as
-- they are in Arabic and in English. The French text does not change.
--
-- Replay: columns are added once, texts are set by their exact French counterpart.

begin;

alter table ref.titres_de_piece
  add column if not exists refus_en text,
  add column if not exists refus_ar text;

update ref.titres_de_piece t
   set refus_en = v.en, refus_ar = v.ar
  from (values
    ('Le document est une facture proforma (titre « {titre} ») : ce n''est pas une pièce comptable, il ne se comptabilise pas.',
     'The document is a proforma invoice (title “{titre}”): it is not an accounting document and is not recorded.',
     'الوثيقة فاتورة شكلية (العنوان «{titre}»): ليست وثيقة محاسبية ولا تُسجَّل.'),
    ('Le document est un devis (titre « {titre} ») : ce n''est pas une pièce comptable, il ne se comptabilise pas.',
     'The document is a quote (title “{titre}”): it is not an accounting document and is not recorded.',
     'الوثيقة عرض أسعار (العنوان «{titre}»): ليست وثيقة محاسبية ولا تُسجَّل.'),
    ('Le document est un bon de livraison (titre « {titre} ») : ce n''est pas une pièce comptable, il ne se comptabilise pas.',
     'The document is a delivery note (title “{titre}”): it is not an accounting document and is not recorded.',
     'الوثيقة وصل تسليم (العنوان «{titre}»): ليست وثيقة محاسبية ولا تُسجَّل.'),
    ('Le document est un bon de commande (titre « {titre} ») : ce n''est pas une pièce comptable, il ne se comptabilise pas.',
     'The document is a purchase order (title “{titre}”): it is not an accounting document and is not recorded.',
     'الوثيقة طلبية (العنوان «{titre}»): ليست وثيقة محاسبية ولا تُسجَّل.'),
    ('Avoir : à saisir par la comptabilité (titre « {titre} »).',
     'Credit note: to be entered by the accountant (title “{titre}”).',
     'إشعار دائن: تسجّله المحاسبة (العنوان «{titre}»).'),
    ('Avoir : à saisir par la comptabilité (marque « {titre} » imprimée sur la pièce).',
     'Credit note: to be entered by the accountant (mark “{titre}” printed on the document).',
     'إشعار دائن: تسجّله المحاسبة (العبارة «{titre}» مطبوعة على الوثيقة).')
  ) as v (fr, en, ar)
 where t.refus = v.fr;

-- A title without its three texts would show French to someone who reads Arabic: it is refused.
alter table ref.titres_de_piece
  alter column refus_en set not null,
  alter column refus_ar set not null,
  drop constraint if exists titres_de_piece_refus_traduit,
  add constraint titres_de_piece_refus_traduit
    check (length(btrim(refus_en)) > 0 and length(btrim(refus_ar)) > 0);

-- The sentence of a control that reaches the screen, in the two other languages: both or none.
alter table ref.entry_controls
  add column if not exists message_en text,
  add column if not exists message_ar text,
  drop constraint if exists entry_controls_message_traduit,
  add constraint entry_controls_message_traduit check ((message_en is null) = (message_ar is null));

update ref.entry_controls
   set message_en = 'The role {role} is not linked to any account for this file. Link it in the chart of accounts settings.',
       message_ar = 'الدور {role} غير مرتبط بأي حساب في هذا الملف. اربطه في إعدادات المخطط المحاسبي.'
 where code = 'LIAISON_OBLIGATOIRE';

commit;
