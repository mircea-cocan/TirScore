import { describe, expect, it } from 'vitest';
import {
  choisirMatchActif,
  horodatageLocal,
  matchsActifsParStand,
  type MatchCandidat,
} from './match-actif.js';

const MAINTENANT = new Date(2026, 2, 15, 10, 30); // dim. 15 mars 2026, 10:30

function match(id: number, moment: string, options?: { standId?: number; epingle?: boolean }) {
  return {
    id,
    standId: options?.standId ?? 1,
    moment,
    epingle: options?.epingle ?? false,
  } satisfies MatchCandidat;
}

describe('horodatage local', () => {
  it('formate au même gabarit que les moments stockés', () => {
    expect(horodatageLocal(new Date(2026, 0, 5, 9, 4))).toBe('2026-01-05T09:04');
  });
});

describe('match actif déduit', () => {
  it('retient le plus récent match commencé dans la journée', () => {
    const actif = choisirMatchActif(
      [match(1, '2026-03-15T09:00'), match(2, '2026-03-15T10:00'), match(3, '2026-03-15T14:00')],
      MAINTENANT,
    );

    expect(actif.match?.id).toBe(2);
    expect(actif.source).toBe('deduit');
    expect(actif.prochain?.id).toBe(3);
  });

  it('ignore les matchs des jours précédents', () => {
    // Sans cette borne, un stand inoccupé afficherait le match du mois dernier.
    const actif = choisirMatchActif([match(1, '2026-02-15T09:00')], MAINTENANT);

    expect(actif.match).toBeNull();
    expect(actif.source).toBeNull();
  });

  it('n’active rien avant l’heure du premier match', () => {
    const actif = choisirMatchActif([match(1, '2026-03-15T14:00')], MAINTENANT);

    expect(actif.match).toBeNull();
    expect(actif.prochain?.id).toBe(1);
  });

  it('n’a ni match ni prochain quand le stand ne tire pas', () => {
    expect(choisirMatchActif([], MAINTENANT)).toEqual({
      match: null,
      source: null,
      prochain: null,
    });
  });
});

describe('épingle', () => {
  it('l’emporte sur la déduction, même pour un match à venir', () => {
    const actif = choisirMatchActif(
      [match(1, '2026-03-15T09:00'), match(2, '2026-03-15T14:00', { epingle: true })],
      MAINTENANT,
    );

    expect(actif.match?.id).toBe(2);
    expect(actif.source).toBe('epingle');
  });

  it('l’emporte aussi sur un match d’un autre jour', () => {
    const actif = choisirMatchActif([match(1, '2026-02-01T09:00', { epingle: true })], MAINTENANT);

    expect(actif.match?.id).toBe(1);
    expect(actif.source).toBe('epingle');
  });
});

describe('répartition par stand', () => {
  it('applique la règle stand par stand', () => {
    const actifs = matchsActifsParStand(
      [
        match(1, '2026-03-15T09:00', { standId: 1 }),
        match(2, '2026-03-15T14:00', { standId: 2, epingle: true }),
        match(3, '2026-03-22T09:00', { standId: 3 }),
      ],
      [1, 2, 3],
      MAINTENANT,
    );

    expect(actifs.get(1)?.match?.id).toBe(1);
    expect(actifs.get(1)?.source).toBe('deduit');
    expect(actifs.get(2)?.match?.id).toBe(2);
    expect(actifs.get(2)?.source).toBe('epingle');
    expect(actifs.get(3)?.match).toBeNull();
    expect(actifs.get(3)?.prochain?.id).toBe(3);
  });

  it('renvoie une entrée par stand, même sans match', () => {
    const actifs = matchsActifsParStand([], [7, 8], MAINTENANT);

    expect([...actifs.keys()]).toEqual([7, 8]);
    expect(actifs.get(7)?.match).toBeNull();
  });
});
