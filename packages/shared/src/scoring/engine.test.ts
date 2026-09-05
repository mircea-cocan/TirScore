import { describe, expect, it } from 'vitest';
import {
  comptageTouche,
  hitFactorZones,
  precisionAnneaux,
  precisionDecimale,
} from '../catalogue/types-serie-standards.js';
import type { DisciplineComplete, Phase, SerieSaisie, TypeSerie } from '../domain/types.js';
import {
  anomaliesEngagement,
  calculerEngagement,
  calculerSerie,
  comparerEngagements,
  genererStructure,
  validerSaisieSerie,
} from './engine.js';

/** Fabrique de type de série pour les tests. */
function typeSerie(partiel: Partial<TypeSerie> & Pick<TypeSerie, 'scoringConfig'>): TypeSerie {
  return {
    id: 1,
    nom: 'Série de test',
    familleScore: 'precision',
    cible: null,
    nbCoups: 10,
    nbCoupsRetenus: null,
    ...partiel,
  };
}

/**
 * Fabrique de série saisie : les valeurs sont données dans l'ordre de tir.
 * `mouches` porte les rangs (1-based) des coups marqués — la façon dont on les lit sur une feuille.
 */
function serie(
  ts: TypeSerie,
  valeurs: readonly (number | null)[],
  options?: {
    ordre?: number;
    temps?: number | null;
    phase?: Phase | null;
    mouches?: readonly number[];
  },
): SerieSaisie {
  const marques = new Set(options?.mouches ?? []);
  return {
    ordre: options?.ordre ?? 1,
    typeSerie: ts,
    temps: options?.temps ?? null,
    phase: options?.phase ?? null,
    coups: valeurs.map((valeur, i) => ({ ordre: i + 1, valeur, mouche: marques.has(i + 1) })),
  };
}

/** Dix anneaux dont la somme fait `total` : évite d'écrire les coups à la main. */
function coupsPour(total: number): number[] {
  const base = Math.floor(total / 10);
  const reste = total - base * 10;
  return Array.from({ length: 10 }, (_, i) => Math.min(10, base + (i < reste ? 1 : 0)));
}

describe('génération de la structure (§5.1)', () => {
  it('crée les séries et les emplacements de coups vides depuis la discipline', () => {
    const precision = typeSerie({ id: 10, nom: 'Précision', scoringConfig: precisionAnneaux() });
    const vitesse = typeSerie({
      id: 11,
      nom: 'Vitesse',
      nbCoups: 5,
      scoringConfig: precisionAnneaux(),
    });
    const discipline: DisciplineComplete = {
      id: 1,
      nom: 'ISSF 25 m',
      // Volontairement dans le désordre : le moteur remet dans l'ordre de l'enchaînement.
      typesSerie: [
        { ordre: 2, typeSerie: vitesse, phase: null },
        { ordre: 1, typeSerie: precision, phase: null },
      ],
    };

    const series = genererStructure(discipline);

    expect(series.map((s) => [s.ordre, s.typeSerie.nom])).toEqual([
      [1, 'Précision'],
      [2, 'Vitesse'],
    ]);
    expect(series[0]!.coups).toHaveLength(10);
    expect(series[1]!.coups).toHaveLength(5);
    expect(series.flatMap((s) => s.coups).every((c) => c.valeur === null)).toBe(true);
  });
});

describe('famille precision — anneaux entiers', () => {
  const ts = typeSerie({ scoringConfig: precisionAnneaux({ seuilDix: 10 }) });

  it('somme les points et compte les 10 ; les mouches sont celles qui ont été saisies', () => {
    // Quatre 10 (rangs 1, 2, 6, 9) mais deux mouches seulement : sur une cible entière, la valeur
    // ne dit pas si l'impact est dans l'anneau intérieur.
    const resultat = calculerSerie(
      serie(ts, [10, 10, 9, 9, 8, 10, 7, 9, 10, 6], { mouches: [2, 6] }),
    );

    expect(resultat.total).toBe(88);
    expect(resultat.nbDix).toBe(4);
    expect(resultat.nbMouches).toBe(2);
    expect(resultat.complete).toBe(true);
  });

  it('ignore une mouche posée sur un coup qui ne peut pas la porter', () => {
    // Rang 3 : un 9 marqué mouche. Le serveur refuse une telle saisie ; le moteur, lui, ne la
    // compte pas — les deux disent la même règle, `moucheAutorisee`.
    const resultat = calculerSerie(
      serie(ts, [10, 10, 9, 9, 9, 9, 9, 9, 9, 9], { mouches: [1, 3] }),
    );

    expect(resultat.nbMouches).toBe(1);
  });

  it('ne compte aucune mouche quand le type de série n’en a pas', () => {
    const sansMouche = typeSerie({
      scoringConfig: precisionAnneaux({ mouche: { type: 'aucune' }, seuilDix: 10 }),
    });

    const resultat = calculerSerie(serie(sansMouche, coupsPour(100), { mouches: [1, 2, 3] }));

    expect(resultat.nbDix).toBe(10);
    expect(resultat.nbMouches).toBe(0);
  });

  it('reste calculable sur une série partielle', () => {
    const resultat = calculerSerie(
      serie(ts, [10, 9, null, null, null, null, null, null, null, null]),
    );

    expect(resultat.total).toBe(19);
    expect(resultat.complete).toBe(false);
  });

  it('additionne les séries pour le total du match — feuille ISSF 60 coups', () => {
    // Six séries de 10 : 95, 96, 94, 97, 93, 98 → 573.
    const series: number[][] = [
      [10, 10, 10, 10, 9, 9, 9, 10, 9, 9],
      [10, 10, 10, 10, 10, 9, 9, 9, 9, 10],
      [9, 10, 10, 9, 9, 10, 9, 9, 10, 9],
      [10, 10, 10, 10, 10, 10, 9, 9, 9, 10],
      [9, 9, 10, 9, 9, 9, 10, 10, 9, 9],
      [10, 10, 10, 10, 10, 10, 10, 9, 9, 10],
    ];

    const resultat = calculerEngagement(
      series.map((valeurs, i) => serie(ts, valeurs, { ordre: i + 1 })),
    );

    expect(resultat.series.map((s) => s.total)).toEqual([95, 96, 94, 97, 93, 98]);
    expect(resultat.total).toBe(573);
    expect(resultat.complete).toBe(true);
    expect(resultat.departConfig.derniereSerie).toBe(98);
  });
});

describe('famille precision — décimales (finale ISSF)', () => {
  const ts = typeSerie({ nbCoups: 5, scoringConfig: precisionDecimale() });

  it('somme les décimales sans dérive de flottant', () => {
    const resultat = calculerSerie(serie(ts, [10.9, 10.4, 9.7, 10.2, 8.8]));

    expect(resultat.total).toBe(50);
  });

  it("compte la mouche au 10.9 et le « 10 » dès l'anneau", () => {
    const resultat = calculerSerie(serie(ts, [10.9, 10.9, 10, 9.9, 10.1]));

    expect(resultat.nbMouches).toBe(2);
    expect(resultat.nbDix).toBe(4);
  });
});

describe('nbCoupsRetenus — cas TAR (13 coups, 10 retenus)', () => {
  const ts = typeSerie({
    nom: 'TAR 13/10',
    nbCoups: 13,
    nbCoupsRetenus: 10,
    scoringConfig: precisionAnneaux({ seuilDix: 10 }),
  });

  it('ne somme que les dix meilleurs coups', () => {
    const resultat = calculerSerie(serie(ts, [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 10, 10, 0]));

    // Dix meilleurs : 10, 10, 10, 9, 8, 7, 6, 5, 4, 3 = 72
    expect(resultat.total).toBe(72);
    expect(resultat.coups.filter((c) => c.retenu)).toHaveLength(10);
    expect(resultat.coups.filter((c) => !c.retenu).map((c) => c.valeur)).toEqual([2, 1, 0]);
  });

  it('ne compte les 10 et les mouches que sur les coups retenus', () => {
    // Treize 10 tous marqués mouche : seuls les dix retenus comptent, des deux côtés. Le tireur ne
    // gagnerait pas un départage avec des mouches tirées sur des coups que le total écarte.
    const resultat = calculerSerie(
      serie(ts, [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10], {
        mouches: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
      }),
    );

    expect(resultat.nbDix).toBe(10);
    expect(resultat.nbMouches).toBe(10);
    expect(resultat.total).toBe(100);
  });

  it('retient tous les coups renseignés quand la série est incomplète', () => {
    const resultat = calculerSerie(
      serie(ts, [9, 8, 7, null, null, null, null, null, null, null, null, null, null]),
    );

    expect(resultat.total).toBe(24);
    expect(resultat.complete).toBe(false);
  });
});

describe('famille comptage', () => {
  it('applique « touché = valeur configurable, sinon 0 »', () => {
    const gongs = typeSerie({
      nom: '5 gongs',
      familleScore: 'comptage',
      nbCoups: 5,
      scoringConfig: comptageTouche(20),
    });

    const resultat = calculerSerie(serie(gongs, [1, 1, 0, 1, 0]));

    expect(resultat.total).toBe(60);
    expect(resultat.nbDix).toBe(0);
    expect(resultat.nbMouches).toBe(0);
  });

  it('somme les séries de plateaux sur le match', () => {
    const plateaux = typeSerie({
      nom: 'Plateaux 25',
      familleScore: 'comptage',
      nbCoups: 25,
      scoringConfig: comptageTouche(1),
    });
    const toucher = (nb: number) =>
      Array.from({ length: 25 }, (_, i) => (i < nb ? 1 : 0)) as number[];

    const resultat = calculerEngagement([
      serie(plateaux, toucher(23), { ordre: 1 }),
      serie(plateaux, toucher(24), { ordre: 2 }),
    ]);

    expect(resultat.total).toBe(47);
  });
});

describe('famille hit_factor', () => {
  const tsv = typeSerie({
    nom: 'TSV 12 coups',
    familleScore: 'hit_factor',
    nbCoups: 12,
    scoringConfig: hitFactorZones(),
  });

  it('divise les points par le temps de la série', () => {
    const valeurs = [5, 5, 5, 5, 5, 5, 3, 3, 2, 2, 0, 0]; // 40 points
    const resultat = calculerSerie(serie(tsv, valeurs, { temps: 12.5 }));

    expect(resultat.points).toBe(40);
    expect(resultat.total).toBe(3.2);
  });

  it('additionne les hit factors des séries du match', () => {
    const dix = [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5]; // 60 points
    const resultat = calculerEngagement([
      serie(tsv, dix, { ordre: 1, temps: 10 }),
      serie(tsv, dix, { ordre: 2, temps: 20 }),
    ]);

    expect(resultat.series.map((s) => s.total)).toEqual([6, 3]);
    expect(resultat.total).toBe(9);
  });

  it('signale un temps manquant sur une série complète', () => {
    const dix = [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5];
    const anomalies = anomaliesEngagement([serie(tsv, dix, { ordre: 1, temps: null })]);

    expect(anomalies).toHaveLength(1);
    expect(anomalies[0]).toMatch(/temps manquant/);
  });
});

describe('départage (§5.2)', () => {
  const ts = typeSerie({ scoringConfig: precisionAnneaux({ seuilDix: 10 }) });

  it('classe le total décroissant en premier', () => {
    const a = { total: 560, departConfig: null };
    const b = { total: 570, departConfig: null };

    expect([a, b].sort((x, y) => comparerEngagements(x, y))).toEqual([b, a]);
  });

  it('sépare les ex æquo par le nombre de mouches puis de 10', () => {
    const base = { totauxSeries: [95, 95], derniereSerie: 95 };
    const beaucoupDeMouches = { total: 190, departConfig: { ...base, nbMouches: 8, nbDix: 12 } };
    const peuDeMouches = { total: 190, departConfig: { ...base, nbMouches: 5, nbDix: 20 } };

    expect(comparerEngagements(beaucoupDeMouches, peuDeMouches)).toBeLessThan(0);
    expect(
      comparerEngagements(
        { total: 190, departConfig: { ...base, nbMouches: 5, nbDix: 20 } },
        { total: 190, departConfig: { ...base, nbMouches: 5, nbDix: 12 } },
      ),
    ).toBeLessThan(0);
  });

  it('recalcule les valeurs de départage depuis les coups', () => {
    const resultat = calculerEngagement([
      serie(ts, [10, 10, 9, 9, 9, 9, 9, 9, 9, 9], { ordre: 1, mouches: [1] }),
      serie(ts, [10, 9, 9, 9, 9, 9, 9, 9, 9, 9], { ordre: 2, mouches: [1] }),
    ]);

    // Trois 10 mais deux mouches : sur cible entière les deux comptages sont bien distincts, ce qui
    // rend `nb_mouches` utile comme premier critère de départage.
    expect(resultat.departConfig).toEqual({
      nbDix: 3,
      nbMouches: 2,
      totauxSeries: [92, 91],
      derniereSerie: 91,
    });
  });
});

describe('phases — sous-totaux par groupe de séries (§9)', () => {
  const ts = typeSerie({ scoringConfig: precisionAnneaux({ seuilDix: 10 }) });
  const precision: Phase = { nom: 'Précision', ordre: 1 };
  const vitesse: Phase = { nom: 'Vitesse', ordre: 2 };

  /** Feuille ISSF 25 m : trois séries de précision, puis trois de vitesse. */
  function feuille25m(totaux: readonly number[]) {
    return totaux.map((total, i) =>
      serie(ts, coupsPour(total), {
        ordre: i + 1,
        phase: i < 3 ? precision : vitesse,
      }),
    );
  }

  it('regroupe les séries consécutives et somme chaque phase', () => {
    const resultat = calculerEngagement(feuille25m([96, 94, 95, 92, 97, 93]));

    expect(resultat.phases.map((p) => [p.nom, p.total])).toEqual([
      ['Précision', 285],
      ['Vitesse', 282],
    ]);
    // Le total du match reste la somme de toutes les séries.
    expect(resultat.total).toBe(567);
  });

  it('expose les séries de chaque phase et leur avancement', () => {
    const resultat = calculerEngagement([
      serie(ts, coupsPour(96), { ordre: 1, phase: precision }),
      serie(ts, coupsPour(94), { ordre: 2, phase: precision }),
      serie(
        ts,
        Array.from({ length: 10 }, () => null),
        { ordre: 3, phase: precision },
      ),
      serie(ts, coupsPour(92), { ordre: 4, phase: vitesse }),
    ]);

    const [premiere, seconde] = resultat.phases;
    expect(premiere!.ordresSeries).toEqual([1, 2, 3]);
    expect(premiere!.nbSeriesCompletes).toBe(2);
    expect(premiere!.complete).toBe(false);
    expect(premiere!.total).toBe(190);
    expect(seconde!.complete).toBe(true);
  });

  it('compte les 10 par phase, pas seulement sur le match', () => {
    const resultat = calculerEngagement([
      serie(ts, [10, 10, 10, 9, 9, 9, 9, 9, 9, 9], { ordre: 1, phase: precision }),
      serie(ts, [10, 9, 9, 9, 9, 9, 9, 9, 9, 9], { ordre: 2, phase: vitesse }),
    ]);

    expect(resultat.phases.map((p) => p.nbDix)).toEqual([3, 1]);
    expect(resultat.departConfig.nbDix).toBe(4);
  });

  it('agrège selon la famille : les hit factors ne se somment pas comme des anneaux', () => {
    const tsv = typeSerie({
      familleScore: 'hit_factor',
      nbCoups: 12,
      scoringConfig: hitFactorZones(),
    });
    const douzeA = [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5]; // 60 points

    const resultat = calculerEngagement([
      serie(tsv, douzeA, { ordre: 1, temps: 10, phase: precision }),
      serie(tsv, douzeA, { ordre: 2, temps: 20, phase: vitesse }),
    ]);

    expect(resultat.phases.map((p) => p.total)).toEqual([6, 3]);
  });

  it('ne rend aucune phase quand la discipline n’en découpe pas', () => {
    const resultat = calculerEngagement([serie(ts, coupsPour(95), { ordre: 1 })]);

    expect(resultat.phases).toEqual([]);
  });

  it('génère la structure en portant la phase de chaque série', () => {
    const discipline: DisciplineComplete = {
      id: 1,
      nom: 'ISSF 25 m',
      typesSerie: [
        { ordre: 1, typeSerie: ts, phase: precision },
        { ordre: 2, typeSerie: ts, phase: precision },
        { ordre: 3, typeSerie: ts, phase: vitesse },
      ],
    };

    const series = genererStructure(discipline);

    expect(series.map((s) => s.phase?.nom)).toEqual(['Précision', 'Précision', 'Vitesse']);
  });
});

describe('validation de la saisie', () => {
  const ts = typeSerie({ nbCoups: 5, scoringConfig: precisionAnneaux() });

  it('accepte une série conforme, y compris partielle', () => {
    expect(validerSaisieSerie(ts, [10, 9, null, null, null])).toEqual([]);
  });

  it('refuse un nombre de coups incohérent', () => {
    const erreurs = validerSaisieSerie(ts, [10, 9]);

    expect(erreurs).toHaveLength(1);
    expect(erreurs[0]!.message).toMatch(/attend 5/);
  });

  it('refuse une valeur hors du domaine autorisé', () => {
    const erreurs = validerSaisieSerie(ts, [11, 9, 9, 9, 9]);

    expect(erreurs.map((e) => e.ordre)).toEqual([1]);
  });

  it('refuse un demi-anneau quand le pas est de 1', () => {
    expect(validerSaisieSerie(ts, [9.5, 9, 9, 9, 9])).toHaveLength(1);
  });

  it('accepte le dixième d’anneau en finale décimale', () => {
    const finale = typeSerie({ nbCoups: 5, scoringConfig: precisionDecimale() });

    expect(validerSaisieSerie(finale, [10.9, 9.5, 0.1, 10, 8.3])).toEqual([]);
    expect(validerSaisieSerie(finale, [10.95, 9, 9, 9, 9])).toHaveLength(1);
  });

  it('exige un temps positif pour le hit factor et le refuse ailleurs', () => {
    const tsv = typeSerie({
      familleScore: 'hit_factor',
      nbCoups: 2,
      scoringConfig: hitFactorZones(),
    });

    expect(validerSaisieSerie(tsv, [5, 5], 12.5)).toEqual([]);
    expect(validerSaisieSerie(tsv, [5, 5], -1)).toHaveLength(1);
    expect(validerSaisieSerie(ts, [9, 9, 9, 9, 9], 10)).toHaveLength(1);
  });
});

describe('validation des mouches (§5.2)', () => {
  const ts = typeSerie({ nbCoups: 5, scoringConfig: precisionAnneaux() });

  it('accepte les mouches posées sur des coups qui peuvent les porter', () => {
    expect(
      validerSaisieSerie(ts, [10, 9, 10, 9, 9], null, [true, false, true, false, false]),
    ).toEqual([]);
  });

  it('accepte une soumission sans mouches — les envois d’avant la mouche restent valides', () => {
    expect(validerSaisieSerie(ts, [10, 9, 10, 9, 9])).toEqual([]);
  });

  it('refuse une mouche sous la valeur minimale, en disant à partir de quand', () => {
    const erreurs = validerSaisieSerie(ts, [10, 9, 9, 9, 9], null, [
      false,
      true,
      false,
      false,
      false,
    ]);

    expect(erreurs.map((e) => e.ordre)).toEqual([2]);
    expect(erreurs[0]!.message).toMatch(/à partir de 10/);
  });

  it('refuse une mouche sur un emplacement resté vide', () => {
    const erreurs = validerSaisieSerie(ts, [10, null, null, null, null], null, [
      false,
      true,
      false,
      false,
      false,
    ]);

    expect(erreurs.map((e) => e.ordre)).toEqual([2]);
    expect(erreurs[0]!.message).toMatch(/vide/);
  });

  it('refuse une mouche sur un type de série qui ne la saisit pas', () => {
    const finale = typeSerie({ nbCoups: 5, scoringConfig: precisionDecimale() });

    const erreurs = validerSaisieSerie(finale, [10.9, 9, 9, 9, 9], null, [
      true,
      false,
      false,
      false,
      false,
    ]);

    expect(erreurs).toHaveLength(1);
    expect(erreurs[0]!.message).toMatch(/ne saisit pas la mouche/);
  });

  it('refuse des mouches désalignées des valeurs', () => {
    const erreurs = validerSaisieSerie(ts, [10, 9, 9, 9, 9], null, [true, false]);

    expect(erreurs).toHaveLength(1);
    expect(erreurs[0]!.ordre).toBeNull();
  });
});
