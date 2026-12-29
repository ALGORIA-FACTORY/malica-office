// Combien de pièces le serveur a reçues, avec leur fichier, pour le compte de parcours.
// Lu directement au serveur, l'application fermée : l'ouvrir ferait partir la file.
var API = "http://localhost:8080";
var JSON_ = { "Content-Type": "application/json" };

function appeler(chemin, corps, entetes) {
  var r = http.post(API + chemin, { headers: entetes, body: JSON.stringify(corps) });
  if (!r.ok) throw new Error(chemin + " : " + r.status);
  return json(r.body);
}

if (!output.jeton) {
  output.jeton = appeler(
    "/auth/connexion",
    { email: MALICA_EMAIL, motDePasse: MALICA_MOT_DE_PASSE },
    JSON_,
  ).jeton;
}

function rpc(depot, methode, args) {
  return appeler(
    "/rpc",
    { depot: depot, methode: methode, args: args },
    { "Content-Type": "application/json", Authorization: "Bearer " + output.jeton },
  ).resultat;
}

var recues = 0;
var societes = rpc("identite", "listMyOrganizations", []);
for (var i = 0; i < societes.length; i++) {
  var pieces = rpc("capture", "listAvecLecture", [societes[i].id]);
  for (var j = 0; j < pieces.length; j++) {
    var contenu = http.get(API + "/pieces/" + pieces[j].id + "/contenu", {
      headers: { Authorization: "Bearer " + output.jeton },
    });
    if (contenu.ok) recues += 1;
  }
}
if (output.avant == null) output.avant = recues;
output.arrivees = recues - output.avant;
console.log("pièces reçues : " + recues + " ; arrivées depuis le début : " + output.arrivees);
