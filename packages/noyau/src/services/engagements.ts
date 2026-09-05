import type {
  DisciplineComplete,
  EngagementCreation,
  EngagementModification,
  ResultatEngagement,
  SerieSaisie,
  SoumissionSerie,
} from '@tirscore/shared';
import { calculerEngagement, genererStructure, validerSaisieSerie } from '@tirscore/shared';
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import type { Db, Lecteur, Transaction } from '../db/types.js';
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
import { chargerDiscipline, versPhase, versTypeSerieDomaine } from './disciplines.js';
import { conflit, introuvable, requeteInvalide } from './erreurs.js';

// ---------------------------------------------------------------------------
// Création : cohérences vérifiées puis génération de la structure (§4.3, §5.1)
// ---------------------------------------------------------------------------

/**
 * Cohérences du §4.3, vérifiées à la création comme à la modification :
 * la discipline est proposée par le match, le poste appartient au stand du match, et la discipline
 * enchaîne au moins un type de série.
 */
function verifierCoherences(
  db: Lecteur,
  matchId: number,
  affectation: { tireurId: number; disciplineId: number; posteId: number },
): DisciplineComplete {
  const ligneMatch = db.select().from(match).where(eq(match.id, matchId)).get();
  if (!ligneMatch) throw introuvable('Match', matchId);

  if (!db.select().from(tireur).where(eq(tireur.id, affectation.tireurId)).get()) {
    throw introuvable('Tireur', affectation.tireurId);
  }

  const propose = db
    .select()
    .from(matchDiscipline)
    .where(
      and(
        eq(matchDiscipline.matchId, matchId),
        eq(matchDiscipline.disciplineId, affectation.disciplineId),
      ),
    )
    .get();
  if (!propose) {
    throw requeteInvalide(
      `La discipline ${affectation.disciplineId} n'est pas proposée par le match ${matchId}`,
    );
  }

  const lignePoste = db.select().from(poste).where(eq(poste.id, affectation.posteId)).get();
  if (!lignePoste) throw introuvable('Poste', affectation.posteId);
  if (lignePoste.standId !== ligneMatch.standId) {
    throw requeteInvalide(
      `Le poste ${affectation.posteId} n'appartient pas au stand du match ${matchId}`,
    );
  }

  const discipline = chargerDiscipline(db, affectation.disciplineId);
  if (discipline.typesSerie.length === 0) {
    throw requeteInvalide(
      `La discipline « ${discipline.nom} » n'enchaîne aucun type de série : structure ingénérable`,
    );
  }
  return discipline;
}

/** Crée les séries et les emplacements de coups vides d'un engagement (§5.1). */
function ecrireStructure(
  tx: Transaction,
  engagementId: number,
  discipline: DisciplineComplete,
): void {
  for (const serieGeneree of genererStructure(discipline)) {
    const serieCree = tx
      .insert(serie)
      .values({
        engagementId,
        typeSerieId: serieGeneree.typeSerie.id,
        ordre: serieGeneree.ordre,
        temps: null,
        // Instantané : redécouper la discipline ne rejouera pas cet engagement.
        phaseNom: serieGeneree.phase?.nom ?? null,
        phaseOrdre: serieGeneree.phase?.ordre ?? null,
      })
      .returning({ id: serie.id })
      .get();

    tx.insert(coup)
      .values(
        serieGeneree.coups.map((c) => ({ serieId: serieCree.id, ordre: c.ordre, valeur: null })),
      )
      .run();
  }
}

export function creerEngagement(db: Db, matchId: number, payload: EngagementCreation): number {
  const discipline = verifierCoherences(db, matchId, payload);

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
    ecrireStructure(tx, cree.id, discipline);
    return cree.id;
  });
}

/** Nombre de coups réellement saisis sur un engagement. */
export function nbCoupsSaisis(db: Lecteur, engagementId: number): number {
  return db
    .select({ ordre: coup.ordre })
    .from(coup)
    .innerJoin(serie, eq(serie.id, coup.serieId))
    .where(and(eq(serie.engagementId, engagementId), isNotNull(coup.valeur)))
    .all().length;
}

/**
 * Modifie une affectation : tireur, poste, relais ou discipline.
 *
 * Changer la discipline change la structure même de l'engagement : les séries sont régénérées et
 * les coups déjà saisis disparaissent. On refuse donc l'opération dès qu'un coup existe, sauf
 * `forcer: true` — à l'interface de faire confirmer.
 */
export function modifierEngagement(
  db: Db,
  engagementId: number,
  payload: EngagementModification,
): typeof engagement.$inferSelect {
  const existant = db.select().from(engagement).where(eq(engagement.id, engagementId)).get();
  if (!existant) throw introuvable('Engagement', engagementId);

  const cible = {
    tireurId: payload.tireurId ?? existant.tireurId,
    disciplineId: payload.disciplineId ?? existant.disciplineId,
    posteId: payload.posteId ?? existant.posteId,
  };
  const discipline = verifierCoherences(db, existant.matchId, cible);

  const changeDiscipline = cible.disciplineId !== existant.disciplineId;
  if (changeDiscipline && !payload.forcer) {
    const saisis = nbCoupsSaisis(db, engagementId);
    if (saisis > 0) {
      throw conflit(
        `Changer de discipline régénère la structure : ${saisis} coup(s) déjà saisi(s) seraient perdus`,
        { coupsSaisis: saisis, forcerRequis: true },
      );
    }
  }

  return db.transaction((tx) => {
    tx.update(engagement)
      .set({
        tireurId: cible.tireurId,
        disciplineId: cible.disciplineId,
        posteId: cible.posteId,
        relais: payload.relais === undefined ? existant.relais : payload.relais,
        ...(changeDiscipline
          ? { totalCalcule: null, departConfig: null, version: existant.version + 1 }
          : {}),
      })
      .where(eq(engagement.id, engagementId))
      .run();

    if (changeDiscipline) {
      // La cascade `serie → coup` fait le ménage ; on regénère depuis la nouvelle discipline.
      tx.delete(serie).where(eq(serie.engagementId, engagementId)).run();
      ecrireStructure(tx, engagementId, discipline);
    }

    return tx.select().from(engagement).where(eq(engagement.id, engagementId)).get()!;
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
      .select({ ordre: coup.ordre, valeur: coup.valeur, mouche: coup.mouche })
      .from(coup)
      .where(eq(coup.serieId, ligne.serie.id))
      .orderBy(asc(coup.ordre))
      .all();

    return {
      ordre: ligne.serie.ordre,
      typeSerie: versTypeSerieDomaine(ligne.typeSerie),
      temps: ligne.serie.temps,
      phase: versPhase(ligne.serie.phaseNom, ligne.serie.phaseOrdre),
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
    const erreurs = validerSaisieSerie(
      typeSerieDomaine,
      soumission.valeurs,
      soumission.temps,
      soumission.mouches ?? [],
    );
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
          mouche: soumission.mouches?.[index] ?? false,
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
