import { pointsMaximum, type DisciplineComplete, type TypeSerie } from '@tirscore/shared';
import { useState, type FormEvent } from 'react';
import { api } from '../api/client.js';
import { BoutonSuppression } from '../composants/BoutonSuppression.js';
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

  return (
    <Page
      titre="Disciplines"
      description="La catégorie de tir dans laquelle on est classé, définie par sa suite de séries."
      action={
        <button type="button" onClick={() => setEdite('nouveau')} disabled={catalogue.length === 0}>
          Nouvelle discipline
        </button>
      }
    >
      <MessageErreur message={disciplines.erreur} />

      {catalogue.length === 0 && (
        <EtatVide message="Créer d’abord des types de série : une discipline les enchaîne." />
      )}

      {edite && (
        <FormulaireDiscipline
          discipline={edite === 'nouveau' ? null : edite}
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
        disciplines.donnees?.map((discipline) => (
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
        ))
      )}
    </Page>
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
        {discipline.typesSerie.map(({ ordre, typeSerie }) => (
          <li key={ordre}>
            <span className="rang">{ordre}</span> {typeSerie.nom}
            <span className="secondaire"> · {typeSerie.nbCoups} coups</span>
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
  const [repetitions, setRepetitions] = useState(1);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  async function enregistrer(evenement: FormEvent) {
    evenement.preventDefault();
    if (selection.length === 0) {
      setErreur('Une discipline enchaîne au moins un type de série.');
      return;
    }
    setEnCours(true);
    setErreur(null);
    try {
      const payload = { nom, typesSerieIds: selection };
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
          onChange={setSelection}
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
                <button
                  type="button"
                  className="retirer"
                  onClick={() => setSelection(selection.filter((_, i) => i !== index))}
                  aria-label={`Retirer la série ${index + 1}`}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ol>

        {discipline && (
          <p className="avertissement">
            Modifier l’enchaînement ne touche pas aux engagements déjà créés : ils gardent la
            structure générée à leur création.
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
