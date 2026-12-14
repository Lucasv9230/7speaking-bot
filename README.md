# 7Speaking AI — Assistant & Automatisation Gemini

Extension Chrome (**Manifest V3**) exécutée dans le contexte de la page (`MAIN` world) sur `user.7speaking.com` pour assister et automatiser la navigation sur les leçons, quiz et tests avec l'API **Gemini** (`gemini-3.5-flash-lite`), accompagnée d'un panneau de contrôle flottant déplaçable et réductible.

---

## Fonctionnalités

* **Navigation & enchaînement automatique (`Auto : ON / OFF`)** :
  * Redirige vers `https://user.7speaking.com/workshop/news-based-lessons/news-lessons` et sélectionne une leçon ou un test au hasard.
  * Détecte la fin d'un test ou d'un quiz pour enchaîner vers le module suivant.
* **Pause lecture / vidéo & analyse contextuelle** :
  * Attend une durée configurable avant le lancement du test lorsqu'un texte ou une vidéo est détecté (avec barre de progression).
  * Capture le texte / la transcription de la leçon dans `sessionStorage`, l'analyse avec Gemini et réutilise ce contexte pour améliorer les réponses aux questions.
* **Mode lent réglable (`Lent : ON / OFF`)** :
  * Applique une pause aléatoire comprise entre une durée minimum et une durée maximum configurables entre deux itérations.
* **Réponses assistées par Gemini** :
  * Gère les choix multiples et les champs de saisie texte contrôlés par React (en tenant compte des indices affichés).
  * Réessaie automatiquement en cas de surcharge temporaire de l'API (`503` / `429`).
* **Panneau de contrôle flottant (`7Speaking AI`)** :
  * Déplaçable par glisser-déposer, réductible (`—` / `+`), avec indicateur d'état, barre de progression et accès rapide aux réglages de temps et à la clé API.

---

## Installation dans Chrome

1. Téléchargez ou clonez ce dépôt sur votre ordinateur.
2. Ouvrez `chrome://extensions` dans Chrome (ou `edge://extensions` dans Edge).
3. Activez le **Mode développeur**.
4. Cliquez sur **Charger l'extension non empaquetée** et sélectionnez le dossier du projet.
5. Ouvrez `https://user.7speaking.com/` et configurez votre clé Gemini via le bouton **🔑 Clé !** si nécessaire.

---

## Configuration de la clé API Gemini

Créez votre clé dans [Google AI Studio](https://aistudio.google.com/apikey), puis saisissez-la via le bouton **🔑 Clé !** du panneau. Elle est enregistrée dans le stockage du navigateur (`chrome.storage.local` / `localStorage`).

### Clé API par défaut dans le code (optionnel)

Vous pouvez également définir une valeur par défaut dans `content.js` au niveau de `DEFAULT_API_KEY` :

```javascript
const API_KEY_STORAGE_KEY = 'geminiApiKey';
const MODEL_STORAGE_KEY = 'geminiModel';
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_API_KEY = '';
