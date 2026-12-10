# ArtisanIA V7 — prototype de plateforme

**État : prototype local de développement. Non déployé.**

La V7 prépare la transformation d'ArtisanIA en plateforme multi-entreprises : un espace artisan, une API privée, un widget de contact public et une future console d'administration de plateforme. La PWA V1–V6 reste conservée à la racine du dépôt.

## Ce qui fonctionne dans ce prototype

- Authentification email/mot de passe avec Better Auth et sessions.
- Création d'un espace entreprise et abonnement gratuit de prototype.
- Cloisonnement des données par entreprise dans Cloudflare D1.
- API pour clients, prospects, chantiers, tâches, fournisseurs, factures, dépenses, demandes, communications et agenda.
- Bibliothèque de documents importés : liste tenant-scoped et téléchargement privé via l'API, sans URL publique R2.
- Profil professionnel d'entreprise : coordonnées, informations légales, TVA, assurance et paramètres par défaut des devis, avec droits de modification contrôlés.
- Équipe et accès : consultation des membres, attribution des rôles administrateur/membre, suspension/réactivation et invitations par liens uniques valables sept jours. Le destinataire doit se connecter avec son adresse email vérifiée ; les invitations peuvent être révoquées. L'envoi automatique d'emails n'est pas activé.
- Migration V1–V6 : transfert progressif des 26 collections inventoriées et des fichiers Documents V4, avec reprise idempotente et contrôles d'intégrité.
- Configuration du widget, domaines autorisés, réception de demandes, détection client/prospect et limitation de débit.
- Console d'administration avec contrôle des rôles côté serveur.
- Site vitrine de présentation en cours de préparation.

## Ce qui n'est pas encore activé

- Aucun déploiement Cloudflare ou domaine public.
- Aucun compte public réel : l'inscription normale reste désactivée.
- Aucun fournisseur d'email, calendrier, paiement ou téléphonie connecté.
- Aucun transfert automatique des données V1–V6 vers le cloud.
- Aucun usage de données personnelles réelles recommandé pendant les essais.

Aucun paiement ni ressource cloud payante n'est nécessaire pour les tests locaux.

## Environnement local Windows

Prérequis : Node.js 22 ou plus récent, Python 3 et un terminal PowerShell.

1. Ouvrir le dossier du projet dans PowerShell.
2. Installer les dépendances :

```powershell
npm install
```

3. Copier le modèle de variables locales :

```powershell
Copy-Item .dev.vars.example .dev.vars
```

4. Ouvrir `.dev.vars` et définir des valeurs locales privées pour `BETTER_AUTH_SECRET` (au moins 32 caractères), `LOCAL_MIGRATION_TOKEN` et `AUTH_TEST_MODE=true`. Ne jamais publier ce fichier ni partager ces secrets.
5. Appliquer le schéma métier à la base D1 locale :

```powershell
npm run db:migrate:local
```

6. Exécuter le test d'intégration d'authentification une première fois. Il génère les tables Better Auth et ajoute uniquement des comptes de test dans la base locale :

```powershell
npm run api:test:d1
```

7. Dans un premier terminal, lancer l'API avec la configuration de test locale :

```powershell
npx wrangler dev --config wrangler.auth-test.jsonc --local --ip 127.0.0.1 --port 8787
```

8. Dans un second terminal, servir les fichiers :

```powershell
py -m http.server 8000
```

9. Ouvrir l'espace artisan : `http://127.0.0.1:8000/app-v7/`.

Le bouton de création de compte local apparaît uniquement sur localhost. Après inscription, le lien de vérification est écrit dans le terminal du Worker sous la forme `AUTH_TEST_VERIFICATION`. Ouvrir ce lien dans le navigateur, puis se connecter.

Pour consulter le site de présentation : `http://127.0.0.1:8000/site-v7/`. La console d'administration est à `http://127.0.0.1:8000/admin-v7/` et refuse tout compte qui n'a pas un rôle de plateforme accordé côté serveur.

## Tests automatisés

```powershell
npm run api:test
npm run api:test:d1
python tests/check_app.py
python tests/d1_schema_smoke.py
```

Les tests Playwright sont exécutés dans GitHub Actions. Le Worker est uniquement compilé en mode dry-run ; aucun déploiement distant n'est lancé.

## Architecture

- `site-v7/` : site de présentation.
- `app-v7/` : espace privé artisan.
- `admin-v7/` : console privée de plateforme.
- `backend/worker/` : API et contrôle d'accès.
- `backend/d1/` : schéma local de données.
- `widget/` : composant de contact embarquable.
- `docs/` : architecture, sécurité, API et migration.

## Règle de protection des données

La migration V1–V6 doit rester progressive : aperçu, sauvegarde, confirmation explicite, import idempotent et aucune suppression automatique de la source locale. La branche de développement ne doit être fusionnée dans `main` ni déployée qu'après validation explicite.

- Export complet depuis l'ancienne application : toutes les clés métier V1–V6 connues et les fichiers actifs/de corbeille Documents V4 réunis dans une sauvegarde JSON portable.
- Inventaire local multi-source V1–V6 : localStorage, IndexedDB documentaire et plusieurs sauvegardes JSON.
- Détection préliminaire des copies V2/V5, identifiants manquants ou répétés, références CRM orphelines et demandes V6 déjà liées à un prospect.
- Analyseur isolé dans `app-v7/migration-v1-v6.js`, sans accès réseau et sans écriture dans les stockages locaux.
- Convertisseur pur `app-v7/migration-normalizer-v1-v6.js` : transforme les sources historiques en plan V7, garde les identifiants historiques et le payload original, convertit les montants en centimes et les dates, et prépare les relations sans créer d'identifiants cloud.
- L'écran V7 affiche le nombre d'enregistrements convertis, les erreurs, les références non résolues et les éléments de démonstration exclus.
- Schéma D1 de reprise d'import : lots ordonnés, suivi par enregistrement, tentatives, erreurs JSON et correspondance source/cible unique par tenant.
- Tests dédiés : `npm run migration:test` et `node --test tests/migration-normalizer-v1-v6.test.cjs`, plus tests d'isolation D1.
