import { describe, expect, it } from 'vitest';
import { analyserMomentLocal, genererCalendrier } from './calendrier.js';

describe('génération du calendrier', () => {
  it('conserve l’heure du premier match sur toute la suite', () => {
    const moments = genererCalendrier('2026-01-18T09:30', 3, 'mensuelle');

    expect(moments).toEqual(['2026-01-18T09:30', '2026-02-18T09:30', '2026-03-18T09:30']);
  });

  it('espace de sept jours en hebdomadaire', () => {
    expect(genererCalendrier('2026-01-04T09:00', 3, 'hebdomadaire')).toEqual([
      '2026-01-04T09:00',
      '2026-01-11T09:00',
      '2026-01-18T09:00',
    ]);
  });

  it('espace de quatorze jours en bimensuelle', () => {
    expect(genererCalendrier('2026-01-04T09:00', 3, 'bimensuelle')).toEqual([
      '2026-01-04T09:00',
      '2026-01-18T09:00',
      '2026-02-01T09:00',
    ]);
  });

  it('avance de deux mois en bimestrielle', () => {
    expect(genererCalendrier('2026-01-11T09:00', 3, 'bimestrielle')).toEqual([
      '2026-01-11T09:00',
      '2026-03-11T09:00',
      '2026-05-11T09:00',
    ]);
  });

  it('ramène le quantième au dernier jour du mois quand il n’existe pas', () => {
    // Un 31 janvier naïvement décalé d'un mois déborderait sur le 3 mars.
    expect(genererCalendrier('2026-01-31T09:00', 4, 'mensuelle')).toEqual([
      '2026-01-31T09:00',
      '2026-02-28T09:00',
      '2026-03-31T09:00',
      '2026-04-30T09:00',
    ]);
  });

  it('retrouve le 29 février d’une année bissextile', () => {
    expect(genererCalendrier('2028-01-29T09:00', 3, 'mensuelle')).toEqual([
      '2028-01-29T09:00',
      '2028-02-29T09:00',
      '2028-03-29T09:00',
    ]);
  });

  it('traverse le changement d’année', () => {
    expect(genererCalendrier('2026-11-15T09:00', 3, 'mensuelle')).toEqual([
      '2026-11-15T09:00',
      '2026-12-15T09:00',
      '2027-01-15T09:00',
    ]);
  });

  it('rend une liste vide quand aucun match n’est demandé', () => {
    expect(genererCalendrier('2026-01-18T09:00', 0, 'mensuelle')).toEqual([]);
  });

  it('rejette un moment illisible', () => {
    expect(() => genererCalendrier('18/01/2026', 2, 'mensuelle')).toThrow(/Moment invalide/);
  });

  it('lit un moment local sans passer par le fuseau UTC', () => {
    const date = analyserMomentLocal('2026-01-18T09:30');

    expect([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()]).toEqual([
      2026, 0, 18, 9,
    ]);
  });
});
