import { describe, expect, it } from 'vitest';
import { classementConfigSchema, type ClassementConfig } from '../domain/config.js';
import { calculerClassement, type TireurClassable } from './classement.js';

const ANNEE = 2026;

function config(partiel: unknown): ClassementConfig {
  return classementConfigSchema.parse(partiel);
}

function tireur(
  id: number,
  nom: string,
  totaux: number[],
  options?: { sexe?: 'H' | 'F'; naissance?: string },
): TireurClassable {
  return {
    tireurId: id,
    licence: `LIC${id}`,
    nom,
    prenom: 'Test',
    sexe: options?.sexe ?? 'H',
    dateNaissance: options?.naissance ?? '1990-05-12',
    clubId: 1,
    clubNom: 'Club du test',
    resultats: totaux.map((total, i) => ({
      matchId: i + 1,
      engagementId: id * 100 + i,
      total,
      departConfig: { nbDix: 0, nbMouches: 0, totauxSeries: [total], derniereSerie: total },
    })),
  };
}

describe('classement interne — moyenne des 3 meilleurs (§5.5)', () => {
  const options = {
    config: config({ axes: [], agregation: { n: 3, operation: 'moyenne' } }),
    anneeReference: ANNEE,
  };

  it('agrège les 3 meilleurs matchs et classe par score décroissant', () => {
    const classements = calculerClassement(
      [
        tireur(1, 'Ardent', [560, 570, 550, 500]), // 3 meilleurs : 570, 560, 550 → 560
        tireur(2, 'Berger', [565, 566, 567]), // → 566
        tireur(3, 'Cordier', [540, 545, 549, 552]), // 552, 549, 545 → 548.667
      ],
      options,
    );

    expect(classements).toHaveLength(1);
    const lignes = classements[0]!.lignes;
    expect(lignes.map((l) => [l.rang, l.nom, l.score])).toEqual([
      [1, 'Berger', 566],
      [2, 'Ardent', 560],
      [3, 'Cordier', 548.667],
    ]);
  });

  it('écarte en NC les tireurs sous le seuil de participations, sans perdre leurs scores', () => {
    const classements = calculerClassement(
      [tireur(1, 'Ardent', [560, 570, 550]), tireur(2, 'Berger', [590, 595])],
      options,
    );

    const lignes = classements[0]!.lignes;
    expect(lignes.map((l) => [l.nom, l.rang, l.nonClasse])).toEqual([
      ['Ardent', 1, false],
      ['Berger', null, true],
    ]);
    // Le NC garde un score consultable et ses participations.
    expect(lignes[1]!.score).toBe(592.5);
    expect(lignes[1]!.nbParticipations).toBe(2);
  });
});

describe('classement interclub — meilleur match', () => {
  it('retient le meilleur match et n’exige qu’une participation', () => {
    const classements = calculerClassement(
      [tireur(1, 'Ardent', [560, 588]), tireur(2, 'Berger', [575])],
      {
        config: config({ axes: [], agregation: { n: 1, operation: 'meilleur' } }),
        anneeReference: ANNEE,
      },
    );

    expect(classements[0]!.lignes.map((l) => [l.rang, l.nom, l.score])).toEqual([
      [1, 'Ardent', 588],
      [2, 'Berger', 575],
    ]);
  });
});

describe('catégories', () => {
  it('découpe par sexe × âge quand les deux axes sont actifs', () => {
    const classements = calculerClassement(
      [
        tireur(1, 'Ardent', [560], { sexe: 'H', naissance: '1990-01-01' }), // Senior 1
        tireur(2, 'Berger', [555], { sexe: 'F', naissance: '1990-01-01' }), // Senior 1
        tireur(3, 'Cordier', [540], { sexe: 'H', naissance: '1960-01-01' }), // Senior 3
      ],
      {
        config: config({ axes: ['sexe', 'age'], agregation: { n: 1, operation: 'meilleur' } }),
        anneeReference: ANNEE,
      },
    );

    expect(classements.map((c) => c.categorie)).toEqual([
      'Dame Senior 1',
      'Homme Senior 1',
      'Homme Senior 3',
    ]);
    expect(classements.every((c) => c.lignes.length === 1)).toBe(true);
  });

  it('regroupe tout le monde quand aucun axe n’est actif', () => {
    const classements = calculerClassement(
      [tireur(1, 'Ardent', [560], { sexe: 'H' }), tireur(2, 'Berger', [555], { sexe: 'F' })],
      {
        config: config({ axes: [], agregation: { n: 1, operation: 'meilleur' } }),
        anneeReference: ANNEE,
      },
    );

    expect(classements).toHaveLength(1);
    expect(classements[0]!.categorie).toBe('Toutes catégories');
  });
});

describe('départage du classement', () => {
  it('sépare deux scores égaux par le nombre de mouches cumulé', () => {
    const avecMouches: TireurClassable = {
      ...tireur(1, 'Ardent', [560]),
      resultats: [
        {
          matchId: 1,
          engagementId: 1,
          total: 560,
          departConfig: { nbDix: 20, nbMouches: 9, totauxSeries: [560], derniereSerie: 95 },
        },
      ],
    };
    const sansMouches: TireurClassable = {
      ...tireur(2, 'Berger', [560]),
      resultats: [
        {
          matchId: 1,
          engagementId: 2,
          total: 560,
          departConfig: { nbDix: 22, nbMouches: 4, totauxSeries: [560], derniereSerie: 96 },
        },
      ],
    };

    const classements = calculerClassement([sansMouches, avecMouches], {
      config: config({ axes: [], agregation: { n: 1, operation: 'meilleur' } }),
      anneeReference: ANNEE,
    });

    expect(classements[0]!.lignes.map((l) => [l.rang, l.nom])).toEqual([
      [1, 'Ardent'],
      [2, 'Berger'],
    ]);
  });

  it('attribue le même rang à des ex æquo que le départage ne sépare pas', () => {
    const jumeau = (id: number, nom: string): TireurClassable => ({
      ...tireur(id, nom, [560]),
      resultats: [
        {
          matchId: 1,
          engagementId: id,
          total: 560,
          departConfig: { nbDix: 20, nbMouches: 5, totauxSeries: [560], derniereSerie: 95 },
        },
      ],
    });

    const classements = calculerClassement(
      [jumeau(1, 'Ardent'), jumeau(2, 'Berger'), tireur(3, 'Cordier', [550])],
      {
        config: config({ axes: [], agregation: { n: 1, operation: 'meilleur' } }),
        anneeReference: ANNEE,
      },
    );

    expect(classements[0]!.lignes.map((l) => [l.rang, l.nom])).toEqual([
      [1, 'Ardent'],
      [1, 'Berger'],
      [3, 'Cordier'],
    ]);
  });
});
