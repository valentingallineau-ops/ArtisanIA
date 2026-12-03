# ArtisanIA V7 — API et authentification (premier socle)

Date : 3 décembre 2026  
Branche : `platform/v7-cloud-foundation`  
Statut : squelette de Worker et contrats initiaux ; aucune ressource distante n'est utilisée.

## 1. Choix technique vérifié

Le Worker Cloudflare peut être développé localement avec Wrangler et des ressources D1 simulées localement. Les requêtes locales n'ont pas besoin d'un compte Cloudflare ni d'une base distante.

Better Auth est retenu comme candidat concret pour l'authentification, car sa documentation actuelle décrit une prise en charge native de D1 : le binding D1 peut être fourni directement à `betterAuth`. L'intégration devra toutefois être vérifiée par installation, génération du schéma et tests dans le Worker local avant toute activation de comptes.

Références :
- Cloudflare, développement local : https://developers.cloudflare.com/workers/local-development/
- Cloudflare, données locales : https://developers.cloudflare.com/workers/local-development/local-data/
- Better Auth, base de données : https://better-auth.com/docs/concepts/database
- Better Auth, guide Cloudflare : https://better-auth.com/docs/beta/guides/cloudflare

## 2. Fichiers ajoutés

- `backend/worker/src/index.js` : routage API, réponses JSON, CORS à liste blanche, limites de taille des requêtes JSON, état de santé, routes privées initiales.
- `backend/worker/src/auth.js` : création Better Auth par requête avec D1, vérification de secret, email/password et vérification d'adresse email exigée.
- `wrangler.jsonc` : environnement local et binding D1 local avec identifiant factice.
- `package.json` : commandes locales et dépendances de développement.
- `.dev.vars.example` : modèle de secret local ; le vrai fichier `.dev.vars` est ignoré par Git.
- `tests/api-worker.test.mjs` : tests de routage, état de santé, fermeture par défaut et CORS.

## 3. Sécurité par défaut

- L'inscription est désactivée par défaut (`AUTH_SIGNUPS_ENABLED=false`).
- Sans D1 et secret d'authentification valides, les routes d'authentification et privées renvoient une erreur de configuration et ne créent aucun compte.
- Les routes métier ne font jamais confiance à un identifiant d'entreprise transmis par le navigateur.
- La création d'une entreprise, lorsqu'elle sera activée derrière une session valide, dérive l'identifiant utilisateur de la session et crée ensemble l'entreprise, l'adhésion propriétaire, le forfait gratuit et l'événement d'audit.
- Le navigateur ne reçoit jamais de clé d'administration ou de secret serveur.
- Les origines CORS sont limitées à des domaines ArtisanIA prévus et aux hôtes locaux de développement.
- Le widget sur des sites tiers n'est pas inclus dans cette liste CORS : il aura un endpoint public distinct avec validation d'origine, anti-spam et limites propres.

## 4. Ce qui n'est pas encore activé

- Aucun compte utilisateur ne peut encore être créé.
- L'envoi d'emails de vérification et de récupération n'est pas configuré.
- Le schéma Better Auth doit être généré et versionné dans une migration séparée ; il ne faut pas inventer ses tables à la main.
- Aucun domaine, Worker distant ou D1 distant n'a été créé.
- Aucun module métier existant n'est encore synchronisé avec le cloud.
- Aucun paiement, abonnement payant ou moyen de paiement n'est intégré.
- La liste CORS et les domaines sont des cibles de conception à confirmer.

## 5. Étapes de test local prévues

1. Installer les dépendances dans un environnement local Node.js.
2. Exécuter les tests du Worker sans identifiants Cloudflare.
3. Démarrer Wrangler en mode local uniquement.
4. Appliquer la migration métier sur la D1 simulée locale.
5. Générer la migration Better Auth avec son outil officiel, l'examiner et la tester localement.
6. Ajouter un fournisseur email seulement après que le parcours d'inscription soit prêt ; conserver l'inscription désactivée jusque-là.
7. Réaliser les tests de session, expiration, révocation, accès multi-entreprises et refus d'accès inter-tenant.

## 6. Action utilisateur

Aucune action utilisateur n'est requise pour cette étape. Ne pas créer de compte Cloudflare, ne pas déployer, ne pas saisir de moyen de paiement et ne pas activer les inscriptions. Le premier moment où une action sera demandée sera annoncé explicitement avec son utilité, son coût éventuel et les étapes exactes.
