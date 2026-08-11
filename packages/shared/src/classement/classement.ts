import { trancheAge, type TrancheAge, TRANCHES_AGE_FFTIR } from '../domain/categories.js';
import type { ClassementConfig, DepartConfig, Sexe } from '../domain/config.js';
import { comparerEngagements } from '../scoring/engine.js';
import { arrondir, moyenneExacte, sommeExacte } from '../scoring/nombres.js';

/**
 * Classement d'un couple (compétition, discipline) — §5.5.
 *
 * Pour chaque tireur, on agrège ses engagements sur les matchs de la compétition qui proposent la
 * discipline, selon `competition.classement_config` : N meilleurs matchs + opération, seuil de
 * participations, catégories, départage.
 */

/** Un résultat de match déjà calculé par le moteur, prêt à être agrégé. */
export interface ResultatMatch {
  matchId: number;
  engagementId: number;
  total: number;
  departConfig: DepartConfig | null;
}

export interface TireurClassable {
  tireurId: number;
  licence: string;
  nom: string;
  prenom: string;
  sexe: Sexe;
  anneeNaissance: number;
  clubId: number;
  clubNom: string;
  resultats: ResultatMatch[];
}

export interface LigneClassement {
  rang: number | null;
  /** Non classé : moins de participations que le seuil (§5.5). Affiché en bas. */
  nonClasse: boolean;
  tireurId: number;
  licence: string;
  nom: string;
  prenom: string;
  clubNom: string;
  categorie: string;
  /** Score agrégé selon l'opération ; `null` pour un non classé sans résultat retenu. */
  score: number | null;
  /** Résultats effectivement retenus par l'agrégation, du meilleur au moins bon. */
  resultatsRetenus: ResultatMatch[];
  nbParticipations: number;
  departConfig: DepartConfig | null;
}

export interface Classement {
  categorie: string;
  lignes: LigneClassement[];
}

export interface OptionsClassement {
  config: ClassementConfig;
  /** Année de référence pour dériver la catégorie d'âge (année de la compétition). */
  anneeReference: number;
  tranchesAge?: readonly TrancheAge[];
}

const LIBELLE_SEXE: Record<Sexe, string> = { H: 'Homme', F: 'Dame' };

/** Libellé de la catégorie d'un tireur selon les axes actifs (aucun / sexe / âge / sexe × âge). */
export function categorieDe(
  tireur: Pick<TireurClassable, 'sexe' | 'anneeNaissance'>,
  options: OptionsClassement,
): string {
  const parts: string[] = [];
  if (options.config.axes.includes('sexe')) parts.push(LIBELLE_SEXE[tireur.sexe]);
  if (options.config.axes.includes('age')) {
    parts.push(
      trancheAge(
        tireur.anneeNaissance,
        options.anneeReference,
        options.tranchesAge ?? TRANCHES_AGE_FFTIR,
      ).libelle,
    );
  }
  return parts.length === 0 ? 'Toutes catégories' : parts.join(' ');
}

function agreger(totaux: readonly number[], config: ClassementConfig): number {
  switch (config.agregation.operation) {
    case 'somme':
      return sommeExacte(totaux);
    case 'moyenne':
      return moyenneExacte(totaux, 3);
    case 'meilleur':
      return totaux.length === 0 ? 0 : arrondir(Math.max(...totaux), 4);
  }
}

/** Cumul des valeurs de départage des résultats retenus. */
function departageCumule(resultats: readonly ResultatMatch[]): DepartConfig | null {
  const configs = resultats.map((r) => r.departConfig).filter((d): d is DepartConfig => d !== null);
  if (configs.length === 0) return null;
  const dernier = configs.at(-1)!;
  return {
    nbDix: configs.reduce((n, d) => n + d.nbDix, 0),
    nbMouches: configs.reduce((n, d) => n + d.nbMouches, 0),
    totauxSeries: configs.flatMap((d) => d.totauxSeries),
    derniereSerie: dernier.derniereSerie,
  };
}

/** Une ligne de classement pour un tireur, sans rang (attribué après tri). */
export function ligneDe(tireur: TireurClassable, options: OptionsClassement): LigneClassement {
  const { config } = options;
  const seuil = config.seuilParticipations ?? config.agregation.n;

  const meilleurs = [...tireur.resultats].sort((a, b) => b.total - a.total);
  const retenus = meilleurs.slice(0, config.agregation.n);
  const nonClasse = tireur.resultats.length < seuil;

  return {
    rang: null,
    nonClasse,
    tireurId: tireur.tireurId,
    licence: tireur.licence,
    nom: tireur.nom,
    prenom: tireur.prenom,
    clubNom: tireur.clubNom,
    categorie: categorieDe(tireur, options),
    score:
      retenus.length === 0
        ? null
        : agreger(
            retenus.map((r) => r.total),
            config,
          ),
    resultatsRetenus: retenus,
    nbParticipations: tireur.resultats.length,
    departConfig: departageCumule(retenus),
  };
}

/**
 * Calcule les classements par catégorie.
 *
 * Les non classés ne sont pas supprimés : ils apparaissent en fin de liste, sans rang, avec la
 * mention « NC » côté affichage.
 */
export function calculerClassement(
  tireurs: readonly TireurClassable[],
  options: OptionsClassement,
): Classement[] {
  const parCategorie = new Map<string, LigneClassement[]>();

  for (const tireur of tireurs) {
    const ligne = ligneDe(tireur, options);
    const lignes = parCategorie.get(ligne.categorie);
    if (lignes) lignes.push(ligne);
    else parCategorie.set(ligne.categorie, [ligne]);
  }

  const criteres = options.config.criteresDepartage;

  return [...parCategorie.entries()]
    .map(([categorie, lignes]) => {
      const triees = lignes.sort((a, b) => {
        // Les non classés passent après tous les classés, quel que soit leur score.
        if (a.nonClasse !== b.nonClasse) return a.nonClasse ? 1 : -1;
        const ecart = comparerEngagements(
          { total: a.score ?? Number.NEGATIVE_INFINITY, departConfig: a.departConfig },
          { total: b.score ?? Number.NEGATIVE_INFINITY, departConfig: b.departConfig },
          criteres,
        );
        if (ecart !== 0) return ecart;
        return a.nom.localeCompare(b.nom, 'fr') || a.prenom.localeCompare(b.prenom, 'fr');
      });

      // Rangs : les ex æquo que le départage ne sépare pas partagent le même rang.
      let position = 0;
      let precedente: LigneClassement | null = null;
      for (const ligne of triees) {
        if (ligne.nonClasse) continue;
        position += 1;
        const exAequo =
          precedente !== null &&
          comparerEngagements(
            { total: ligne.score ?? Number.NEGATIVE_INFINITY, departConfig: ligne.departConfig },
            {
              total: precedente.score ?? Number.NEGATIVE_INFINITY,
              departConfig: precedente.departConfig,
            },
            criteres,
          ) === 0;
        ligne.rang = exAequo ? precedente!.rang : position;
        precedente = ligne;
      }
      return { categorie, lignes: triees };
    })
    .sort((a, b) => a.categorie.localeCompare(b.categorie, 'fr'));
}
