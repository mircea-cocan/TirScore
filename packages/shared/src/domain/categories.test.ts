import { describe, expect, it } from 'vitest';
import { ageSportif, trancheAge } from './categories.js';

describe("catégorie d'âge dérivée (§4.2)", () => {
  it("calcule l'âge sportif par différence des millésimes", () => {
    // La catégorie vaut pour toute la saison : la date anniversaire n'intervient pas — c'est
    // précisément pourquoi seule l'année de naissance est stockée.
    expect(ageSportif(1990, 2026)).toBe(36);
  });

  it('place le tireur dans la bonne tranche', () => {
    expect(trancheAge(2014, 2026).code).toBe('MINIME');
    expect(trancheAge(2007, 2026).code).toBe('JUNIOR');
    expect(trancheAge(1990, 2026).code).toBe('SENIOR_1');
    expect(trancheAge(1966, 2026).code).toBe('SENIOR_3');
  });

  it('change de catégorie avec l’année de référence, sans rien stocker', () => {
    expect(trancheAge(2005, 2026).code).toBe('SENIOR_1');
    expect(trancheAge(2005, 2025).code).toBe('JUNIOR');
  });

  it('rejette un millésime qu’aucune tranche ne couvre', () => {
    // Année postérieure à la référence : l'âge est négatif, aucune tranche ne s'applique.
    expect(() => trancheAge(2030, 2026)).toThrow(/Aucune tranche d'âge/);
  });
});
