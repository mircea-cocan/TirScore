import type {
  EngagementCreation,
  ResultatEngagement,
  SerieSaisie,
  SoumissionSerie,
} from '@tirscore/shared';
import { calculerEngagement, genererStructure, validerSaisieSerie } from '@tirscore/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import {
  coup,
  engagement,
  match,
  matchDiscipline,
  poste,
  serie,
  tireur,
  typeSerie,
} from '../db/schema.js';
import { chargerDiscipline, versTypeSerieDomaine } from './disciplines.js';
import { conflit, introuvable, requeteInvalide } from './erreurs.js';

type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0];
type Lecteur = Db | Transaction;

// ---------------------------------------------------------------------------
// Création : cohérences vérifiées puis génération de la structure (§4.3, §5.1)
// ---------------------------------------------------------------------------

export function creerEngagement(db: Db, matchId: number, payload: EngagementCreation): number {
  const ligneMatch = db.select().from(match).where(eq(match.id, matchId)).get();
  if (!ligneMatch) throw introuvable('Match', matchId);

  if (!db.select().from(tireur).where(eq(tireur.id, payload.tireurId)).get()) {
    throw introuvable('Tireur', payload.tireurId);
  }

  // La discipline doit faire partie de celles proposées par le match.
  const propose = db
    .select()
    .from(matchDiscipline)
    .where(
      and(
        eq(matchDiscipline.matchId, matchId),
        eq(matchDiscipline.disciplineId, payload.disciplineId),
      ),
    )
    .get();
  if (!propose) {
    throw requeteInvalide(
      `La discipline ${payload.disciplineId} n'est pas proposée par le match ${matchId}`,
    );
  }

  // Le poste doit appartenir au stand du match.
  const lignePoste = db.select().from(poste).where(eq(poste.id, payload.posteId)).get();
  if (!lignePoste) throw introuvable('Poste', payload.posteId);
  if (lignePoste.standId !== ligneMatch.standId) {
    throw requeteInvalide(
      `Le poste ${payload.posteId} n'appartient pas au stand du match ${matchId}`,
    );
  }

  const discipline = chargerDiscipline(db, payload.disciplineId);
  if (discipline.typesSerie.length === 0) {
    throw requeteInvalide(
      `La discipline « ${discipline.nom} » n'enchaîne aucun type de série : structure ingénérable`,
    );
  }

  return db.transaction((tx) => {
    const cree = tx
      .insert(engagement)
      .values({
        tireurId: payload.tireurId,
        matchId,
        disciplineId: payload.disciplineId,
        posteId: payload.posteId,
        relais: payload.relais,
      })
      .returning({ id: engagement.id })
      .get();

    // La structure est générée depuis la discipline, jamais saisie à la main (§4.3).
    for (const serieGeneree of genererStructure(discipline)) {
      const serieCree = tx
        .insert(serie)
        .values({
          engagementId: cree.id,
          typeSerieId: serieGeneree.typeSerie.id,
          ordre: serieGeneree.ordre,
          temps: null,
        })
        .returning({ id: serie.id })
        .get();

      tx.insert(coup)
        .values(
          serieGeneree.coups.map((c) => ({ serieId: serieCree.id, ordre: c.ordre, valeur: null })),
        )
        .run();
    }

    return cree.id;
  });
}

// ---------------------------------------------------------------------------
// Lecture
// ---------------------------------------------------------------------------

/** Reconstruit les séries saisies d'un engagement, dans l'ordre de tir. */
export function chargerSeriesSaisies(db: Lecteur, engagementId: number): SerieSaisie[] {
  const series = db
    .select({ serie, typeSerie })
    .from(serie)
    .innerJoin(typeSerie, eq(typeSerie.id, serie.typeSerieId))
    .where(eq(serie.engagementId, engagementId))
    .orderBy(asc(serie.ordre))
    .all();

  return series.map((ligne) => {
    const coups = db
      .select({ ordre: coup.ordre, valeur: coup.valeur })
      .from(coup)
      .where(eq(coup.serieId, ligne.serie.id))
      .orderBy(asc(coup.ordre))
      .all();

    return {
      ordre: ligne.serie.ordre,
      typeSerie: versTypeSerieDomaine(ligne.typeSerie),
      temps: ligne.serie.temps,
      coups,
    };
  });
}

export interface EngagementDetail {
  engagement: typeof engagement.$inferSelect;
  resultat: ResultatEngagement;
}

export function chargerEngagement(db: Db, engagementId: number): EngagementDetail {
  const ligne = db.select().from(engagement).where(eq(engagement.id, engagementId)).get();
  if (!ligne) throw introuvable('Engagement', engagementId);
  return {
    engagement: ligne,
    resultat: calculerEngagement(chargerSeriesSaisies(db, engagementId)),
  };
}

// ---------------------------------------------------------------------------
// Soumission d'une série — le geste central du smartphone (§6.1, §6.2, §6.3)
// ---------------------------------------------------------------------------

export interface ResultatSoumission {
  engagementId: number;
  version: number;
  resultat: ResultatEngagement;
}

/**
 * Enregistre une série complète et recalcule les totaux de l'engagement.
 *
 * - **Idempotente** sur `(engagement_id, ordre)` : renvoyer une série corrige la précédente au lieu
 *   de dupliquer — ce qui couvre les corrections et les renvois après coupure réseau.
 * - **Concurrence optimiste** : si `version` est fournie et ne correspond plus, la soumission est
 *   rejetée en 409 plutôt que d'écraser silencieusement une saisie concurrente.
 */
export function soumettreSerie(
  db: Db,
  engagementId: number,
  ordre: number,
  soumission: SoumissionSerie,
): ResultatSoumission {
  return db.transaction((tx) => {
    const ligneEngagement = tx
      .select()
      .from(engagement)
      .where(eq(engagement.id, engagementId))
      .get();
    if (!ligneEngagement) throw introuvable('Engagement', engagementId);

    if (soumission.version !== undefined && soumission.version !== ligneEngagement.version) {
      throw conflit(
        `Version obsolète : l'engagement est en version ${ligneEngagement.version}, soumission en ${soumission.version}`,
        { versionAttendue: ligneEngagement.version },
      );
    }

    const cible = tx
      .select({ serie, typeSerie })
      .from(serie)
      .innerJoin(typeSerie, eq(typeSerie.id, serie.typeSerieId))
      .where(and(eq(serie.engagementId, engagementId), eq(serie.ordre, ordre)))
      .get();
    if (!cible) throw introuvable(`Série ${ordre} de l'engagement ${engagementId}`);

    const typeSerieDomaine = versTypeSerieDomaine(cible.typeSerie);
    const erreurs = validerSaisieSerie(typeSerieDomaine, soumission.valeurs, soumission.temps);
    if (erreurs.length > 0) {
      throw requeteInvalide('Saisie de série invalide', erreurs);
    }

    // Idempotence : on remplace intégralement les coups de la série visée.
    tx.delete(coup).where(eq(coup.serieId, cible.serie.id)).run();
    tx.insert(coup)
      .values(
        soumission.valeurs.map((valeur, index) => ({
          serieId: cible.serie.id,
          ordre: index + 1,
          valeur,
        })),
      )
      .run();

    tx.update(serie).set({ temps: soumission.temps }).where(eq(serie.id, cible.serie.id)).run();

    const resultat = calculerEngagement(chargerSeriesSaisies(tx, engagementId));
    const version = ligneEngagement.version + 1;

    // Résultats dérivés mis en cache pour l'affichage et le tri (§5.4).
    tx.update(engagement)
      .set({
        totalCalcule: resultat.total,
        departConfig: resultat.departConfig,
        version,
      })
      .where(eq(engagement.id, engagementId))
      .run();

    return { engagementId, version, resultat };
  });
}

/**
 * Recalcule et remet en cache les totaux d'un engagement depuis ses seuls coups.
 * Règle d'or (§5.4) : en cas de doute, les coups font foi.
 */
export function recalculerEngagement(db: Db, engagementId: number): ResultatEngagement {
  return db.transaction((tx) => {
    const ligne = tx.select().from(engagement).where(eq(engagement.id, engagementId)).get();
    if (!ligne) throw introuvable('Engagement', engagementId);

    const resultat = calculerEngagement(chargerSeriesSaisies(tx, engagementId));
    tx.update(engagement)
      .set({
        totalCalcule: resultat.total,
        departConfig: resultat.departConfig,
        version: ligne.version + 1,
      })
      .where(eq(engagement.id, engagementId))
      .run();

    return resultat;
  });
}
