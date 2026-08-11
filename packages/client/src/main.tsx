import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App.js';
import { surveillerReconnexion } from './api/file-attente.js';
import { FournisseurCompetitionActive } from './contexte/CompetitionActive.js';
import { FournisseurMode } from './contexte/Mode.js';
import './styles.css';

const racine = document.getElementById('racine');
if (!racine) throw new Error('Élément #racine absent de index.html');

// Rejeu des séries restées en attente dès que le réseau revient (§6.3).
surveillerReconnexion();

createRoot(racine).render(
  <StrictMode>
    {/* Le serveur renvoie index.html sur toute route hors /api : le routage vit côté client. */}
    <BrowserRouter>
      {/* Le mode décide du transport : il doit être arrêté avant qu'un écran n'appelle l'API,
          d'où sa place au-dessus de la compétition active. */}
      <FournisseurMode>
        <FournisseurCompetitionActive>
          <App />
        </FournisseurCompetitionActive>
      </FournisseurMode>
    </BrowserRouter>
  </StrictMode>,
);
