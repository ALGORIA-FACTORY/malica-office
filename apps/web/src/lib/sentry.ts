/**
 * Ce que Malica prend à Sentry, et rien d'autre.
 *
 * `telemetrie.ts` charge ce module à la demande. Demander `@sentry/react` ou
 * `@sentry/capacitor` par un import dynamique garde tout le paquet, dont
 * l'enregistrement d'écran et le formulaire d'avis, que Malica n'utilise pas :
 * nommées ici, les trois fonctions entrent seules dans le bundle de la coque.
 */
export { init, setTag } from "@sentry/capacitor";
export { init as initReact } from "@sentry/react";
