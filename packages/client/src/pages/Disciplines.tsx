import {
  pointsMaximum,
  type DisciplineComplete,
  type PhaseCreation,
  type TypeSerie,
} from '@tirscore/shared';
import { useState, type FormEvent } from 'react';
import { api } from '../api/client.js';
import { BoutonSuppression } from '../composants/BoutonSuppression.js';
import { ImportExport, ResumeBilan } from '../composants/ImportExport.js';
import {
  BarreActions,
  ChampSelectionMultiple,
  ChampTexte,
  MessageErreur,
} from '../composants/Formulaire.js';
import { Carte, Chargement, EtatVide, Page } from '../composants/Page.js';
import { messageDErreur, useChargement } from '../hooks/useChargement.js';

/**
 * Une discipline est un **enchaînement ordonné de types de série** : c'est de là que le moteur
 * génère la structure des engagements (§5.1). L'ordre de sélection est l'ordre de tir.
 */
export function Disciplines() {
  const disciplines = useChargement(() => api.disciplines.lister());
  const types = useChargement(() => api.typesSerie.lister());
  const [edite, setEdite] = useState<DisciplineComplete | 'nouveau' | null>(null);

  if (disciplines.chargement && !disciplines.donnees) return <Chargement />;

  const catalogue = types.donnees ?? [];
  // La discipline en cours d'édition, s'il y en a une : c'est elle que la liste remplace par le
  // formulaire, à sa place. La création, elle, n'a aucune ligne à prendre et reste en tête.
  const enEdition = edite !== null && edite !== 'nouveau' ? edite : null;

  return (
    <Page
      titre="Disciplines"
      description="La catégorie de tir dans laquelle on est classé, définie par sa suite de séries."
      action={
        <div className="colonne-actions">
          <button
            type="button"
            className="principal"
            onClick={() => setEdite('nouveau')}
            disabled={catalogue.length === 0}
          >
            Nouvelle discipline
          </button>
          <ImportExport
            sujet="disciplines"
            exporter={() => api.echange.exporterDisciplines()}
            importer={(doc, mode, apercu) => api.echange.importerDisciplines(doc, mode, apercu)}
            resume={(rapport) => (
              <>
                <ResumeBilan titre="Types de série" bilan={rapport.typesSerie} />
                <ResumeBilan titre="Disciplines" bilan={rapport.disciplines} />
              </>
            )}
            onImporte={() => {
              disciplines.recharger();
              types.recharger();
            }}
          />
        </div>
      }
    >
      <MessageErreur message={disciplines.erreur} />

      {catalogue.length === 0 && (
        <EtatVide message="Créer d’abord des types de série : une discipline les enchaîne." />
      )}

      {edite === 'nouveau' && (
        <FormulaireDiscipline
          discipline={null}
          catalogue={catalogue}
          onTermine={() => {
            setEdite(null);
            disciplines.recharger();
          }}
          onAnnule={() => setEdite(null)}
        />
      )}

      {disciplines.donnees?.length === 0 ? (
        <EtatVide message="Aucune discipline enregistrée." />
      ) : (
        disciplines.donnees?.map((discipline) =>
          // Le formulaire prend la place de la discipline qu'il modifie : ce qui la précède ne
          // bouge pas, et on n'a pas à remonter la page pour trouver les champs.
          enEdition?.id === discipline.id ? (
            <FormulaireDiscipline
              key={discipline.id}
              discipline={discipline}
              catalogue={catalogue}
              onTermine={() => {
                setEdite(null);
                disciplines.recharger();
              }}
              onAnnule={() => setEdite(null)}
            />
          ) : (
            <Carte key={discipline.id}>
              <div className="entete-serie">
                <h3>{discipline.nom}</h3>
                <div className="colonne-actions">
                  <button type="button" onClick={() => setEdite(discipline)}>
                    Modifier
                  </button>
                  <BoutonSuppression
                    libelle={`la discipline « ${discipline.nom} »`}
                    chargerImpact={() => api.disciplines.impact(discipline.id)}
                    supprimer={() => api.disciplines.supprimer(discipline.id)}
                    onSupprime={disciplines.recharger}
                  />
                </div>
              </div>
              <ResumeDiscipline discipline={discipline} />
            </Carte>
          ),
        )
      )}
    </Page>
  );
}

/** Reconstitue les tranches à partir des phases portées série par série. */
function phasesExistantes(discipline: DisciplineComplete | null): PhaseCreation[] {
  if (!discipline) return [];
  const tranches: PhaseCreation[] = [];

  for (const { phase } of discipline.typesSerie) {
    if (!phase) continue;
    const derniere = tranches.at(-1);
    if (derniere && derniere.nom === phase.nom) derniere.nbSeries += 1;
    else tranches.push({ nom: phase.nom, nbSeries: 1 });
  }
  return tranches;
}

/**
 * Découpage en phases, exprimé en tranches consécutives (§9).
 * Cette forme rend impossible un chevauchement ou un trou, qu'une phase déclarée série par série
 * autoriserait.
 */
function EditeurPhases({
  phases,
  onChange,
  nbSeries,
  couvert,
}: {
  phases: PhaseCreation[];
  onChange: (phases: PhaseCreation[]) => void;
  nbSeries: number;
  couvert: number;
}) {
  function modifier(index: number, champs: Partial<PhaseCreation>) {
    onChange(phases.map((phase, i) => (i === index ? { ...phase, ...champs } : phase)));
  }

  return (
    <div className="champ">
      Phases
      <span className="aide">
        Regroupement de séries consécutives — « précision » puis « vitesse ». Donne des sous-totaux
        à la saisie et au classement du match. Laisser vide pour ne pas découper.
      </span>
      <ol className="enchainement">
        {phases.map((phase, index) => (
          <li key={index}>
            <span className="rang">{index + 1}</span>
            <input
              type="text"
              value={phase.nom}
              placeholder="Nom de la phase"
              onChange={(e) => modifier(index, { nom: e.target.value })}
            />
            <input
              type="number"
              min={1}
              max={100}
              value={phase.nbSeries}
              onChange={(e) => modifier(index, { nbSeries: Math.max(1, Number(e.target.value)) })}
            />
            <span className="secondaire">séries</span>
            <button
              type="button"
              className="retirer"
              onClick={() => onChange(phases.filter((_, i) => i !== index))}
              aria-label={`Retirer la phase ${index + 1}`}
            >
              ×
            </button>
          </li>
        ))}
      </ol>
      <div className="repetition">
        <button
          type="button"
          onClick={() =>
            onChange([
              ...phases,
              { nom: `Phase ${phases.length + 1}`, nbSeries: Math.max(1, nbSeries - couvert) },
            ])
          }
        >
          Ajouter une phase
        </button>
        {phases.length > 0 && (
          <span className={couvert === nbSeries ? 'secondaire' : 'message-erreur'}>
            {couvert} série{couvert > 1 ? 's' : ''} couverte{couvert > 1 ? 's' : ''} sur {nbSeries}
          </span>
        )}
      </div>
    </div>
  );
}

function ResumeDiscipline({ discipline }: { discipline: DisciplineComplete }) {
  const total = discipline.typesSerie.reduce(
    (somme, { typeSerie }) =>
      somme + pointsMaximum(typeSerie.scoringConfig, typeSerie.nbCoupsRetenus ?? typeSerie.nbCoups),
    0,
  );
  const coups = discipline.typesSerie.reduce(
    (somme, { typeSerie }) => somme + typeSerie.nbCoups,
    0,
  );

  return (
    <>
      <ol className="enchainement">
        {discipline.typesSerie.map(({ ordre, typeSerie, phase, apparieSuivante }, index) => (
          <li key={ordre}>
            <span className="rang">{ordre}</span> {typeSerie.nom}
            <span className="secondaire"> · {typeSerie.nbCoups} coups</span>
            {phase && <span className="etiquette-phase">{phase.nom}</span>}
            {apparieSuivante && index < discipline.typesSerie.length - 1 && (
              <span className="secondaire">· saisie avec la suivante</span>
            )}
          </li>
        ))}
      </ol>
      <p className="secondaire">
        {discipline.typesSerie.length} série{discipline.typesSerie.length > 1 ? 's' : ''} · {coups}{' '}
        coups · maximum {total} points
      </p>
    </>
  );
}

function FormulaireDiscipline({
  discipline,
  catalogue,
  onTermine,
  onAnnule,
}: {
  discipline: DisciplineComplete | null;
  catalogue: TypeSerie[];
  onTermine: () => void;
  onAnnule: () => void;
}) {
  const [nom, setNom] = useState(discipline?.nom ?? '');
  const [selection, setSelection] = useState<number[]>(
    discipline?.typesSerie.map((t) => t.typeSerie.id) ?? [],
  );
  const [phases, setPhases] = useState<PhaseCreation[]>(() => phasesExistantes(discipline));
  // Parallèle à `selection` : un drapeau par position de l'enchaînement. Les deux tableaux se
  // manipulent toujours ensemble, sans quoi les appariements glisseraient d'une série à l'autre.
  const [apparies, setApparies] = useState<boolean[]>(
    () => discipline?.typesSerie.map((t) => t.apparieSuivante) ?? [],
  );
  const [repetitions, setRepetitions] = useState(1);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  const couvert = phases.reduce((somme, p) => somme + p.nbSeries, 0);
  const decoupageValide = phases.length === 0 || couvert === selection.length;

  async function enregistrer(evenement: FormEvent) {
    evenement.preventDefault();
    if (selection.length === 0) {
      setErreur('Une discipline enchaîne au moins un type de série.');
      return;
    }
    if (!decoupageValide) {
      setErreur(
        `Les phases couvrent ${couvert} série(s) pour un enchaînement qui en compte ${selection.length}.`,
      );
      return;
    }
    setEnCours(true);
    setErreur(null);
    try {
      const appariements = selection
        .map((_, index) => index + 1)
        .filter((ordre) => apparies[ordre - 1]);
      const payload = {
        nom,
        typesSerieIds: selection,
        ...(phases.length > 0 ? { phases } : {}),
        ...(appariements.length > 0 ? { appariements } : {}),
      };
      if (discipline) await api.disciplines.modifier(discipline.id, payload);
      else await api.disciplines.creer(payload);
      onTermine();
    } catch (e: unknown) {
      setErreur(messageDErreur(e));
    } finally {
      setEnCours(false);
    }
  }

  /** Cas courant : six séries identiques de dix coups. Éviter six clics. */
  function repeterDernier() {
    const dernier = selection.at(-1);
    if (dernier === undefined) return;
    setSelection([...selection, ...Array.from({ length: repetitions }, () => dernier)]);
    setApparies([...apparies, ...Array.from({ length: repetitions }, () => false)]);
  }

  function retirerSerie(index: number) {
    setSelection(selection.filter((_, i) => i !== index));
    setApparies(apparies.filter((_, i) => i !== index));
  }

  function marquerApparie(index: number, coche: boolean) {
    setApparies(
      Array.from({ length: selection.length }, (_, i) =>
        i === index ? coche : (apparies[i] ?? false),
      ),
    );
  }

  /** Le sélecteur ajoute et retire librement : les drapeaux suivent la nouvelle longueur. */
  function choisirTypes(valeurs: number[]) {
    setSelection(valeurs);
    setApparies(Array.from({ length: valeurs.length }, (_, i) => apparies[i] ?? false));
  }

  return (
    <Carte titre={discipline ? `Modifier « ${discipline.nom} »` : 'Nouvelle discipline'}>
      <form onSubmit={(e) => void enregistrer(e)}>
        <ChampTexte libelle="Nom" valeur={nom} onChange={setNom} requis />

        <ChampSelectionMultiple
          libelle="Enchaînement des types de série"
          valeurs={selection}
          ordonne
          options={catalogue.map((t) => ({
            valeur: t.id,
            libelle: `${t.nom} (${t.nbCoups} coups)`,
          }))}
          onChange={choisirTypes}
          aide="L’ordre des clics est l’ordre de tir. Cliquer à nouveau retire le type de série."
        />

        {selection.length > 0 && (
          <div className="repetition">
            <button type="button" onClick={repeterDernier}>
              Répéter la dernière série
            </button>
            <input
              type="number"
              min={1}
              max={20}
              value={repetitions}
              onChange={(e) => setRepetitions(Math.max(1, Number(e.target.value)))}
            />
            <span className="secondaire">fois</span>
          </div>
        )}

        <ol className="enchainement">
          {selection.map((id, index) => {
            const type = catalogue.find((t) => t.id === id);
            return (
              <li key={`${id}-${index}`}>
                <span className="rang">{index + 1}</span> {type?.nom ?? `Type ${id}`}
                {/* La dernière série n'a pas de suivante : rien à apparier. */}
                {index < selection.length - 1 && (
                  <label className="apparie">
                    <input
                      type="checkbox"
                      checked={apparies[index] ?? false}
                      onChange={(e) => marquerApparie(index, e.target.checked)}
                    />
                    saisie avec la suivante
                  </label>
                )}
                <button
                  type="button"
                  className="retirer"
                  onClick={() => retirerSerie(index)}
                  aria-label={`Retirer la série ${index + 1}`}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ol>
        {selection.length > 1 && (
          <span className="aide">
            Deux séries cochées ensemble se saisissent d’un seul geste sur le téléphone : une seule
            pastille, les coups des deux séries à la suite. Chaque série reste comptée pour
            elle-même.
          </span>
        )}

        <EditeurPhases
          phases={phases}
          onChange={setPhases}
          nbSeries={selection.length}
          couvert={couvert}
        />

        {discipline && (
          <p className="avertissement">
            Modifier l’enchaînement ou le découpage ne touche pas aux engagements déjà créés : ils
            gardent la structure générée à leur création.
          </p>
        )}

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
