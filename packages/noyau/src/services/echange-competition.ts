import type { DocumentCompetition, ModeImport, RapportImportCompetition } from '@tirscore/shared';
import { VERSION_DOCUMENT, bilanVide } from '@tirscore/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/types.js';
import {
  competition,
  coup,
  discipline,
  engagement,
  match,
  matchDiscipline,
  poste,
  serie,
  stand,
  tireur,
} from '../db/schema.js';
import { creerEngagement, soumettreSerie } from './engagements.js';
import { introuvable } from './erreurs.js';
import {
  classer,
  exigerClesUniques,
  exporterDisciplines,
  exporterStands,
  exporterTireurs,
  importerDisciplines,
  importerStands,
  importerTireurs,
} from './import-export.js';

/**
 * Échange d'une compétition entière : elle, tout ce qu'elle référence, et ses résultats.
 *
 * Archiver une saison, la reprendre sur une autre instance, transmettre les résultats d'un
 * interclub. Comme les autres documents, tout est référencé par clé métier — et l'import n'efface
 * jamais : il crée ce qui manque, met à jour ce qu'on lui demande de mettre à jour.
 *
 * Les coups sont réappliqués par la **même voie que la saisie** (`soumettreSerie`) : les totaux
 * sont donc recalculés, les invariants vérifiés, et rien n'entre par une porte dérobée.
 */

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export function exporterCompetition(db: Db, competitionId: number): DocumentCompetition {
  const ligne = db.select().from(competition).where(eq(competition.id, competitionId)).get();
  if (!ligne) throw introuvable('Compétition', competitionId);

  const matchs = db
    .select()
    .from(match)
    .where(eq(match.competitionId, competitionId))
    .orderBy(asc(match.moment))
    .all();
  const matchIds = matchs.map((m) => m.id);

  const engagements = matchIds.length
    ? db.select().from(engagement).where(inArray(engagement.matchId, matchIds)).all()
    : [];

  /*
   * Le référentiel embarqué est le **catalogue entier du club**, et non le seul sous-ensemble que
   * la compétition emploie.
   *
   * C'est ce document qui alimente l'appareil autonome (§4.5.b de sa conception). Amputé, il en
   * ferait une instance au rabais : on n'y pourrait créer que des matchs sur les disciplines déjà
   * employées, ni engager un licencié qui n'a encore tiré nulle part. L'appareil doit être de plein
   * exercice, donc partir avec tout le catalogue.
   *
   * Contrepartie assumée : une archive d'interclub transmise à un club voisin emporte aussi la
   * liste complète des licenciés. Le geste est explicite et l'import n'efface rien.
   */
  const { typesSerie: types, disciplines } = exporterDisciplines(db);
  const { stands } = exporterStands(db);
  const { clubs, tireurs } = exporterTireurs(db);

  /*
   * Les collections ci-dessus sont déjà des documents : elles ne portent aucun identifiant, par
   * principe (§ « référencer par nom, jamais par identifiant »). Écrire les matchs et leurs
   * engagements par clé métier réclame donc ces tables de correspondance, lues à part.
   */
  const nomStand = new Map(
    db
      .select({ id: stand.id, nom: stand.nom })
      .from(stand)
      .all()
      .map((s) => [s.id, s.nom]),
  );
  const nomDiscipline = new Map(
    db
      .select({ id: discipline.id, nom: discipline.nom })
      .from(discipline)
      .all()
      .map((d) => [d.id, d.nom]),
  );
  const licence = new Map(
    db
      .select({ id: tireur.id, licence: tireur.licence })
      .from(tireur)
      .all()
      .map((t) => [t.id, t.licence]),
  );

  // Les postes, eux, ne sont pas du référentiel : ils voyagent par leur nombre dans le stand.
  const numeroPoste = new Map(
    (engagements.length
      ? db
          .select()
          .from(poste)
          .where(inArray(poste.id, [...new Set(engagements.map((e) => e.posteId))]))
          .all()
      : []
    ).map((p) => [p.id, p.numero]),
  );

  return {
    format: 'tirscore.competition',
    version: VERSION_DOCUMENT,
    exporteLe: new Date().toISOString(),
    competition: {
      nom: ligne.nom,
      type: ligne.type,
      annee: ligne.annee,
      classementConfig: ligne.classementConfig,
    },
    // Reprises telles quelles : les exports de configuration les rendent déjà au format document.
    typesSerie: types,
    disciplines,
    stands,
    clubs,
    tireurs,
    matchs: matchs.map((m) => ({
      stand: nomStand.get(m.standId) ?? '',
      moment: m.moment,
      libelleCreneau: m.libelleCreneau,
      disciplines: db
        .select({ nom: discipline.nom })
        .from(matchDiscipline)
        .innerJoin(discipline, eq(discipline.id, matchDiscipline.disciplineId))
        .where(eq(matchDiscipline.matchId, m.id))
        .all()
        .map((d) => d.nom),
      engagements: engagements
        .filter((e) => e.matchId === m.id)
        .map((e) => ({
          licence: licence.get(e.tireurId) ?? '',
          discipline: nomDiscipline.get(e.disciplineId) ?? '',
          poste: numeroPoste.get(e.posteId) ?? 0,
          relais: e.relais,
          series: seriesDeLEngagement(db, e.id),
        })),
    })),
  };
}

function seriesDeLEngagement(db: Db, engagementId: number) {
  return (
    db
      .select()
      .from(serie)
      .where(eq(serie.engagementId, engagementId))
      .orderBy(asc(serie.ordre))
      .all()
      .map((s) => {
        const coups = db
          .select({ valeur: coup.valeur, mouche: coup.mouche })
          .from(coup)
          .where(eq(coup.serieId, s.id))
          .orderBy(asc(coup.ordre))
          .all();
        return {
          ordre: s.ordre,
          temps: s.temps,
          valeurs: coups.map((c) => c.valeur),
          // Omises quand il n'y en a aucune : inutile d'alourdir les disciplines sans mouche.
          ...(coups.some((c) => c.mouche) ? { mouches: coups.map((c) => c.mouche) } : {}),
        };
      })
      // Une série jamais entamée n'apporte rien : la structure se régénère à l'import.
      .filter((s) => s.valeurs.some((v) => v !== null) || s.temps !== null)
  );
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

export function importerCompetition(
  db: Db,
  document: DocumentCompetition,
  mode: ModeImport,
  apercu: boolean,
): RapportImportCompetition {
  exigerClesUniques(
    document.matchs.map((m) => `${m.stand} · ${m.moment}`),
    'Matchs',
  );
  for (const m of document.matchs) {
    exigerClesUniques(
      m.engagements.map((e) => e.licence),
      `Tireurs du match ${m.stand} · ${m.moment}`,
    );
  }

  // Le référentiel passe par les importateurs déjà éprouvés : une seule définition de la règle.
  const referentiel = {
    typesSerie: importerDisciplines(
      db,
      {
        format: 'tirscore.disciplines',
        version: VERSION_DOCUMENT,
        typesSerie: document.typesSerie,
        disciplines: document.disciplines,
      },
      mode,
      apercu,
    ),
    stands: importerStands(
      db,
      { format: 'tirscore.stands', version: VERSION_DOCUMENT, stands: document.stands },
      mode,
      apercu,
    ),
    tireurs: importerTireurs(
      db,
      {
        format: 'tirscore.tireurs',
        version: VERSION_DOCUMENT,
        clubs: document.clubs,
        tireurs: document.tireurs,
      },
      mode,
      apercu,
    ),
  };

  const rapport: RapportImportCompetition = {
    apercu,
    mode,
    competition: { nom: document.competition.nom, cree: false, misAJour: false },
    typesSerie: referentiel.typesSerie.typesSerie,
    disciplines: referentiel.typesSerie.disciplines,
    stands: referentiel.stands.stands,
    clubs: referentiel.tireurs.clubs,
    tireurs: referentiel.tireurs.tireurs,
    matchs: bilanVide(),
    engagements: bilanVide(),
    // Remontés de l'import de stands : sans cela l'aperçu tairait une suppression en cascade.
    postesSupprimes: referentiel.stands.postesSupprimes,
    engagementsSupprimes: referentiel.stands.engagementsSupprimes,
    coupsEcrits: 0,
    anomalies: [],
  };

  const existante = db
    .select()
    .from(competition)
    .where(
      and(
        eq(competition.nom, document.competition.nom),
        eq(competition.annee, document.competition.annee),
      ),
    )
    .get();
  rapport.competition.cree = existante === undefined;
  rapport.competition.misAJour = existante !== undefined && mode === 'remplacer';

  if (apercu) {
    // En aperçu, le référentiel n'a rien écrit : on ne peut que dénombrer matchs et engagements.
    for (const m of document.matchs) {
      const cle = `${m.stand} · ${m.moment}`;
      const dejaLa =
        existante !== undefined && matchExistant(db, existante.id, m.stand, m.moment) !== undefined;
      classer(rapport.matchs, cle, dejaLa, mode);
      for (const e of m.engagements) {
        classer(rapport.engagements, `${cle} — ${e.licence}`, false, mode);
        rapport.coupsEcrits += e.series.reduce(
          (n, s) => n + s.valeurs.filter((v) => v !== null).length,
          0,
        );
      }
    }
    return rapport;
  }

  const competitionId =
    existante?.id ?? db.insert(competition).values(document.competition).returning().get().id;
  if (existante && mode === 'remplacer') {
    db.update(competition)
      .set({
        type: document.competition.type,
        classementConfig: document.competition.classementConfig,
      })
      .where(eq(competition.id, competitionId))
      .run();
  }

  for (const m of document.matchs) {
    ecrireMatch(db, competitionId, m, mode, rapport);
  }

  return rapport;
}

function matchExistant(db: Db, competitionId: number, nomStand: string, moment: string) {
  const ligneStand = db.select().from(stand).where(eq(stand.nom, nomStand)).get();
  if (!ligneStand) return undefined;
  return db
    .select()
    .from(match)
    .where(
      and(
        eq(match.competitionId, competitionId),
        eq(match.standId, ligneStand.id),
        eq(match.moment, moment),
      ),
    )
    .get();
}

function ecrireMatch(
  db: Db,
  competitionId: number,
  document: DocumentCompetition['matchs'][number],
  mode: ModeImport,
  rapport: RapportImportCompetition,
): void {
  const cle = `${document.stand} · ${document.moment}`;

  const ligneStand = db.select().from(stand).where(eq(stand.nom, document.stand)).get();
  if (!ligneStand) {
    rapport.anomalies.push(`Match ${cle} ignoré : stand introuvable`);
    return;
  }

  const disciplines = document.disciplines.map((nom) =>
    db.select().from(discipline).where(eq(discipline.nom, nom)).get(),
  );
  if (disciplines.some((d) => d === undefined)) {
    rapport.anomalies.push(`Match ${cle} ignoré : discipline proposée introuvable`);
    return;
  }

  const existant = matchExistant(db, competitionId, document.stand, document.moment);
  classer(rapport.matchs, cle, existant !== undefined, mode);
  if (existant && mode === 'ajouter') return;

  const matchId =
    existant?.id ??
    db
      .insert(match)
      .values({
        competitionId,
        standId: ligneStand.id,
        moment: document.moment,
        libelleCreneau: document.libelleCreneau,
      })
      .returning()
      .get().id;

  // Les disciplines proposées sont complétées, jamais retirées : en retirer supprimerait des
  // engagements, ce qu'un import ne fait pas.
  for (const d of disciplines) {
    const deja = db
      .select()
      .from(matchDiscipline)
      .where(and(eq(matchDiscipline.matchId, matchId), eq(matchDiscipline.disciplineId, d!.id)))
      .get();
    if (!deja) {
      db.insert(matchDiscipline).values({ matchId, disciplineId: d!.id }).run();
    }
  }

  for (const e of document.engagements) {
    ecrireEngagement(db, matchId, ligneStand.id, cle, e, mode, rapport);
  }
}

function ecrireEngagement(
  db: Db,
  matchId: number,
  standId: number,
  cleMatch: string,
  document: DocumentCompetition['matchs'][number]['engagements'][number],
  mode: ModeImport,
  rapport: RapportImportCompetition,
): void {
  const cle = `${cleMatch} — ${document.licence}`;

  const leTireur = db.select().from(tireur).where(eq(tireur.licence, document.licence)).get();
  const laDiscipline = db
    .select()
    .from(discipline)
    .where(eq(discipline.nom, document.discipline))
    .get();
  const lePoste = db
    .select()
    .from(poste)
    .where(and(eq(poste.standId, standId), eq(poste.numero, document.poste)))
    .get();

  if (!leTireur || !laDiscipline || !lePoste) {
    rapport.anomalies.push(
      `Engagement ${cle} ignoré : ${!leTireur ? 'tireur' : !laDiscipline ? 'discipline' : 'poste'} introuvable`,
    );
    return;
  }

  const existant = db
    .select()
    .from(engagement)
    .where(and(eq(engagement.matchId, matchId), eq(engagement.tireurId, leTireur.id)))
    .get();
  classer(rapport.engagements, cle, existant !== undefined, mode);
  if (existant && mode === 'ajouter') return;

  let engagementId: number;
  if (existant) {
    engagementId = existant.id;
  } else {
    try {
      engagementId = creerEngagement(db, matchId, {
        tireurId: leTireur.id,
        disciplineId: laDiscipline.id,
        posteId: lePoste.id,
        relais: document.relais,
      });
    } catch (erreur) {
      rapport.anomalies.push(
        `Engagement ${cle} ignoré : ${erreur instanceof Error ? erreur.message : String(erreur)}`,
      );
      return;
    }
  }

  for (const serieDoc of document.series) {
    try {
      // Même voie que la saisie : validation, idempotence et recalcul des totaux compris.
      soumettreSerie(db, engagementId, serieDoc.ordre, {
        valeurs: serieDoc.valeurs,
        mouches: serieDoc.mouches,
        temps: serieDoc.temps,
      });
      rapport.coupsEcrits += serieDoc.valeurs.filter((v) => v !== null).length;
    } catch (erreur) {
      rapport.anomalies.push(
        `Série ${serieDoc.ordre} de ${cle} ignorée : ${
          erreur instanceof Error ? erreur.message : String(erreur)
        }`,
      );
    }
  }
}
