import { describe, expect, it } from 'vitest';
import { arrondir, moyenneExacte, nbDecimales, sommeExacte } from './nombres.js';

describe('arithmétique décimale', () => {
  it('compte les décimales', () => {
    expect(nbDecimales(10)).toBe(0);
    expect(nbDecimales(10.9)).toBe(1);
    expect(nbDecimales(0.05)).toBe(2);
  });

  it('somme les décimaux sans dérive', () => {
    // 10.9 + 10.4 vaut 21.299999999999997 en flottant natif.
    expect(sommeExacte([10.9, 10.4])).toBe(21.3);
    expect(sommeExacte([0.1, 0.2])).toBe(0.3);
    expect(sommeExacte([])).toBe(0);
  });

  it('arrondit à la précision demandée', () => {
    expect(arrondir(3.14159, 2)).toBe(3.14);
    expect(arrondir(2.5)).toBe(3);
  });

  it('moyenne au millième', () => {
    expect(moyenneExacte([552, 549, 545])).toBe(548.667);
  });
});
