import type { Classement, ResultatMatch, TireurClassable } from '@tirscore/shared';
import { calculerClassement } from '@tirscore/shared';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/types.js';
import { club, competition, engagement, match, matchDiscipline, tireur } from '../db/schema.js';
import { introuvable } from './erreurs.js';

/**
 * Classement d'un couple (compétition, discipline) — §5.5.
 *
 * Le serveur ne fait que rassembler les résultats ; toute la règle (N meilleurs, opération, seuil,
 * catégories, départage) est appliquée par le moteur partagé, donc testable sans base.
 */
export function calculerClassementCompetition(
  db: Db,
  competitionId: number,
  disciplineId: number,
): { competition: typeof competition.$inferSelect; classements: Classement[] } {
  const ligneCompetition = db
    .select()
    .from(competition)
    .where(eq(competition.id, competitionId))
    .get();
  if (!ligneCompetition) throw introuvable('Compétition', competitionId);

  const lignes = db
    .select({
      tireur,
      clubNom: club.nom,
      engagementId: engagement.id,
      matchId: engagement.matchId,
      totalCalcule: engagement.totalCalcule,
      departConfig: engagement.departConfig,
    })
    .from(engagement)
    .innerJoin(match, eq(match.id, engagement.matchId))
    // On ne retient que les matchs de la compétition qui proposent bien la discipline.
    .innerJoin(
      matchDiscipline,
      and(eq(matchDiscipline.matchId, match.id), eq(matchDiscipline.disciplineId, disciplineId)),
    )
    .innerJoin(tireur, eq(tireur.id, engagement.tireurId))
    .innerJoin(club, eq(club.id, tireur.clubId))
    .where(and(eq(match.competitionId, competitionId), eq(engagement.disciplineId, disciplineId)))
    .all();

  const parTireur = new Map<number, TireurClassable>();

  for (const ligne of lignes) {
    // Un engagement sans aucun coup saisi n'a pas de total : il ne compte pas comme participation.
    if (ligne.totalCalcule === null) continue;

    const resultat: ResultatMatch = {
      matchId: ligne.matchId,
      engagementId: ligne.engagementId,
      total: ligne.totalCalcule,
      departConfig: ligne.departConfig,
    };

    const existant = parTireur.get(ligne.tireur.id);
    if (existant) {
      existant.resultats.push(resultat);
      continue;
    }

    parTireur.set(ligne.tireur.id, {
      tireurId: ligne.tireur.id,
      licence: ligne.tireur.licence,
      nom: ligne.tireur.nom,
      prenom: ligne.tireur.prenom,
      sexe: ligne.tireur.sexe,
      anneeNaissance: ligne.tireur.anneeNaissance,
      clubId: ligne.tireur.clubId,
      clubNom: ligne.clubNom,
      resultats: [resultat],
    });
  }

  const classements = calculerClassement([...parTireur.values()], {
    config: ligneCompetition.classementConfig,
    anneeReference: ligneCompetition.annee,
  });

  return { competition: ligneCompetition, classements };
}
