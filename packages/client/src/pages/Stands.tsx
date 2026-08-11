import { useState, type FormEvent } from 'react';
import { api, type Stand } from '../api/client.js';
import { BoutonSuppression } from '../composants/BoutonSuppression.js';
import { ImportExport, ResumeBilan } from '../composants/ImportExport.js';
import { BarreActions, ChampNombre, ChampTexte, MessageErreur } from '../composants/Formulaire.js';
import { Carte, Chargement, EtatVide, Page } from '../composants/Page.js';
import { messageDErreur, useChargement } from '../hooks/useChargement.js';

/**
 * Stands et postes. La capacité d'un match est le nombre de postes de son stand : réduire ce
 * nombre supprime les engagements qui occupaient les postes retirés.
 */
export function Stands() {
  const { donnees, chargement, erreur, recharger } = useChargement(() => api.stands.lister());
  const [edite, setEdite] = useState<Stand | 'nouveau' | null>(null);

  if (chargement && !donnees) return <Chargement />;

  return (
    <Page
      titre="Stands"
      description="Le pas de tir physique du club et ses postes numérotés."
      action={
        <div className="colonne-actions">
          <button type="button" className="principal" onClick={() => setEdite('nouveau')}>
            Nouveau stand
          </button>
          <ImportExport
            sujet="stands"
            exporter={() => api.echange.exporterStands()}
            importer={(doc, mode, apercu) => api.echange.importerStands(doc, mode, apercu)}
            resume={(rapport) => (
              <>
                <ResumeBilan titre="Stands" bilan={rapport.stands} />
                {rapport.postesSupprimes > 0 && (
                  <p className="avertissement">
                    <strong>{rapport.postesSupprimes}</strong> poste(s) seraient supprimés
                    {rapport.engagementsSupprimes > 0 && (
                      <>
                        , emportant <strong>{rapport.engagementsSupprimes}</strong> engagement(s) et
                        leurs coups
                      </>
                    )}
                    .
                  </p>
                )}
              </>
            )}
            onImporte={recharger}
          />
        </div>
      }
    >
      <MessageErreur message={erreur} />

      {edite && (
        <FormulaireStand
          stand={edite === 'nouveau' ? null : edite}
          onTermine={() => {
            setEdite(null);
            recharger();
          }}
          onAnnule={() => setEdite(null)}
        />
      )}

      {donnees?.length === 0 ? (
        <EtatVide message="Aucun stand enregistré." />
      ) : (
        donnees?.map((stand) => (
          <Carte key={stand.id}>
            <div className="entete-serie">
              <h3>
                {stand.nom} <span className="secondaire">· {stand.distance} m</span>
              </h3>
              <div className="colonne-actions">
                <button type="button" onClick={() => setEdite(stand)}>
                  Modifier
                </button>
                <BoutonSuppression
                  libelle={`le stand « ${stand.nom} »`}
                  chargerImpact={() => api.stands.impact(stand.id)}
                  supprimer={() => api.stands.supprimer(stand.id)}
                  onSupprime={recharger}
                />
              </div>
            </div>

            <p className="secondaire">
              {stand.postes.length} poste{stand.postes.length > 1 ? 's' : ''}
            </p>
            <ul className="postes">
              {stand.postes.map((poste) => (
                <li key={poste.id} className="poste">
                  {poste.numero}
                </li>
              ))}
            </ul>
          </Carte>
        ))
      )}
    </Page>
  );
}

function FormulaireStand({
  stand,
  onTermine,
  onAnnule,
}: {
  stand: Stand | null;
  onTermine: () => void;
  onAnnule: () => void;
}) {
  const [nom, setNom] = useState(stand?.nom ?? '');
  const [distance, setDistance] = useState<number | null>(stand?.distance ?? 10);
  const [nbPostes, setNbPostes] = useState<number | null>(stand?.postes.length ?? 10);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  const postesActuels = stand?.postes.length ?? 0;
  const reduit = stand !== null && nbPostes !== null && nbPostes < postesActuels;

  async function enregistrer(evenement: FormEvent) {
    evenement.preventDefault();
    if (distance === null || nbPostes === null) return;
    setEnCours(true);
    setErreur(null);
    try {
      if (stand) {
        await api.stands.modifier(stand.id, { nom, distance });
        if (nbPostes !== postesActuels) await api.stands.redimensionner(stand.id, nbPostes);
      } else {
        await api.stands.creer({ nom, distance, nbPostes });
      }
      onTermine();
    } catch (e: unknown) {
      setErreur(messageDErreur(e));
    } finally {
      setEnCours(false);
    }
  }

  return (
    <Carte titre={stand ? `Modifier « ${stand.nom} »` : 'Nouveau stand'}>
      <form onSubmit={(e) => void enregistrer(e)}>
        <div className="grille-champs">
          <ChampTexte libelle="Nom" valeur={nom} onChange={setNom} requis />
          <ChampNombre
            libelle="Distance (m)"
            valeur={distance}
            onChange={setDistance}
            min={1}
            requis
          />
          <ChampNombre
            libelle="Nombre de postes"
            valeur={nbPostes}
            onChange={setNbPostes}
            min={0}
            max={200}
            requis
            aide="Postes numérotés de 1 à N"
          />
        </div>

        {reduit && (
          <p className="avertissement">
            Passer de {postesActuels} à {nbPostes} postes supprimera les postes {nbPostes! + 1} à{' '}
            {postesActuels}, <strong>ainsi que les engagements qui les occupaient</strong> et leurs
            coups.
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
