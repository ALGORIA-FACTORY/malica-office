# Digital Asset Links

`assetlinks.json` lie chaque domaine servi par ce Caddy (staging, pilote,
production) à l'app Android `com.algoriafactory.malica` :

- `handle_all_urls` : un lien vers l'app web (e-mail d'invitation, de
  confirmation, de réinitialisation, lien partagé) ouvre l'app installée au
  lieu du navigateur (Android App Links, `AndroidManifest.xml`) ;
- `get_login_creds` : le Gestionnaire de mots de passe de Google propose dans
  l'app les identifiants enregistrés sur le site, et inversement.

Les empreintes SHA-256 viennent de Play Console › Protected with Play ›
App signing (relevé du 22/12/2026) : clé de signature classique, clé
post-quantique, ancienne clé du 8/09/2026, clé d'importation. Le fichier n'a
aucun domaine : la cible web est implicitement le domaine qui le sert.

Servi tel quel par Caddy (`/.well-known/assetlinks.json`, `application/json`,
sans redirection), voir `../Caddyfile`. Valider avec
https://developers.google.com/digital-asset-links/tools/generator.

La seconde déclaration désigne le site lui-même (`get_login_creds`, cible
`web`), comme l'exige Google pour le partage des identifiants. Son adresse est
rendue par Caddy (`templates`, `{{.Host}}`) : une seule copie sert le pilote,
la production et le staging, chacun avec son propre hôte.
