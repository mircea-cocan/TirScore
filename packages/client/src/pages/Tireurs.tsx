import { trancheAge, type Sexe } from '@tirscore/shared';
import { useState, type FormEvent } from 'react';
import { api, type Tireur } from '../api/client.js';
import { BoutonSuppression } from '../composants/BoutonSuppression.js';
import { EchangeTireurs } from '../composants/ImportExport.js';
import {
  BarreActions,
  ChampNombre,
  ChampSelection,
  ChampTexte,
  MessageErreur,
} from '../composants/Formulaire.js';
import { Carte, Chargement, EtatVide, Page } from '../composants/Page.js';
import { messageDErreur, useChargement } from '../hooks/useChargement.js';

const ANNEE_COURANTE = new Date().getFullYear();

/**
 * Tireurs, identifiés par leur licence.
 * La catégorie affichée est **dérivée** de l'année de naissance : elle n'est jamais stockée (§4.2).
 */
export function Tireurs() {
  const tireurs = useChargement(() => api.tireurs.lister());
  const clubs = useChargement(() => api.clubs.lister());
  const [edite, setEdite] = useState<Tireur | 'nouveau' | null>(null);
  const [filtre, setFiltre] = useState('');

  if (tireurs.chargement && !tireurs.donnees) return <Chargement />;

  const listeClubs = clubs.donnees ?? [];
  // Le tireur en cours de modification, s'il y en a un : c'est sa ligne que le formulaire remplace.
  // La création n'a aucune ligne à prendre et reste en tête.
  const enEdition = edite !== null && edite !== 'nouveau' ? edite : null;
  const recherche = filtre.trim().toLowerCase();
  const visibles = (tireurs.donnees ?? []).filter(
    (t) =>
      // Le tireur qu'on modifie reste visible quoi qu'on tape : le formulaire ayant pris sa ligne,
      // le filtrer emporterait la saisie en cours sans rien dire.
      t.id === enEdition?.id ||
      (recherche === ''
        ? true
        : `${t.nom} ${t.prenom} ${t.licence}`.toLowerCase().includes(recherche)),
  );

  return (
    <Page
      titre="Tireurs"
      description={`Catégories d’âge calculées pour l’année ${ANNEE_COURANTE}.`}
      action={
        <div className="colonne-actions">
          <button
            type="button"
            className="principal"
            onClick={() => setEdite('nouveau')}
            disabled={listeClubs.length === 0}
          >
            Nouveau tireur
          </button>
          <EchangeTireurs
            onImporte={() => {
              tireurs.recharger();
              clubs.recharger();
            }}
          />
        </div>
      }
    >
      <MessageErreur message={tireurs.erreur} />

      {listeClubs.length === 0 && (
        <EtatVide message="Créer d’abord un club : un tireur y est rattaché." />
      )}

      {edite === 'nouveau' && (
        <FormulaireTireur
          tireur={null}
          clubs={listeClubs}
          onTermine={() => {
            setEdite(null);
            tireurs.recharger();
          }}
          onAnnule={() => setEdite(null)}
        />
      )}

      {tireurs.donnees && tireurs.donnees.length > 0 && (
        <Carte>
          <ChampTexte
            libelle="Rechercher"
            valeur={filtre}
            onChange={setFiltre}
            placeholder="Nom, prénom ou licence"
          />
          <table className="tableau">
            <thead>
              <tr>
                <th>Licence</th>
                <th>Nom</th>
                <th>Club</th>
                <th>Catégorie</th>
                <th className="colonne-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((tireur) =>
                // Le formulaire remplace la ligne qu'il modifie, sur toute la largeur du tableau :
                // ce qui la précède ne bouge pas, et les champs s'ouvrent sous les yeux.
                enEdition?.id === tireur.id ? (
                  <tr key={tireur.id} className="ligne-edition">
                    <td colSpan={5}>
                      <FormulaireTireur
                        tireur={tireur}
                        clubs={listeClubs}
                        onTermine={() => {
                          setEdite(null);
                          tireurs.recharger();
                        }}
                        onAnnule={() => setEdite(null)}
                      />
                    </td>
                  </tr>
                ) : (
                  <tr key={tireur.id}>
                    <td>{tireur.licence}</td>
                    <td>
                      {tireur.nom} {tireur.prenom}
                    </td>
                    <td>{tireur.clubNom ?? '—'}</td>
                    <td>{categorieLisible(tireur)}</td>
                    <td className="colonne-actions">
                      <button type="button" onClick={() => setEdite(tireur)}>
                        Modifier
                      </button>
                      <BoutonSuppression
                        libelle={`le tireur ${tireur.nom} ${tireur.prenom}`}
                        chargerImpact={() => api.tireurs.impact(tireur.id)}
                        supprimer={() => api.tireurs.supprimer(tireur.id)}
                        onSupprime={tireurs.recharger}
                      />
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
          {visibles.length === 0 && <p className="secondaire">Aucun tireur ne correspond.</p>}
        </Carte>
      )}
    </Page>
  );
}

function categorieLisible(tireur: Tireur): string {
  try {
    const tranche = trancheAge(tireur.anneeNaissance, ANNEE_COURANTE);
    return `${tireur.sexe === 'F' ? 'Dame' : 'Homme'} ${tranche.libelle}`;
  } catch {
    return '—';
  }
}

/**
 * Partagé avec la feuille d'un match, qui l'ouvre pour créer un tireur sans quitter l'écran.
 * `onTermine` reçoit la ligne enregistrée : c'est ce qui permet à l'appelant d'enchaîner sur
 * l'engagement du tireur qu'il vient de créer.
 */
export function FormulaireTireur({
  tireur,
  clubs,
  onTermine,
  onAnnule,
}: {
  tireur: Tireur | null;
  clubs: Array<{ id: number; nom: string }>;
  onTermine: (enregistre: Tireur) => void;
  onAnnule: () => void;
}) {
  const [licence, setLicence] = useState(tireur?.licence ?? '');
  const [nom, setNom] = useState(tireur?.nom ?? '');
  const [prenom, setPrenom] = useState(tireur?.prenom ?? '');
  const [sexe, setSexe] = useState<Sexe>(tireur?.sexe ?? 'H');
  const [anneeNaissance, setAnneeNaissance] = useState<number | null>(
    tireur?.anneeNaissance ?? null,
  );
  const [clubId, setClubId] = useState<number>(tireur?.clubId ?? clubs[0]?.id ?? 0);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  async function enregistrer(evenement: FormEvent) {
    evenement.preventDefault();
    if (anneeNaissance === null) {
      setErreur('L’année de naissance est obligatoire.');
      return;
    }
    setEnCours(true);
    setErreur(null);
    try {
      const payload = { licence, nom, prenom, sexe, anneeNaissance, clubId };
      // Les deux routes renvoient la ligne enregistrée, identifiant compris.
      const enregistre = tireur
        ? await api.tireurs.modifier(tireur.id, payload)
        : await api.tireurs.creer(payload);
      onTermine(enregistre);
    } catch (e: unknown) {
      setErreur(messageDErreur(e));
    } finally {
      setEnCours(false);
    }
  }

  return (
    <Carte titre={tireur ? `Modifier ${tireur.nom} ${tireur.prenom}` : 'Nouveau tireur'}>
      <form onSubmit={(e) => void enregistrer(e)}>
        <div className="grille-champs">
          <ChampTexte
            libelle="N° de licence"
            valeur={licence}
            onChange={setLicence}
            requis
            aide="Identifiant métier du tireur, unique"
          />
          <ChampTexte libelle="Nom" valeur={nom} onChange={setNom} requis />
          <ChampTexte libelle="Prénom" valeur={prenom} onChange={setPrenom} requis />
          <ChampSelection
            libelle="Sexe"
            valeur={sexe}
            options={[
              { valeur: 'H' as Sexe, libelle: 'Homme' },
              { valeur: 'F' as Sexe, libelle: 'Dame' },
            ]}
            onChange={setSexe}
          />
          <ChampNombre
            libelle="Année de naissance"
            valeur={anneeNaissance}
            onChange={setAnneeNaissance}
            min={1900}
            max={ANNEE_COURANTE}
            requis
            aide="La catégorie d’âge en découle, elle n’est jamais stockée"
          />
          <ChampSelection
            libelle="Club"
            valeur={clubId}
            options={clubs.map((c) => ({ valeur: c.id, libelle: c.nom }))}
            onChange={setClubId}
          />
        </div>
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
