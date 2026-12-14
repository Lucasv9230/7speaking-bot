# 7Speaking Bot + Gemini

Extension Chrome Manifest V3 qui récupère les questions affichées sur 7Speaking et demande une proposition de réponse à l’API Gemini. Elle ajoute un panneau de contrôle sur le site.

## Installation dans Chrome

1. Téléchargez ou clonez ce dépôt sur votre ordinateur.
2. Ouvrez `chrome://extensions` dans Chrome.
3. Activez le **mode développeur**.
4. Cliquez sur **Charger l’extension non empaquetée** et sélectionnez le dossier du projet.
5. Ouvrez une page sur `user.7speaking.com`, puis configurez votre clé Gemini avec le bouton **Clé !** du panneau.

## Clé API Gemini

Créez votre propre clé dans [Google AI Studio](https://aistudio.google.com/apikey), puis saisissez-la dans le panneau de l’extension. La clé est enregistrée dans le stockage local du navigateur et n’est pas incluse dans ce dépôt.

Ne publiez jamais une clé API dans le code ou sur GitHub. Une clé utilisée dans une publication doit être révoquée et remplacée depuis le service qui l’a émise. L’API Gemini peut entraîner des quotas ou des frais selon votre compte.

## Publier sur GitHub

1. Créez un nouveau dépôt sur [GitHub](https://github.com/new). Ne cochez pas l’ajout automatique d’un README, puisque ce dépôt en contient déjà un.
2. Dans le dossier du projet, ouvrez un terminal et exécutez les commandes suivantes en remplaçant l’adresse par celle de votre dépôt :

   ```sh
   git add .
   git commit -m "Préparer l’extension pour GitHub"
   git branch -M main
   git remote add origin https://github.com/VOTRE-NOM/7speaking-bot.git
   git push -u origin main
   ```

## Fichiers

- `manifest.json` : configuration de l’extension Chrome.
- `content.js` : panneau de contrôle et automatisation de l’extension.
