import {
  LIBELLE_PERIODICITE,
  PERIODICITES,
  classementConfigSchema,
  genererCalendrier,
  horodatageLocal,
  type AxeCategorie,
  type OperationAgregation,
  type Periodicite,
  type TypeCompetition,
} from '@tirscore/shared';
import { useState, type FormEvent } from 'react';
import { api } from '../api/client.js';
import {
  BarreActions,
  ChampNombre,
  ChampSelection,
  ChampSelectionMultiple,
  ChampTexte,
  MessageErreur,
} from '../composants/Formulaire.js';
import { Carte } from '../composants/Page.js';
import { useChargement, messageDErreur } from '../hooks/useChargement.js';
import { formaterMoment } from './Matchs.js';

/**
 * Initialisation d'une compétition : la créer **et** engendrer son calendrier.
 *
 * Ouvrir une saison, c'est aujourd'hui créer la compétition puis ses huit matchs un par un.
 * Les matchs internes revenant à un rythme régulier (§1), on les engendre. Les engagements, eux,
 * restent une affectation manuelle, match par match.
 */
export function InitialiserCompetition({
  onTermine,
  onAnnule,
}: {
  onTermine: () => void;
  onAnnule: () => void;
}) {
  const stands = useChargement(() => api.stands.lister());
  const disciplines = useChargement(() => api.disciplines.lister());

  const anneeCourante = new Date().getFullYear();
  const [nom, setNom] = useState(`Championnat interne ${anneeCourante}`);
  const [type, setType] = useState<TypeCompetition>('interne');
  const [annee, setAnnee] = useState<number | null>(anneeCourante);
  const [axes, setAxes] = useState<AxeCategorie[]>(['sexe']);
  const [n, setN] = useState<number | null>(3);
  const [operation, setOperation] = useState<OperationAgregation>('moyenne');

  const [standId, setStandId] = useState<number | null>(null);
  const [selection, setSelection] = useState<number[]>([]);
  const [premierMoment, setPremierMoment] = useState(prochainSamediMatin());
  const [nbMatchs, setNbMatchs] = useState<number | null>(8);
  const [periodicite, setPeriodicite] = useState<Periodicite>('mensuelle');
  const [libelleCreneau, setLibelleCreneau] = useState('Matin');
  const [activer, setActiver] = useState(true);

  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  const listeStands = stands.donnees ?? [];
  const listeDisciplines = disciplines.donnees ?? [];
  const standChoisi = standId ?? listeStands[0]?.id ?? null;

  // Aperçu du calendrier : on montre ce qui va être créé avant de le créer.
  const calendrier =
    nbMatchs && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(premierMoment)
      ? genererCalendrier(premierMoment, nbMatchs, periodicite)
      : [];

  async function enregistrer(evenement: FormEvent) {
    evenement.preventDefault();
    if (annee === null || nbMatchs === null || standChoisi === null) return;
    if (selection.length === 0) {
      setErreur('Choisir au moins une discipline proposée par les matchs.');
      return;
    }

    setEnCours(true);
    setErreur(null);
    try {
      await api.competitions.initialiser({
        competition: {
          nom,
          type,
          annee,
          classementConfig: classementConfigSchema.parse({
            axes,
            agregation: { n, operation },
          }),
        },
        calendrier: {
          standId: standChoisi,
          disciplinesIds: selection,
          premierMoment,
          nbMatchs,
          periodicite,
          libelleCreneau: libelleCreneau.trim() === '' ? null : libelleCreneau,
        },
        activer,
      });
      onTermine();
    } catch (e: unknown) {
      setErreur(messageDErreur(e));
    } finally {
      setEnCours(false);
    }
  }

  const pret = listeStands.length > 0 && listeDisciplines.length > 0;

  return (
    <Carte titre="Initialiser une compétition">
      {!pret ? (
        <>
          <p className="sourdine">
            Un calendrier a besoin d’un stand et d’au moins une discipline. Les créer d’abord depuis
            Stands &amp; postes et Disciplines.
          </p>
          <BarreActions>
            <button type="button" onClick={onAnnule}>
              Fermer
            </button>
          </BarreActions>
        </>
      ) : (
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
              options={[
                { valeur: 'moyenne' as OperationAgregation, libelle: 'moyenne' },
                { valeur: 'somme' as OperationAgregation, libelle: 'somme' },
                { valeur: 'meilleur' as OperationAgregation, libelle: 'meilleur' },
              ]}
              onChange={setOperation}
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
          />

          <h4>Calendrier</h4>
          <div className="grille-champs">
            <ChampSelection
              libelle="Stand"
              valeur={standChoisi}
              options={listeStands.map((s) => ({
                valeur: s.id,
                libelle: `${s.nom} (${s.postes.length} postes)`,
              }))}
              onChange={setStandId}
            />
            <ChampTexte
              libelle="Premier match"
              type="datetime-local"
              valeur={premierMoment}
              onChange={setPremierMoment}
              requis
            />
            <ChampNombre
              libelle="Nombre de matchs"
              valeur={nbMatchs}
              onChange={setNbMatchs}
              min={1}
              max={60}
              requis
            />
            <ChampSelection
              libelle="Périodicité"
              valeur={periodicite}
              options={PERIODICITES.map((p) => ({ valeur: p, libelle: LIBELLE_PERIODICITE[p] }))}
              onChange={setPeriodicite}
            />
            <ChampTexte
              libelle="Créneau"
              valeur={libelleCreneau}
              onChange={setLibelleCreneau}
              aide="Ex. Matin — facultatif"
            />
          </div>

          <ChampSelectionMultiple
            libelle="Disciplines proposées par chaque match"
            valeurs={selection}
            options={listeDisciplines.map((d) => ({ valeur: d.id, libelle: d.nom }))}
            onChange={setSelection}
            aide="Un tireur engagé n’en tire qu’une seule"
          />

          {calendrier.length > 0 && (
            <div className="apercu">
              <p>
                <strong>{calendrier.length} matchs seront créés</strong>
              </p>
              <ol className="calendrier">
                {calendrier.map((moment) => (
                  <li key={moment}>{formaterMoment(moment)}</li>
                ))}
              </ol>
            </div>
          )}

          <label className="mode">
            <input
              type="checkbox"
              checked={activer}
              onChange={(e) => setActiver(e.target.checked)}
            />
            <span>
              <strong>Rendre cette compétition active</strong>
              <span className="aide">
                Le tableau de bord et la saisie basculeront dessus, sur tous les appareils.
              </span>
            </span>
          </label>

          <MessageErreur message={erreur} />
          <BarreActions>
            <button type="submit" className="principal" disabled={enCours}>
              {enCours ? 'Création…' : 'Créer la compétition et ses matchs'}
            </button>
            <button type="button" onClick={onAnnule}>
              Annuler
            </button>
          </BarreActions>
        </form>
      )}
    </Carte>
  );
}

/** Un match de club se tire le week-end : on propose le prochain samedi à 9 h. */
function prochainSamediMatin(): string {
  const date = new Date();
  date.setDate(date.getDate() + ((6 - date.getDay() + 7) % 7 || 7));
  date.setHours(9, 0, 0, 0);
  return horodatageLocal(date);
}
