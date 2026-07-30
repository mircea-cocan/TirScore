import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { surveillerReconnexion } from './api/file-attente.js';
import './styles.css';

const racine = document.getElementById('racine');
if (!racine) throw new Error('Élément #racine absent de index.html');

// Rejeu des séries restées en attente dès que le réseau revient (§6.3).
surveillerReconnexion();

createRoot(racine).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
