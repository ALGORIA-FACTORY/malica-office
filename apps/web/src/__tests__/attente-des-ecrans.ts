/**
 * Avant chaque épreuve qui monte un écran : le temps qu'on lui laisse pour se montrer.
 *
 * Testing Library abandonne après une seconde. Le premier écran d'un fichier charge ses modules à la
 * demande : sur une machine occupée, cette seconde passait avant lui, et l'épreuve accusait un écran
 * qui allait venir. Rien n'est jugé moins sévèrement : un écran qui ne vient pas échoue toujours, et
 * un écran prêt n'attend pas.
 */
if (typeof document !== "undefined") {
  const { configure } = await import("@testing-library/dom");
  configure({ asyncUtilTimeout: 10_000 });
}

export {};
