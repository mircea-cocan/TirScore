import type { CoupSaisi, PhaseCalculee, SerieSaisie, SourceMatchActif } from '@tirscore/shared';
import { calculerEngagement, matchsActifsParStand } from '@tirscore/shared';
import { asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/types.js';
import {
  club,
  competition,
  coup,
  discipline,
  engagement,
  match,
  poste,
  serie,
  stand,
  tireur,
  typeSerie,
} from '../db/schema.js';
import { versPhase, versTypeSerieDomaine } from './disciplines.js';
import { introuvable } from './erreurs.js';

/**
 * Tableau de bord : pour chaque stand, le match en cours et son classement à mesure que les séries
 * arrivent.
 *
 * Les totaux affichés sont **recalculés depuis les coups** à chaque appel, pas lus dans le cache de
 * l'engagement : c'est un écran de résultats, les coups font foi (§5.4). Le coût est maîtrisé en
 * chargeant toutes les séries et tous les coups du match en deux requêtes, jamais une par tireur.
 */

export interface ResumeStand {
  stand: typeof stand.$inferSelect;
  match: (typeof match.$inferSelect & { disciplines: string[] }) | null;
  source: SourceMatchActif | null;
  prochain: typeof match.$inferSelect | null;
  nbPostes: number;
  nbEngagements: number;
}

export interface LigneTableauDeBord {
  engagementId: number;
  rang: number | null;
  posteId: number;
  posteNumero: number;
  tireur: { id: number; nom: string; prenom: string; licence: string };
  clubNom: string;
  disciplineNom: string;
  /** Un élément par série de la discipline, dans l'ordre de tir. */
  series: Array<{ ordre: number; nom: string; total: number; complete: boolean; entame: boolean }>;
  /** Sous-totaux par phase (§9) ; vide quand la discipline ne découpe pas ses séries. */
  phases: PhaseCalculee[];
  total: number;
  nbDix: number;
  nbMouches: number;
  nbSeries: number;
  nbSeriesCompletes: number;
  complete: boolean;
}

export interface DetailStand extends ResumeStand {
  lignes: LigneTableauDeBord[];
}

/** Compétition active de l'instance, s'il y en a une. */
export function competitionActive(db: Db): typeof competition.$inferSelect | null {
  return db.select().from(competition).where(eq(competition.active, true)).get() ?? null;
}

/**
 * Désigne la compétition active. Une seule à la fois : on efface la précédente dans la même
 * transaction, sans quoi l'index unique partiel refuserait l'écriture.
 */
export function activerCompetition(db: Db, competitionId: number): typeof competition.$inferSelect {
  return db.transaction((tx) => {
    const cible = tx.select().from(competition).where(eq(competition.id, competitionId)).get();
    if (!cible) throw introuvable('Compétition', competitionId);

    tx.update(competition).set({ active: false }).where(eq(competition.active, true)).run();
    tx.update(competition).set({ active: true }).where(eq(competition.id, competitionId)).run();

    return { ...cible, active: true };
  });
}

/** Épingle ou détache un match. L'épingle est exclusive à son stand. */
export function epinglerMatch(
  db: Db,
  matchId: number,
  epingle: boolean,
): typeof match.$inferSelect {
  return db.transaction((tx) => {
    const cible = tx.select().from(match).where(eq(match.id, matchId)).get();
    if (!cible) throw introuvable('Match', matchId);

    if (epingle) {
      tx.update(match).set({ epingle: false }).where(eq(match.standId, cible.standId)).run();
    }
    tx.update(match).set({ epingle }).where(eq(match.id, matchId)).run();

    return { ...cible, epingle };
  });
}

/** Résumé de chaque stand : ce qu'affiche le sélecteur du tableau de bord. */
export function resumeStands(
  db: Db,
  competitionId: number,
  maintenant: Date = new Date(),
): ResumeStand[] {
  const stands = db.select().from(stand).orderBy(asc(stand.distance), asc(stand.nom)).all();
  if (stands.length === 0) return [];

  const matchs = db
    .select()
    .from(match)
    .where(eq(match.competitionId, competitionId))
    .orderBy(asc(match.moment))
    .all();

  const actifs = matchsActifsParStand(
    matchs,
    stands.map((s) => s.id),
    maintenant,
  );

  return stands.map((ligne) => {
    const actif = actifs.get(ligne.id);
    const matchActif = actif?.match ?? null;

    return {
      stand: ligne,
      match: matchActif
        ? { ...matchActif, disciplines: disciplinesDuMatch(db, matchActif.id) }
        : null,
      source: actif?.source ?? null,
      prochain: actif?.prochain ?? null,
      nbPostes: db.select({ id: poste.id }).from(poste).where(eq(poste.standId, ligne.id)).all()
        .length,
      nbEngagements: matchActif
        ? db
            .select({ id: engagement.id })
            .from(engagement)
            .where(eq(engagement.matchId, matchActif.id))
            .all().length
        : 0,
    };
  });
}

/** Détail d'un stand : le match actif et son classement live. */
export function detailStand(
  db: Db,
  standId: number,
  competitionId: number,
  maintenant: Date = new Date(),
): DetailStand {
  const resume = resumeStands(db, competitionId, maintenant).find((r) => r.stand.id === standId);
  if (!resume) throw introuvable('Stand', standId);
  if (!resume.match) return { ...resume, lignes: [] };

  return { ...resume, lignes: lignesDuMatch(db, resume.match.id) };
}

/** Tableau d'un match désigné, actif ou non : le même classement live que celui d'un stand. */
export interface TableauMatch {
  match: typeof match.$inferSelect & {
    disciplines: string[];
    competitionNom: string;
    standNom: string;
  };
  lignes: LigneTableauDeBord[];
}

/**
 * Tableau d'un match choisi dans la liste : un match passé se relit, un match à venir se prépare,
 * sans avoir à l'épingler ni à changer de compétition active.
 */
export function tableauDuMatch(db: Db, matchId: number): TableauMatch {
  const ligne = db
    .select({ match, competitionNom: competition.nom, standNom: stand.nom })
    .from(match)
    .innerJoin(competition, eq(competition.id, match.competitionId))
    .innerJoin(stand, eq(stand.id, match.standId))
    .where(eq(match.id, matchId))
    .get();
  if (!ligne) throw introuvable('Match', matchId);

  return {
    match: {
      ...ligne.match,
      disciplines: disciplinesDuMatch(db, matchId),
      competitionNom: ligne.competitionNom,
      standNom: ligne.standNom,
    },
    lignes: lignesDuMatch(db, matchId),
  };
}

function disciplinesDuMatch(db: Db, matchId: number): string[] {
  return db
    .select({ nom: discipline.nom })
    .from(engagement)
    .innerJoin(discipline, eq(discipline.id, engagement.disciplineId))
    .where(eq(engagement.matchId, matchId))
    .all()
    .map((l) => l.nom)
    .filter((nom, i, tout) => tout.indexOf(nom) === i)
    .sort((a, b) => a.localeCompare(b, 'fr'));
}

/**
 * Toutes les séries et tous les coups d'un match, en deux requêtes.
 * Charger tireur par tireur multiplierait les allers-retours sur un écran rafraîchi en continu.
 */
function seriesDuMatch(db: Db, matchId: number): Map<number, SerieSaisie[]> {
  const series = db
    .select({ serie, typeSerie, engagementId: engagement.id })
    .from(serie)
    .innerJoin(engagement, eq(engagement.id, serie.engagementId))
    .innerJoin(typeSerie, eq(typeSerie.id, serie.typeSerieId))
    .where(eq(engagement.matchId, matchId))
    .orderBy(asc(serie.ordre))
    .all();

  if (series.length === 0) return new Map();

  const coups = db
    .select({ serieId: coup.serieId, ordre: coup.ordre, valeur: coup.valeur, mouche: coup.mouche })
    .from(coup)
    .where(
      inArray(
        coup.serieId,
        series.map((s) => s.serie.id),
      ),
    )
    .orderBy(asc(coup.ordre))
    .all();

  const coupsParSerie = new Map<number, CoupSaisi[]>();
  for (const c of coups) {
    const liste = coupsParSerie.get(c.serieId);
    const entree = { ordre: c.ordre, valeur: c.valeur, mouche: c.mouche };
    if (liste) liste.push(entree);
    else coupsParSerie.set(c.serieId, [entree]);
  }

  const parEngagement = new Map<number, SerieSaisie[]>();
  for (const ligne of series) {
    const saisie: SerieSaisie = {
      ordre: ligne.serie.ordre,
      typeSerie: versTypeSerieDomaine(ligne.typeSerie),
      temps: ligne.serie.temps,
      phase: versPhase(ligne.serie.phaseNom, ligne.serie.phaseOrdre),
      coups: coupsParSerie.get(ligne.serie.id) ?? [],
    };
    const liste = parEngagement.get(ligne.engagementId);
    if (liste) liste.push(saisie);
    else parEngagement.set(ligne.engagementId, [saisie]);
  }

  return parEngagement;
}

function lignesDuMatch(db: Db, matchId: number): LigneTableauDeBord[] {
  const engagements = db
    .select({
      engagement,
      tireur,
      clubNom: club.nom,
      disciplineNom: discipline.nom,
      posteNumero: poste.numero,
    })
    .from(engagement)
    .innerJoin(tireur, eq(tireur.id, engagement.tireurId))
    .innerJoin(club, eq(club.id, tireur.clubId))
    .innerJoin(discipline, eq(discipline.id, engagement.disciplineId))
    .innerJoin(poste, eq(poste.id, engagement.posteId))
    .where(eq(engagement.matchId, matchId))
    .orderBy(asc(poste.numero))
    .all();

  const series = seriesDuMatch(db, matchId);

  const lignes: LigneTableauDeBord[] = engagements.map((ligne) => {
    const resultat = calculerEngagement(series.get(ligne.engagement.id) ?? []);

    return {
      engagementId: ligne.engagement.id,
      rang: null,
      posteId: ligne.engagement.posteId,
      posteNumero: ligne.posteNumero,
      tireur: {
        id: ligne.tireur.id,
        nom: ligne.tireur.nom,
        prenom: ligne.tireur.prenom,
        licence: ligne.tireur.licence,
      },
      clubNom: ligne.clubNom,
      disciplineNom: ligne.disciplineNom,
      series: resultat.series.map((s) => ({
        ordre: s.ordre,
        nom: s.nom,
        total: s.total,
        complete: s.complete,
        // Une série entamée mais non terminée s'affiche comme total partiel, pas comme trou.
        entame: s.coups.some((c) => c.valeur !== null),
      })),
      phases: resultat.phases,
      total: resultat.total,
      nbDix: resultat.departConfig.nbDix,
      nbMouches: resultat.departConfig.nbMouches,
      nbSeries: resultat.series.length,
      nbSeriesCompletes: resultat.series.filter((s) => s.complete).length,
      complete: resultat.complete,
    };
  });

  // Classement provisoire : total décroissant. L'avancement reste affiché à côté, car les tireurs
  // n'ont pas tous tiré le même nombre de séries.
  const parScore = [...lignes].sort((a, b) => b.total - a.total || a.posteNumero - b.posteNumero);
  parScore.forEach((ligne, index) => {
    ligne.rang = ligne.total > 0 ? index + 1 : null;
  });

  return lignes;
}
