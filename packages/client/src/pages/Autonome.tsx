import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { MessageErreur } from '../composants/Formulaire.js';
import { Carte, Page } from '../composants/Page.js';
import { TransfertDirect } from '../composants/TransfertDirect.js';
import { useMode } from '../contexte/Mode.js';
import { restaurerSauvegarde, telechargerSauvegarde } from '../local/sauvegarde.js';
import { messageDErreur } from '../hooks/useChargement.js';

/**
 * Appareil autonome : choix du mode.
 *
 * Le mode est le réglage le plus lourd de conséquences de toute l'application — il décide *où* va
 * la saisie. L'écran l'énonce donc en clair, et chaque bascule est confirmée.
 */
export function Autonome() {
  const { mode, session, origine, basculer, rechargerApresEnregistrement } = useMode();
  const autonome = mode === 'autonome';
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  const champFichier = useRef<HTMLInputElement>(null);

  async function sauvegarder() {
    if (!session) return;
    setErreur(null);
    try {
      await telechargerSauvegarde(session);
    } catch (e: unknown) {
      setErreur(messageDErreur(e));
    }
  }

  async function restaurer(fichier: File) {
    if (
      !window.confirm(
        `Restaurer « ${fichier.name} » ?\n\nLa base actuelle de l’appareil sera remplacée. Elle restera accessible comme enregistrement de secours, mais tout ce qui a été saisi depuis la sauvegarde sera hors de portée.`,
      )
    ) {
      if (champFichier.current) champFichier.current.value = '';
      return;
    }

    setEnCours(true);
    setErreur(null);
    try {
      // Ordre impératif. La session en mémoire porte la base d'*avant* la restauration : si elle
      // s'enregistrait encore — ne serait-ce que par le repli sur `pagehide`, au rechargement —,
      // elle écraserait la sauvegarde qu'on vient de déposer. On y renonce d'abord, on restaure
      // ensuite. C'est le seul endroit où l'on recharge sans enregistrer, et c'est délibéré.
      session?.abandonner();
      await restaurerSauvegarde(fichier);
      window.location.reload();
    } catch (e: unknown) {
      setErreur(messageDErreur(e));
      setEnCours(false);
      if (champFichier.current) champFichier.current.value = '';
    }
  }

  const confirmer = (vers: 'club' | 'autonome') => {
    const question = autonome
      ? 'Repasser en mode club ?\n\nLes matchs saisis sur cet appareil resteront dans sa base, mais ne seront plus visibles tant que le mode autonome n’est pas rétabli. Les transférer avant, si ce n’est pas déjà fait.'
      : 'Passer en mode autonome ?\n\nCet appareil travaillera sur sa propre base, sans aucun échange avec le serveur du club. Rien de ce qui sera saisi n’arrivera au club avant un transfert explicite.';
    if (window.confirm(question)) basculer(vers);
  };

  return (
    <Page
      titre="Appareil autonome"
      description="Tenir un match entier sur cet appareil, sans serveur, puis reverser les résultats au club."
    >
      <Carte titre="Mode de fonctionnement">
        <p className={autonome ? 'apercu applique' : 'apercu'}>
          {autonome
            ? 'Autonome — tout se passe sur cet appareil. Aucun appel n’est fait au serveur du club.'
            : 'Club — les matchs se lisent et s’écrivent sur le serveur du club.'}
        </p>

        {autonome && origine === 'precedent' && (
          <p className="avertissement">
            La base a été reprise sur son enregistrement de secours : le dernier enregistrement
            était illisible. Vérifier les dernières séries saisies avant de continuer.
          </p>
        )}

        <div className="actions">
          {autonome ? (
            <button type="button" className="bouton" onClick={() => confirmer('club')}>
              Repasser en mode club
            </button>
          ) : (
            <button
              type="button"
              className="bouton principal"
              onClick={() => confirmer('autonome')}
            >
              Passer en mode autonome
            </button>
          )}
        </div>

        <p className="aide">
          Le mode est mémorisé sur cet appareil et ne change jamais tout seul — même en perdant le
          réseau. C’est voulu : on doit toujours savoir où part ce qu’on saisit.
        </p>
      </Carte>

      {/* Le transfert écrit dans la base en mémoire : recharger sans enregistrer d'abord
          emporterait tout l'import avec la page. */}
      {autonome && <TransfertDirect onImporte={() => void rechargerApresEnregistrement()} />}

      {autonome && (
        <Carte titre="Sauvegarde de l’appareil">
          <p className="secondaire">
            Copie complète de la base locale, dans un fichier. À faire à chaque pause : elle protège
            de ce que le transfert au club ne couvre pas — un cache vidé, un appareil perdu.
          </p>

          <MessageErreur message={erreur} />

          <div className="actions">
            <button type="button" onClick={() => void sauvegarder()} disabled={enCours}>
              Télécharger la sauvegarde
            </button>
          </div>

          <label className="champ">
            Restaurer une sauvegarde
            <input
              ref={champFichier}
              type="file"
              accept=".sqlite,application/vnd.sqlite3,application/octet-stream"
              disabled={enCours}
              onChange={(e) => {
                const fichier = e.target.files?.[0];
                if (fichier) void restaurer(fichier);
              }}
            />
            <span className="aide">
              Le fichier est vérifié avant d’être adopté, et la base remplacée reste disponible
              comme enregistrement de secours.
            </span>
          </label>
        </Carte>
      )}

      <Carte titre="Comment s’en servir">
        <ol className="aide">
          <li>
            Au club, préparer le référentiel et, si possible, la compétition — puis l’emporter
            depuis <Link to="/configuration/competitions">Compétitions</Link>.
          </li>
          <li>
            Passer en mode autonome. Tout est alors modifiable sur l’appareil : tireurs, clubs,
            stands, disciplines, matchs.
          </li>
          <li>Tirer le match, saisir les séries. Rien n’a besoin du réseau.</li>
          <li>
            De retour au club, réimporter la compétition depuis{' '}
            <Link to="/configuration/competitions">Compétitions</Link>, puis repasser en mode club.
          </li>
        </ol>
        <p className="aide">
          Les documents d’échange désignent tout par nom et par licence, jamais par identifiant : un
          tireur créé sur l’appareil se retrouve au club sans doublon, et les totaux y sont
          recalculés depuis les coups.
        </p>
      </Carte>
    </Page>
  );
}
