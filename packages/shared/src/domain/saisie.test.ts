import { describe, expect, it } from 'vitest';
import { groupesDeSaisie, type SerieAppariable } from './saisie.js';

/** Enchaînement de `nb` séries ; `appariees` liste les ordres cochés « paire avec la suivante ». */
function enchainement(nb: number, appariees: number[] = []): SerieAppariable[] {
  return Array.from({ length: nb }, (_, index) => ({
    ordre: index + 1,
    apparieSuivante: appariees.includes(index + 1),
  }));
}

describe('groupes de saisie', () => {
  it('laisse chaque série seule quand rien n’est apparié', () => {
    expect(groupesDeSaisie(enchainement(4))).toEqual([[1], [2], [3], [4]]);
  });

  it('apparie une série avec la suivante', () => {
    expect(groupesDeSaisie(enchainement(4, [1, 3]))).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it('laisse seule la dernière série d’un enchaînement impair', () => {
    // Cas du 60 coups découpé en paires : la série orpheline se saisit comme avant.
    expect(groupesDeSaisie(enchainement(5, [1, 3]))).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('laisse seule une série cochée qui n’a pas de suivante', () => {
    expect(groupesDeSaisie(enchainement(3, [3]))).toEqual([[1], [2], [3]]);
  });

  it('n’enchaîne pas les paires quand toutes les séries sont cochées', () => {
    // Une paire n'est pas une chaîne : sans cette borne, tout l'enchaînement ne ferait qu'un groupe.
    expect(groupesDeSaisie(enchainement(6, [1, 2, 3, 4, 5, 6]))).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
    ]);
  });

  it('respecte l’ordre de tir même si l’enchaînement arrive désordonné', () => {
    const desordonne: SerieAppariable[] = [
      { ordre: 3, apparieSuivante: false },
      { ordre: 1, apparieSuivante: true },
      { ordre: 2, apparieSuivante: false },
    ];
    expect(groupesDeSaisie(desordonne)).toEqual([[1, 2], [3]]);
  });

  it('rend une liste vide pour une discipline sans série', () => {
    expect(groupesDeSaisie([])).toEqual([]);
  });
});
