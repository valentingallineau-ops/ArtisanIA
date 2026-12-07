# ArtisanIA V7 — démarrer l'espace privé en local

Date : 3 décembre 2026  
Branche : `platform/v7-cloud-foundation`  
Statut : prototype local ; ne pas déployer cette interface ni l'API en production.

## 1. Ce qui est disponible

Le dossier `app-v7/` contient une première interface privée :
- connexion Better Auth ;
- création de l'espace entreprise après connexion ;
- sélection d'une entreprise si le compte en possède plusieurs ;
- tableau de bord et listes clients, prospects, chantiers, tâches, demandes, agenda, fournisseurs, factures et dépenses ;
- premières créations de clients, prospects, chantiers, tâches, événements et fournisseurs ;
- configuration des installations du widget, activation/désactivation et copie d'un snippet de test local.

Les données sont enregistrées dans la base D1 locale via l'API. Les origines de développement `localhost:8000` et `127.0.0.1:8000` sont autorisées pour servir l'interface avec Python. Cette interface n'est pas encore reliée aux données locales V1–V6 : aucune migration ni suppression de données n'est effectuée.

## 2. Préparer l'environnement (Windows)

Dans le dossier du dépôt :

```powershell
npm install
Copy-Item .dev.vars.example .dev.vars
```

Ouvre `.dev.vars` et remplace les valeurs d'exemple par deux secrets aléatoires d'au moins 32 caractères. Pour en générer avec Node.js :

```powershell
node -e "const c=require('crypto'); console.log('BETTER_AUTH_SECRET='+c.randomBytes(32).toString('hex')); console.log('LOCAL_MIGRATION_TOKEN='+c.randomBytes(32).toString('hex'))"
```

Pour le test local de création de compte, règle aussi :

```text
AUTH_TEST_MODE=true
```

Ne partage pas le fichier `.dev.vars` et ne le dépose jamais sur GitHub.

## 3. Démarrer l'API et l'interface

Dans un premier terminal PowerShell :

```powershell
npm run db:migrate:local
npx wrangler dev --config wrangler.auth-test.jsonc --local --ip 127.0.0.1 --port 8787
```

Dans un deuxième terminal, à la racine du dépôt :

```powershell
py -m http.server 4173
```

Ouvre ensuite :

`http://127.0.0.1:4173/app-v7/`

## 4. Créer un compte de test

Sur l'écran de connexion, le bouton « Créer un compte de test local » n'apparaît que sur `localhost` ou `127.0.0.1`.

1. Remplis le formulaire avec une adresse de test et un mot de passe.
2. Après l'envoi, regarde le terminal où tourne Wrangler.
3. Copie l'URL affichée après `AUTH_TEST_VERIFICATION` et ouvre-la dans le navigateur.
4. Reviens sur l'application et connecte-toi.
5. Crée ton espace entreprise lorsque l'écran de configuration le propose.

Cette boîte mail est simulée : aucun vrai email n'est envoyé. Le lien de vérification est visible uniquement dans le terminal local.

Le fichier `wrangler.auth-test.jsonc` autorise les inscriptions pour les tests locaux. **Ne l'utilise jamais pour un déploiement distant.** La configuration normale `wrangler.jsonc` garde les inscriptions désactivées.

## 5. Autres interfaces locales

- Site de présentation : `http://127.0.0.1:8000/site-v7/`.
- Console de plateforme : `http://127.0.0.1:8000/admin-v7/`. Elle refuse les comptes sans rôle plateforme ; l'attribution du rôle reste une opération réservée.

## 6. Limites actuelles

- Pas de récupération de mot de passe ni de véritable fournisseur d'email.
- Pas de déploiement Cloudflare, domaine, compte payant ou ressource distante configurés.
- Les modules et champs sont raccordés progressivement ; certains écrans sont encore en lecture seule.
- Pas de synchronisation avec les données locales V1–V6 tant que l'écran de prévisualisation et la procédure de migration non destructive ne sont pas terminés.
- Le site de présentation `site-v7/` et la console privée `admin-v7/` disposent d'un premier prototype local. Les deux restent séparés de la production.
- Les textes légaux, la politique de confidentialité et la conservation des données doivent être validés avant toute bêta réelle.

## 7. Règle de sécurité

Les données de ce test doivent être fictives. L'API vérifie les sessions et les adhésions côté serveur ; le navigateur ne peut pas choisir librement une entreprise à laquelle il n'appartient pas. La configuration locale de test ne doit jamais être utilisée comme configuration de production.


## Aperçu de migration

L'espace artisan comprend un écran Migration V1–V6 qui lit les sources locales en lecture seule et prépare une conversion déterministe. Aucun fichier de sauvegarde complet n'est envoyé à l'API pendant cette analyse ; les documents originaux V4 restent à traiter séparément.

Côté serveur, le cycle d'aperçu peut enregistrer un manifeste et son empreinte, puis accepter une confirmation explicite réservée au propriétaire ou à l'administrateur de l'entreprise. La confirmation compare l'empreinte déclarée du plan, bloque les plans avec erreurs, demande une validation des avertissements et est inscrite au journal d'audit. **Cette confirmation ne lance pas encore d'import** : le transfert par lots reprenable, les contrôles relationnels serveur et le stockage privé des documents restent à développer. Les données V1–V6 ne sont ni modifiées ni supprimées.
