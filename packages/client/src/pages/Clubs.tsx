import { useState } from 'react';
import { api, type Club } from '../api/client.js';
import { BoutonSuppression } from '../composants/BoutonSuppression.js';
import { EchangeTireurs } from '../composants/ImportExport.js';
import { BarreActions, ChampTexte, MessageErreur } from '../composants/Formulaire.js';
import { Carte, Chargement, EtatVide, Page } from '../composants/Page.js';
import { messageDErreur, useChargement } from '../hooks/useChargement.js';

/** Clubs : le club reste une entité à part entière, même en mono-club (§1 de la conception). */
export function Clubs() {
  const { donnees, chargement, erreur, recharger } = useChargement(() => api.clubs.lister());
  const [edite, setEdite] = useState<Club | 'nouveau' | null>(null);

  if (chargement && !donnees) return <Chargement />;

  return (
    <Page
      titre="Clubs"
      description="Le club d’appartenance des tireurs, y compris les invités des compétitions ouvertes."
      action={
        <div className="colonne-actions">
          <button type="button" className="principal" onClick={() => setEdite('nouveau')}>
            Nouveau club
          </button>
          {/* Même document que l'écran Tireurs : les clubs n'y voyagent pas seuls. */}
          <EchangeTireurs onImporte={recharger} />
        </div>
      }
    >
      <MessageErreur message={erreur} />

      {edite && (
        <FormulaireClub
          club={edite === 'nouveau' ? null : edite}
          onTermine={() => {
            setEdite(null);
            recharger();
          }}
          onAnnule={() => setEdite(null)}
        />
      )}

      {donnees?.length === 0 ? (
        <EtatVide message="Aucun club enregistré." />
      ) : (
        <Carte>
          <table className="tableau">
            <thead>
              <tr>
                <th>Nom</th>
                <th>Affiliation</th>
                <th className="colonne-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {donnees?.map((club) => (
                <tr key={club.id}>
                  <td>{club.nom}</td>
                  <td>{club.affiliation ?? '—'}</td>
                  <td className="colonne-actions">
                    <button type="button" onClick={() => setEdite(club)}>
                      Modifier
                    </button>
                    <BoutonSuppression
                      libelle={`le club « ${club.nom} »`}
                      chargerImpact={() => api.clubs.impact(club.id)}
                      supprimer={() => api.clubs.supprimer(club.id)}
                      onSupprime={recharger}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Carte>
      )}
    </Page>
  );
}

function FormulaireClub({
  club,
  onTermine,
  onAnnule,
}: {
  club: Club | null;
  onTermine: () => void;
  onAnnule: () => void;
}) {
  const [nom, setNom] = useState(club?.nom ?? '');
  const [affiliation, setAffiliation] = useState(club?.affiliation ?? '');
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  async function enregistrer(evenement: React.FormEvent) {
    evenement.preventDefault();
    setEnCours(true);
    setErreur(null);
    try {
      const payload = { nom, affiliation: affiliation.trim() === '' ? null : affiliation };
      if (club) await api.clubs.modifier(club.id, payload);
      else await api.clubs.creer(payload);
      onTermine();
    } catch (e: unknown) {
      setErreur(messageDErreur(e));
    } finally {
      setEnCours(false);
    }
  }

  return (
    <Carte titre={club ? `Modifier « ${club.nom} »` : 'Nouveau club'}>
      <form onSubmit={(e) => void enregistrer(e)}>
        <ChampTexte libelle="Nom" valeur={nom} onChange={setNom} requis />
        <ChampTexte
          libelle="N° d’affiliation FFTir"
          valeur={affiliation}
          onChange={setAffiliation}
          aide="Facultatif"
        />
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
