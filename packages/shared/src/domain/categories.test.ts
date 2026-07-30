import { describe, expect, it } from 'vitest';
import { ageSportif, trancheAge } from './categories.js';

describe("catégorie d'âge dérivée (§4.2)", () => {
  it("calcule l'âge sportif par différence des millésimes", () => {
    // La catégorie vaut pour toute la saison : la date anniversaire n'intervient pas.
    expect(ageSportif('1990-12-31', 2026)).toBe(36);
    expect(ageSportif('1990-01-01', 2026)).toBe(36);
  });

  it('place le tireur dans la bonne tranche', () => {
    expect(trancheAge('2014-03-02', 2026).code).toBe('MINIME');
    expect(trancheAge('2007-06-30', 2026).code).toBe('JUNIOR');
    expect(trancheAge('1990-05-12', 2026).code).toBe('SENIOR_1');
    expect(trancheAge('1966-05-12', 2026).code).toBe('SENIOR_3');
  });

  it('change de catégorie avec l’année de référence, sans rien stocker', () => {
    expect(trancheAge('2005-01-01', 2026).code).toBe('SENIOR_1');
    expect(trancheAge('2005-01-01', 2025).code).toBe('JUNIOR');
  });

  it('rejette une date de naissance illisible', () => {
    expect(() => trancheAge('inconnue', 2026)).toThrow(/Date de naissance invalide/);
  });
});
