import type { ScoringConfig, ValeursAutorisees } from '../domain/config.js';
import { arrondir, nbDecimales } from './nombres.js';

/** Nombre maximal de valeurs générées pour l'aide à la saisie (clavier de la PWA). */
const MAX_VALEURS_ENUMEREES = 200;

/** Conversion d'une valeur brute saisie en points, selon le barème du type de série (§5.2). */
export function pointsDuCoup(valeur: number | null, config: ScoringConfig): number {
  if (valeur === null) return 0;
  const { bareme } = config;
  switch (bareme.type) {
    case 'identite':
      return valeur;
    case 'table': {
      const points = bareme.table[String(valeur)];
      return points ?? bareme.defaut;
    }
    case 'touche':
      return valeur >= bareme.seuilTouche ? bareme.valeurTouche : 0;
  }
}

/**
 * Mouche / centre du coup, selon la règle du type de série (§5.2).
 *
 * `deduite` : la valeur code le centre (cible décimale). `saisie` : la valeur ne peut pas le coder
 * (anneaux entiers), le coup porte l'information lui-même.
 */
export function estMouche(
  coup: { valeur: number | null; mouche?: boolean },
  config: ScoringConfig,
): boolean {
  switch (config.mouche.type) {
    case 'aucune':
      return false;
    case 'deduite':
      return coup.valeur !== null && coup.valeur >= config.mouche.seuil;
    case 'saisie':
      return coup.mouche === true && moucheAutorisee(coup.valeur, config);
  }
}

/**
 * La mouche peut-elle être posée sur ce coup ? Une seule réponse pour la validation serveur et
 * pour le clavier de saisie : le drapeau n'a de sens que sur un coup renseigné, assez haut, et
 * d'un type de série qui le saisit.
 */
export function moucheAutorisee(valeur: number | null, config: ScoringConfig): boolean {
  if (config.mouche.type !== 'saisie' || valeur === null) return false;
  return config.mouche.valeurMinimale === null || valeur >= config.mouche.valeurMinimale;
}

/** Coup comptant comme un « 10 » pour le départage. */
export function estDix(valeur: number | null, config: ScoringConfig): boolean {
  if (valeur === null || config.seuilDix === null) return false;
  return valeur >= config.seuilDix;
}

/** Validation d'un coup à la saisie : la valeur appartient-elle au domaine autorisé ? */
export function valeurAutorisee(valeur: number, valeurs: ValeursAutorisees): boolean {
  if (!Number.isFinite(valeur)) return false;
  if (valeurs.type === 'enumeration') {
    return valeurs.valeurs.includes(valeur);
  }
  if (valeur < valeurs.min || valeur > valeurs.max) return false;
  // L'échelle inclut les décimales de la valeur soumise : sans cela, un 9.5 sur une grille au pas
  // de 1 serait arrondi à 10 et accepté à tort.
  const decimales = Math.max(
    nbDecimales(valeurs.pas),
    nbDecimales(valeurs.min),
    nbDecimales(valeur),
  );
  const facteur = 10 ** decimales;
  const ecart = Math.round((valeur - valeurs.min) * facteur);
  const pas = Math.round(valeurs.pas * facteur);
  return pas > 0 && ecart % pas === 0;
}

/**
 * Liste des valeurs saisissables, pour construire le clavier de saisie.
 * `null` quand le domaine est trop large pour être énuméré utilement.
 */
export function valeursSaisissables(valeurs: ValeursAutorisees): number[] | null {
  if (valeurs.type === 'enumeration') return [...valeurs.valeurs];
  const decimales = nbDecimales(valeurs.pas);
  const nb = Math.floor((valeurs.max - valeurs.min) / valeurs.pas) + 1;
  if (nb <= 0 || nb > MAX_VALEURS_ENUMEREES) return null;
  return Array.from({ length: nb }, (_, i) => arrondir(valeurs.min + i * valeurs.pas, decimales));
}

/** Score maximal d'une série complète, utile pour l'affichage (« 574 / 600 »). */
export function pointsMaximum(config: ScoringConfig, nbCoups: number): number {
  const candidats =
    valeursSaisissables(config.valeurs) ??
    (config.valeurs.type === 'intervalle' ? [config.valeurs.max] : config.valeurs.valeurs);
  const meilleurCoup = candidats.reduce((max, v) => Math.max(max, pointsDuCoup(v, config)), 0);
  return arrondir(meilleurCoup * nbCoups, 1);
}
