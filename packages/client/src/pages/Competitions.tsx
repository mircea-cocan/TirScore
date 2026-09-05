import {
  classementConfigSchema,
  type AxeCategorie,
  type ClassementConfig,
  type OperationAgregation,
  type RapportImportCompetition,
  type TypeCompetition,
} from '@tirscore/shared';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, type Competition } from '../api/client.js';
import { BoutonSuppression } from '../composants/BoutonSuppression.js';
import { AvertissementPostes, ImportExport, ResumeBilan } from '../composants/ImportExport.js';
import {
  BarreActions,
  ChampNombre,
  ChampSelection,
  ChampSelectionMultiple,
  ChampTexte,
  MessageErreur,
} from '../composants/Formulaire.js';
import { Carte, Chargement, EtatVide, Page } from '../composants/Page.js';
import { useCompetitionActive } from '../contexte/CompetitionActive.js';
import { messageDErreur, useChargement } from '../hooks/useChargement.js';

const LIBELLE_OPERATION: Record<OperationAgregation, string> = {
  somme: 'somme',
  moyenne: 'moyenne',
  meilleur: 'meilleur',
};

/**
 * Compétitions. La règle de classement est un paramètre de la compétition, commun à toutes ses
 * disciplines : N matchs retenus + opération, axes de catégorie, seuil d'éligibilité (§5.5).
 */
export function Competitions() {
  const { donnees, chargement, erreur, recharger } = useChargement(() => api.competitions.lister());
  const [edite, setEdite] = useState<Competition | 'nouveau' | null>(null);
  const [erreurActivation, setErreurActivation] = useState<string | null>(null);
  const { rafraichir } = useCompetitionActive();

  /** Basculer la compétition active déplace l'écran de salle et tous les téléphones de saisie. */
  async function activer(competition: Competition) {
    setErreurActivation(null);
    const confirme = window.confirm(
      `Rendre « ${competition.nom} » active pour tout le club ?\n\n` +
        'Le tableau de bord et la saisie basculeront sur cette compétition, sur tous les appareils.',
    );
    if (!confirme) return;

    try {
      await api.contexte.activer(competition.id);
      recharger();
      rafraichir();
    } catch (e: unknown) {
      setErreurActivation(messageDErreur(e));
    }
  }

  if (chargement && !donnees) return <Chargement />;

  return (
    <Page
      titre="Compétitions"
      description="Le cadre qui regroupe des matchs et au sein duquel on établit les classements."
      action={
        <div className="colonne-actions">
          <button type="button" className="principal" onClick={() => setEdite('nouveau')}>
            Nouvelle compétition
          </button>
          <ImportExport
            sujet="competition"
            titre="une compétition"
            exporter={() => {
              const active = donnees?.find((c) => c.active) ?? donnees?.[0];
              if (!active) throw new Error('Aucune compétition à exporter.');
              return api.echange.exporterCompetition(active.id);
            }}
            importer={(doc, mode, apercu) => api.echange.importerCompetition(doc, mode, apercu)}
            resume={(rapport) => <ResumeCompetition rapport={rapport} />}
            onImporte={() => {
              recharger();
              rafraichir();
            }}
          />
        </div>
      }
    >
      <MessageErreur message={erreur} />
      <MessageErreur message={erreurActivation} />

      {edite && (
        <FormulaireCompetition
          competition={edite === 'nouveau' ? null : edite}
          onTermine={() => {
            setEdite(null);
            recharger();
          }}
          onAnnule={() => setEdite(null)}
        />
      )}

      {donnees?.length === 0 ? (
        <EtatVide message="Aucune compétition enregistrée." />
      ) : (
        donnees?.map((competition) => (
          <Carte key={competition.id}>
            <div className="entete-serie">
              <h3>
                {competition.nom}{' '}
                <span className="secondaire">
                  · {competition.annee} · {competition.type}
                </span>
              </h3>
              {competition.active && <span className="marqueur marqueur--actif">active</span>}
              <div className="colonne-actions">
                {competition.active ? (
                  <Link className="bouton" to="/matchs/classement">
                    Classement
                  </Link>
                ) : (
                  <button type="button" onClick={() => void activer(competition)}>
                    Rendre active
                  </button>
                )}
                <button type="button" onClick={() => setEdite(competition)}>
                  Modifier
                </button>
                {/* Vider les matchs pour repartir propre avant de réimporter une archive. */}
                <BoutonSuppression
                  action="Initialiser"
                  libelle={`les matchs de « ${competition.nom} »`}
                  question={
                    <>
                      Vider les matchs de <strong>{competition.nom}</strong> ? La compétition et sa
                      règle de classement subsistent.
                    </>
                  }
                  confirmation="Vider les matchs"
                  chargerImpact={() => api.competitions.impact(competition.id)}
                  supprimer={async () => {
                    await api.competitions.viderMatchs(competition.id);
                  }}
                  onSupprime={recharger}
                />
                <BoutonSuppression
                  libelle={`la compétition « ${competition.nom} »`}
                  chargerImpact={() => api.competitions.impact(competition.id)}
                  supprimer={() => api.competitions.supprimer(competition.id)}
                  onSupprime={recharger}
                />
              </div>
            </div>
            <p className="secondaire">{decrireRegle(competition.classementConfig)}</p>
          </Carte>
        ))
      )}
    </Page>
  );
}

/** Compte rendu d'un import de compétition : le référentiel, puis ce qui touche aux résultats. */
function ResumeCompetition({ rapport }: { rapport: RapportImportCompetition }) {
  return (
    <>
      <p className="bilan">
        <span className="bilan-titre">Compétition</span>
        <span className="bilan-part">
          <strong>{rapport.competition.nom}</strong>{' '}
          {rapport.competition.cree
            ? 'créée'
            : rapport.competition.misAJour
              ? 'mise à jour'
              : 'déjà présente'}
        </span>
      </p>
      <ResumeBilan titre="Types de série" bilan={rapport.typesSerie} />
      <ResumeBilan titre="Disciplines" bilan={rapport.disciplines} />
      <ResumeBilan titre="Stands" bilan={rapport.stands} />
      <ResumeBilan titre="Clubs" bilan={rapport.clubs} />
      <ResumeBilan titre="Tireurs" bilan={rapport.tireurs} />
      <ResumeBilan titre="Matchs" bilan={rapport.matchs} />
      <ResumeBilan titre="Engagements" bilan={rapport.engagements} />
      <p className="bilan">
        <span className="bilan-titre">Coups</span>
        <span className="bilan-part">
          <strong>{rapport.coupsEcrits}</strong> écrits
        </span>
      </p>
      <AvertissementPostes rapport={rapport} />
      {rapport.anomalies.length > 0 && (
        <div className="avertissement">
          <strong>{rapport.anomalies.length} élément(s) non repris :</strong>
          <ul>
            {rapport.anomalies.map((anomalie) => (
              <li key={anomalie}>{anomalie}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** Traduit la configuration de classement en une phrase lisible par l'organisateur. */
export function decrireRegle(config: ClassementConfig): string {
  const { n, operation } = config.agregation;
  const seuil = config.seuilParticipations ?? n;
  const axes =
    config.axes.length === 0
      ? 'toutes catégories confondues'
      : `par ${config.axes.map((a) => (a === 'sexe' ? 'sexe' : 'âge')).join(' × ')}`;

  return `${LIBELLE_OPERATION[operation]} des ${n} meilleur${n > 1 ? 's' : ''} match${
    n > 1 ? 's' : ''
  }, ${axes} · non classé en dessous de ${seuil} participation${seuil > 1 ? 's' : ''}`;
}

function FormulaireCompetition({
  competition,
  onTermine,
  onAnnule,
}: {
  competition: Competition | null;
  onTermine: () => void;
  onAnnule: () => void;
}) {
  const config = competition?.classementConfig;
  const [nom, setNom] = useState(competition?.nom ?? '');
  const [type, setType] = useState<TypeCompetition>(competition?.type ?? 'interne');
  const [annee, setAnnee] = useState<number | null>(competition?.annee ?? new Date().getFullYear());
  const [axes, setAxes] = useState<AxeCategorie[]>(config?.axes ?? []);
  const [n, setN] = useState<number | null>(config?.agregation.n ?? 3);
  const [operation, setOperation] = useState<OperationAgregation>(
    config?.agregation.operation ?? 'moyenne',
  );
  const [seuil, setSeuil] = useState<number | null>(config?.seuilParticipations ?? null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  async function enregistrer(evenement: FormEvent) {
    evenement.preventDefault();
    if (annee === null || n === null) return;
    setEnCours(true);
    setErreur(null);
    try {
      const classementConfig = classementConfigSchema.parse({
        axes,
        agregation: { n, operation },
        seuilParticipations: seuil,
      });
      const payload = { nom, type, annee, classementConfig };
      if (competition) await api.competitions.modifier(competition.id, payload);
      else await api.competitions.creer(payload);
      onTermine();
    } catch (e: unknown) {
      setErreur(messageDErreur(e));
    } finally {
      setEnCours(false);
    }
  }

  const apercu = classementConfigSchema.safeParse({
    axes,
    agregation: { n: n ?? 1, operation },
    seuilParticipations: seuil,
  });

  return (
    <Carte titre={competition ? `Modifier « ${competition.nom} »` : 'Nouvelle compétition'}>
      <form onSubmit={(e) => void enregistrer(e)}>
        <div className="grille-champs">
          <ChampTexte libelle="Nom" valeur={nom} onChange={setNom} requis />
          <ChampSelection
            libelle="Type"
            valeur={type}
            options={[
              { valeur: 'interne' as TypeCompetition, libelle: 'Interne (annuelle)' },
              { valeur: 'interclub' as TypeCompetition, libelle: 'Interclub (ouverte)' },
            ]}
            onChange={setType}
          />
          <ChampNombre
            libelle="Année de référence"
            valeur={annee}
            onChange={setAnnee}
            min={1900}
            max={2200}
            requis
            aide="Sert à dériver les catégories d’âge"
          />
        </div>

        <h4>Règle de classement</h4>
        <div className="grille-champs">
          <ChampNombre
            libelle="Matchs retenus (N)"
            valeur={n}
            onChange={setN}
            min={1}
            requis
            aide="Interne : 3. Interclub : 1."
          />
          <ChampSelection
            libelle="Opération"
            valeur={operation}
            options={(Object.keys(LIBELLE_OPERATION) as OperationAgregation[]).map((o) => ({
              valeur: o,
              libelle: LIBELLE_OPERATION[o],
            }))}
            onChange={setOperation}
          />
          <ChampNombre
            libelle="Seuil de participations"
            valeur={seuil}
            onChange={setSeuil}
            min={0}
            aide="Vide = identique à N. En dessous, le tireur est « NC »."
          />
        </div>

        <ChampSelectionMultiple<AxeCategorie>
          libelle="Axes de catégorie"
          valeurs={axes}
          options={[
            { valeur: 'sexe', libelle: 'Sexe' },
            { valeur: 'age', libelle: 'Âge' },
          ]}
          onChange={setAxes}
          aide="Aucun, sexe, âge, ou les deux croisés (Dame Junior, Homme Vétéran…)"
        />

        {apercu.success && <p className="apercu">{decrireRegle(apercu.data)}</p>}

        <MessageErreur message={erreur} />
        <BarreActions>
          <button type="submit" className="principal" disabled={enCours}>
            {enCours ? 'Enregistrement…' : 'Enregistrer'}
          </button>
          <button type="button" onClick={onAnnule}>
            Annuler
          </button>
        </BarreActions>
      </form>
    </Carte>
  );
}
