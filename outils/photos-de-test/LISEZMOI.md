# Photos de test

Des photos de téléphone de pièces **fictives**, imprimées puis photographiées, pour mesurer la
chaîne de lecture avec le vrai OCR (`banc-moteur.yml`, genre `photo`).

| Photo                  | Pièce                                                                                                                                                                        | Vérité                                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `banque-du-jasmin.jpg` | Relevé de la « Banque du Jasmin », banque, compte et données fictifs (mention imprimée en pied : « Document de test OCR - banque, compte et données fictifs - sans valeur ») | `banque-du-jasmin.verite.json` : soldes, totaux et les 18 lignes, relevés sur la photo |

Lancer le banc sur une photo :

```
gh workflow run banc-moteur.yml -f genre=photo \
  -f jeu=outils/photos-de-test/banque-du-jasmin.jpg:outils/photos-de-test/banque-du-jasmin.verite.json
```

Aucune pièce réelle ici : une pièce réelle se mesure sur place (`--corpus photo:`), jamais versée.
