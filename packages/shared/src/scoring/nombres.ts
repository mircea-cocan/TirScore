/**
 * Arithmétique décimale sûre.
 *
 * Les scores décimaux (finale ISSF au dixième d'anneau) additionnés en flottant dérivent
 * (`10.9 + 10.4 → 21.299999999999997`). On somme donc en entiers mis à l'échelle.
 */

/** Nombre de décimales significatives d'un nombre fini. */
export function nbDecimales(valeur: number): number {
  if (!Number.isFinite(valeur) || Number.isInteger(valeur)) return 0;
  const texte = String(valeur);
  const exposant = texte.indexOf('e');
  if (exposant !== -1) {
    // Notation scientifique : on repasse par une écriture décimale bornée.
    return Math.min(20, Math.max(0, -Number.parseInt(texte.slice(exposant + 1), 10)));
  }
  const point = texte.indexOf('.');
  return point === -1 ? 0 : texte.length - point - 1;
}

/** Arrondi à `decimales` chiffres après la virgule, sans dérive de représentation. */
export function arrondir(valeur: number, decimales = 0): number {
  const facteur = 10 ** decimales;
  return Math.round((valeur + Number.EPSILON * Math.sign(valeur)) * facteur) / facteur;
}

/** Somme exacte : l'échelle est celle du terme le plus précis. */
export function sommeExacte(valeurs: readonly number[]): number {
  if (valeurs.length === 0) return 0;
  const decimales = valeurs.reduce((max, v) => Math.max(max, nbDecimales(v)), 0);
  if (decimales === 0) return valeurs.reduce((somme, v) => somme + v, 0);
  const facteur = 10 ** decimales;
  const total = valeurs.reduce((somme, v) => somme + Math.round(v * facteur), 0);
  return total / facteur;
}

/** Moyenne exacte, arrondie à `decimales`. */
export function moyenneExacte(valeurs: readonly number[], decimales = 3): number {
  if (valeurs.length === 0) return 0;
  return arrondir(sommeExacte(valeurs) / valeurs.length, decimales);
}
