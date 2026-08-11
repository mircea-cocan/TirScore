/**
 * Regroupement des séries pour la saisie (§6.2).
 *
 * Sur certains matchs, le tireur tire deux séries d'affilée puis annonce les deux scores d'un coup.
 * L'enchaînement de la discipline le déclare série par série : « celle-ci se saisit avec la
 * suivante ». L'écran de saisie n'affiche alors qu'une pastille pour la paire et enchaîne les coups
 * des deux séries.
 *
 * C'est une commodité d'écran, pas une règle de calcul : l'appariement ne change ni les totaux, ni
 * les sous-totaux de phase, ni le classement. Chaque série reste enregistrée pour elle-même.
 */

export interface SerieAppariable {
  ordre: number;
  apparieSuivante: boolean;
}

/**
 * Ordres des séries à saisir ensemble, dans l'ordre de tir : une paire, ou une série seule.
 *
 * Un groupe vaut **au plus deux séries**. Si la seconde d'une paire porte elle aussi le drapeau,
 * il est ignoré : une paire n'est pas une chaîne, sinon une discipline entièrement cochée ne ferait
 * plus qu'un seul groupe. Une série cochée sans suivante reste seule.
 */
export function groupesDeSaisie(enchainement: readonly SerieAppariable[]): number[][] {
  const ordonne = [...enchainement].sort((a, b) => a.ordre - b.ordre);
  const groupes: number[][] = [];

  for (let index = 0; index < ordonne.length; index += 1) {
    const courante = ordonne[index]!;
    const suivante = ordonne[index + 1];
    if (courante.apparieSuivante && suivante) {
      groupes.push([courante.ordre, suivante.ordre]);
      index += 1; // La suivante est consommée : son propre drapeau ne s'applique pas.
    } else {
      groupes.push([courante.ordre]);
    }
  }

  return groupes;
}
