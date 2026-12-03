# ArtisanIA V7 — API et authentification

Date : 3 décembre 2026  
Branche : `platform/v7-cloud-foundation`  
Statut : socle d'authentification connecté à une D1 locale ; aucun service distant utilisé.

## 1. Choix technique vérifié

Better Auth prend officiellement en charge Cloudflare D1 comme base de données native. Le Worker reçoit le binding D1 et construit une instance Better Auth par requête. Le secret reste côté serveur.

Les migrations Better Auth sont exécutées avec son utilitaire officiel `getMigrations`, dans un Worker de migration séparé, uniquement destiné au développement local. Cette méthode est documentée pour les environnements Cloudflare Workers où le CLI de migration n'est pas directement disponible.

Références :
- Better Auth, prise en charge native de D1 : https://better-auth.com/blog/1-5
- Better Auth, migrations programmatiques et schéma : https://better-auth.com/docs/concepts/database
- Better Auth, configuration Cloudflare : https://better-auth.com/docs/guides/cloudflare
- Cloudflare, développement local : https://developers.cloudflare.com/workers/local-development/
- Cloudflare, données locales : https://developers.cloudflare.com/workers/local-development/local-data/

## 2. Fichiers principaux

- `backend/worker/src/index.js` : routage API, réponses JSON, CORS à liste blanche, limites de taille des requêtes, état de santé et routes privées.
- `backend/worker/src/auth.js` : instance Better Auth par requête, D1, secret, email/mot de passe et vérification d'adresse email exigée.
- `backend/worker/src/migrate-auth.js` : Worker distinct pour appliquer le schéma Better Auth pendant les tests locaux ; il refuse toute exécution si `APP_ENV` n'est pas `local` et exige un jeton local.
- `wrangler.jsonc` : configuration du Worker API et de la D1 locale.
- `wrangler.auth-migrate.jsonc` : configuration du Worker de migration local, relié à la même D1 simulée.
- `.dev.vars.example` : modèle de variables locales. Le vrai fichier `.dev.vars` est ignoré par Git.
- `tests/api-worker.test.mjs` : tests unitaires du routage, de la fermeture par défaut et de CORS.
- `tests/auth-d1-integration.mjs` : test de bout en bout local de la migration D1 et du routage Better Auth.

## 3. Sécurité par défaut

- Les inscriptions publiques restent désactivées (`AUTH_SIGNUPS_ENABLED=false`).
- L'email doit être vérifié avant qu'un compte puisse utiliser le parcours normal de connexion.
- Sans D1 et secret d'authentification valides, les routes privées restent fermées.
- Le Worker de migration est séparé du Worker API ; il est réservé au mode local et protégé par un jeton local.
- Les routes métier ne font jamais confiance à un identifiant d'entreprise transmis par le navigateur.
- La création d'une entreprise, lorsqu'elle sera activée derrière une session valide, dérive l'identifiant utilisateur de la session et crée ensemble l'entreprise, l'adhésion propriétaire, le forfait gratuit et l'événement d'audit.
- Le navigateur ne reçoit jamais de clé d'administration ou de secret serveur.
- Les origines CORS sont limitées aux domaines ArtisanIA prévus et aux hôtes locaux.
- Le widget sur des sites tiers aura un endpoint public distinct avec validation d'origine, anti-spam et limites propres.

## 4. Ce qui n'est pas encore activé

- Aucun compte utilisateur ne peut encore être créé publiquement.
- L'envoi d'emails de vérification et de récupération n'est pas configuré.
- Aucun domaine, Worker distant ou D1 distant n'a été créé.
- Aucun module métier existant n'est encore synchronisé avec le cloud.
- Aucun paiement, abonnement payant ou moyen de paiement n'est intégré.
- La liste CORS et les domaines sont des cibles de conception à confirmer.

## 5. Tests locaux automatisés

La CI réalise maintenant les étapes suivantes sur une D1 simulée locale :

1. Appliquer les migrations métier V7 `0001` et `0002`.
2. Démarrer le Worker de migration isolé.
3. Appliquer le schéma Better Auth avec `getMigrations`.
4. Relancer la migration et vérifier qu'elle est idempotente (aucune table ou colonne recréée).
5. Démarrer le Worker API sur la même D1 locale.
6. Vérifier que l'API traite une demande de connexion, que l'inscription publique reste refusée et que le schéma n'est pas signalé comme indisponible.

Les identifiants utilisés dans la CI sont temporaires et propres aux tests. Aucun secret réel ni compte cloud n'est nécessaire.

## 6. Étape suivante

Après validation de ces tests, la suite sera de tester un véritable parcours de session en environnement local, puis de renforcer les autorisations multi-entreprises et la gestion des sessions. L'envoi d'emails sera configuré seulement lorsque le parcours d'inscription sera prêt.

## 7. Action utilisateur

Aucune action utilisateur n'est requise maintenant. Ne pas créer de compte Cloudflare, ne pas déployer, ne pas saisir de moyen de paiement et ne pas activer les inscriptions. Le premier moment où une action sera demandée sera annoncé explicitement avec son utilité, son coût éventuel et les étapes exactes.
