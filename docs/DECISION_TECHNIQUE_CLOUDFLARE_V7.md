# ArtisanIA V7 — décision technique provisoire : Cloudflare

Date : 3 décembre 2026  
Branche : `platform/v7-cloud-foundation`  
Statut : décision pour le prototype local et les essais gratuits uniquement. Ce document n'autorise ni création de ressource cloud, ni activation de facturation, ni mise en production.

## 1. Objectif financier non négociable

La conception et les tests doivent rester à 0 € de dépense obligatoire avant l'arrivée de revenus clients.

Règles :
- Aucun abonnement payant, domaine payant, achat de crédits ou option facturée sans accord explicite.
- Ne pas enregistrer de moyen de paiement pour contourner les limites d'une offre gratuite.
- Ne pas activer de mise à niveau automatique.
- Si une limite gratuite est atteinte, l'application de test doit afficher une indisponibilité contrôlée et préserver les données ; elle ne doit pas déclencher une dépense.
- Les limites et tarifs devront être revérifiés avant toute création de ressource et avant chaque ouverture à des utilisateurs.
- Les données utilisées dans le développement sont fictives.

## 2. Décision proposée

Utiliser Cloudflare comme candidat principal pour le prototype, tout en gardant les modules métier indépendants de ses APIs.

| Besoin | Candidat | Rôle |
|---|---|---|
| Interfaces web | Cloudflare Pages | Site public, app et console admin en fichiers statiques |
| API serveur | Cloudflare Workers | Authentification, règles métier, autorisations, API |
| Base relationnelle | Cloudflare D1 | Données structurées du prototype |
| Authentification | Better Auth, après validation technique | Comptes, sessions, récupération de compte |
| Fichiers | Adaptateur de stockage abstrait ; R2 étudié plus tard | Documents V4, sans activation pendant la première étape |
| Code et versions | GitHub | Dépôt, branches, revues et tests |
| Développement local | Wrangler + D1 local | Tests sans créer de ressources cloud |

Cloudflare est retenu comme candidat de prototype, pas comme garantie de coût nul à toute échelle ni comme choix irréversible de production.

## 3. Pourquoi cette combinaison

Les pages statiques peuvent être hébergées gratuitement. Le plan Workers Free annonce 100 000 requêtes par jour et une limite CPU de 10 ms par invocation. D1 Free annonce 5 millions de lignes lues par jour, 100 000 lignes écrites par jour et 5 Go de stockage total par compte ; chaque base gratuite est limitée à 500 Mo et le compte à 10 bases. D1 Free conserve un historique Time Travel de 7 jours.

R2 annonce une franchise mensuelle gratuite de 10 Go-mois, 1 million d'opérations de classe A et 10 millions de classe B, mais son activation peut demander un parcours d'inscription/checkout. Il est donc volontairement exclu de la première étape, jusqu'à vérification qu'aucun engagement ou moyen de paiement n'est requis.

Les limites gratuites ne sont pas une promesse de disponibilité ni un plan de sauvegarde suffisant pour un service professionnel. Si les quotas sont dépassés, les opérations peuvent échouer au lieu de continuer gratuitement.

Sources officielles consultées le 3 décembre 2026 :
- Workers limits : https://developers.cloudflare.com/workers/platform/limits/
- D1 pricing : https://developers.cloudflare.com/d1/platform/pricing/
- D1 limits : https://developers.cloudflare.com/d1/platform/limits/
- D1 Time Travel : https://developers.cloudflare.com/d1/reference/time-travel/
- Pages limits : https://developers.cloudflare.com/pages/platform/limits/
- R2 pricing : https://developers.cloudflare.com/r2/pricing/
- R2 getting started : https://developers.cloudflare.com/r2/get-started/

## 4. Architecture logique retenue

Le navigateur ne parle jamais directement à D1. Toutes les opérations passent par l'API Worker.

```text
Site public ───────────────┐
Application artisan ───────┼── HTTPS ──> API Worker
Console admin ─────────────┤                 │
Widget public ────────────┘                 ├── Authentification
                                            ├── Autorisations
                                            ├── Validation métier
                                            ├── Journal d'audit
                                            └── Couche d'accès aux données
                                                      │
                                                      v
                                                    D1
```

Le code métier utilise des interfaces internes, pas les SDK Cloudflare directement :
- `AuthProvider` : identifier l'utilisateur et valider sa session.
- `TenantAccess` : déterminer l'entreprise et le rôle autorisés.
- `BusinessRepository` : lire/écrire les données métier.
- `FileStorage` : enregistrer, lire et supprimer des fichiers.
- `AuditLogger` : tracer les actions sensibles.

Chaque interface aura une implémentation locale de test et une implémentation Cloudflare. Cela permet de remplacer D1, Workers ou le stockage sans réécrire les modules V1–V6.

## 5. Règles d'isolation entre entreprises

D1 ne fournit pas les politiques PostgreSQL RLS. L'isolation doit donc être imposée dans le serveur, avec plusieurs barrières obligatoires :

1. Le Worker récupère l'utilisateur depuis une session vérifiée ; il n'accepte jamais une identité déclarée par le navigateur.
2. Le Worker déduit l'entreprise active depuis une adhésion vérifiée en base ; il ne fait jamais confiance à un `tenant_id` envoyé par le client.
3. Chaque méthode du dépôt métier exige un contexte d'accès explicite (`userId`, `tenantId`, rôle).
4. Chaque requête SQL métier inclut un filtre tenant obligatoire ; les accès par identifiant seul sont interdits.
5. Les opérations admin utilisent des routes et contrôles de rôle séparés ; masquer un bouton ne constitue jamais une protection.
6. Les tests automatisés créent deux entreprises fictives et vérifient qu'aucune lecture, modification, suppression, recherche, export ou pièce jointe ne traverse la frontière.
7. Les migrations SQL et les scripts d'administration sont séparés des routes publiques.
8. Aucun secret serveur, clé de signature ou accès privilégié n'est envoyé au navigateur.

Une revue indépendante de ces contrôles est requise avant d'accepter de vraies données clients.

## 6. Modèle de données de haut niveau

Tables de plateforme :
- `users` et tables Better Auth pour les identités et sessions ;
- `tenants` pour les entreprises ;
- `memberships` pour les rôles propriétaire, administrateur et collaborateur ;
- `platform_roles` pour les rôles plateforme distincts ;
- `plans` et `subscriptions`, sans paiement activé ;
- `audit_events` pour les actions sensibles ;
- `widget_installations` et `inbound_requests` pour l'agent de contact.

Tables métier tenant-scoped :
- clients, prospects, chantiers, tâches, événements/planning, notes ;
- devis, lignes de devis, paramètres entreprise et tarifs ;
- factures, dépenses, mouvements bancaires ;
- fournisseurs, matériaux, listes et commandes d'achat ;
- communications et modèles ;
- documents et métadonnées de fichiers.

Toutes les tables métier doivent avoir un `tenant_id`, un identifiant stable, des dates de création/modification et des index adaptés. Les anciens identifiants V1–V6 seront conservés dans un champ `legacy_id` ou une table de correspondance de migration.

Le schéma SQL précis sera produit après cartographie détaillée des champs existants. Ne pas inventer les colonnes métier avant d'avoir inspecté les lectures, écritures et formats d'export actuels.

## 7. Authentification

Better Auth est le premier candidat à tester avec Workers et D1. Il ne sera retenu qu'après :
- vérification des versions compatibles et de la maintenance ;
- test local d'inscription, connexion, déconnexion, expiration et révocation de session ;
- récupération de compte avec jetons à usage unique et durée limitée ;
- vérification email avant activation des comptes ;
- protection contre brute force et énumération de comptes ;
- cookies Secure, HttpOnly et SameSite adaptés ;
- protection CSRF et politique CORS restrictive ;
- contrôle de rôle côté serveur sur chaque route ;
- authentification renforcée obligatoire pour les comptes plateforme.

Aucune authentification ne sera développée « maison ».

## 8. Fichiers et documents

Pendant la première étape, les fichiers restent simulés localement. Le code définit une interface `FileStorage` sans lier les modules à R2.

Avant toute utilisation réelle :
- stockage privé, jamais de bucket public pour les justificatifs ;
- clés d'objet opaques et rattachées à un tenant ;
- vérification des droits côté Worker avant chaque lecture/téléchargement ;
- URLs signées courtes si nécessaires ;
- taille, type MIME et extension contrôlés côté serveur ;
- analyse des fichiers et quotas ;
- sauvegarde indépendante et test de restauration.

## 9. Sauvegardes et limites du gratuit

D1 Time Travel gratuit permet un retour sur 7 jours. Cela ne remplace pas une sauvegarde indépendante : une erreur de compte, une suppression de ressource ou un incident fournisseur peut dépasser ce mécanisme.

Avant la bêta avec de vraies données, il faudra au minimum :
- export automatisé chiffré vers une destination indépendante ;
- sauvegarde des documents et de la base ;
- test documenté de restauration complète ;
- export utilisateur lisible et réutilisable ;
- procédure de continuité si les quotas gratuits sont atteints.

Tant que cette capacité n'est pas financée et testée, le prototype ne doit contenir que des données fictives ou explicitement non sensibles.

## 10. Phases de réalisation

### Étape A — terminée dans ce document
- Formaliser le choix provisoire Cloudflare.
- Définir les règles de coût nul, d'isolation et de réversibilité.

### Étape B — prochaine
- Cartographier précisément les champs et relations de V1–V6.
- Définir le modèle SQL D1 et les contraintes.
- Créer les migrations initiales et les données de test fictives.

### Étape C
- Créer le Worker API local et les interfaces d'accès.
- Tester l'authentification avec Better Auth.
- Ajouter les tests de sécurité multi-entreprises.

### Étape D
- Connecter un module pilote (clients/prospects) sans toucher à la production.
- Vérifier la synchronisation entre deux navigateurs/appareils de test.
- Construire ensuite les autres adaptateurs module par module.

### Étape E
- Ajouter la console admin et le widget public.
- Préparer les sauvegardes, la conformité et la bêta privée.

## 11. Ce qui n'est pas autorisé par cette décision

- Aucun compte Cloudflare créé à la place de l'utilisateur.
- Aucun projet, Worker, base D1 ou bucket R2 distant créé.
- Aucune carte bancaire, facturation ou souscription activée.
- Aucun domaine acheté ou DNS modifié.
- Aucun transfert de données locales ou personnelles.
- Aucun changement sur la branche principale ou le site public.
- Aucun déploiement sans accord explicite.

## Conclusion

Cloudflare est le meilleur candidat actuel pour prototyper ArtisanIA à coût nul, à condition de rester dans les quotas gratuits et de ne pas confondre prototype gratuit et service professionnel prêt à recevoir des données réelles. La conception conserve une couche d'abstraction pour permettre une migration vers PostgreSQL ou un autre hébergeur lorsque le besoin et les revenus le justifieront.
