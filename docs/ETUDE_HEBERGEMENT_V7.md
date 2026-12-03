# ArtisanIA V7 — étude d'hébergement et décision de prototype

Date de vérification : 3 décembre 2026  
Statut : Cloudflare retenu comme candidat principal pour le prototype gratuit local puis éventuellement distant ; aucun choix de production définitif.

## 1. Contraintes non négociables

- Dépense obligatoire visée : 0 € avant les premiers revenus clients.
- Aucun moyen de paiement ajouté ni abonnement activé sans accord explicite.
- Pas de dépassement automatique vers une offre payante.
- Les tests utilisent des données fictives.
- Une offre gratuite n'est pas considérée comme suffisante pour accueillir des données professionnelles réelles sans sauvegardes, restauration et garanties de sécurité validées.

## 2. Candidat principal : Cloudflare

| Service | Fonction dans ArtisanIA | Usage envisagé |
|---|---|---|
| Pages | Hébergement statique | Site public, app et console |
| Workers | API serveur | Authentification, logique métier et contrôle d'accès |
| D1 | Base SQL SQLite managée | Prototype de données structurées |
| Better Auth | Authentification open source | À tester avec Workers + D1 avant adoption |
| R2 | Stockage objet | Reporté jusqu'à vérification du parcours d'activation et des garanties |
| GitHub | Code, branches et tests | Conservé comme dépôt et CI |
| Wrangler + D1 local | Développement local | Premier environnement, sans ressource cloud |

### Quotas gratuits relevés dans les documentations officielles

| Service | Limites gratuites pertinentes | Conséquence |
|---|---|---|
| Workers | 100 000 requêtes/jour ; CPU 10 ms par invocation | Suffisant pour les premiers tests, limites strictes à surveiller |
| D1 | 5 millions de lignes lues/jour ; 100 000 lignes écrites/jour ; 5 Go total par compte ; 10 bases par compte | Une base gratuite est limitée à 500 Mo |
| D1 Time Travel | Historique et restauration jusqu'à 7 jours sur Free | Ce n'est pas une sauvegarde indépendante |
| Pages | 500 builds/mois ; 20 000 fichiers/site ; fichiers de 25 MiB max | Adapté aux interfaces statiques |
| R2 | 10 Go-mois ; 1 million d'opérations A et 10 millions B/mois en franchise Standard | Activation reportée, ne pas supposer qu'aucune carte ou étape de facturation ne sera demandée |

Les limites peuvent évoluer. Elles doivent être vérifiées à nouveau avant toute création de ressources.

## 3. Sources officielles

- Workers limits : https://developers.cloudflare.com/workers/platform/limits/
- D1 pricing : https://developers.cloudflare.com/d1/platform/pricing/
- D1 limits : https://developers.cloudflare.com/d1/platform/limits/
- D1 Time Travel : https://developers.cloudflare.com/d1/reference/time-travel/
- Pages limits : https://developers.cloudflare.com/pages/platform/limits/
- R2 pricing : https://developers.cloudflare.com/r2/pricing/
- R2 getting started : https://developers.cloudflare.com/r2/get-started/
- Better Auth / Cloudflare community integration : https://github.com/zpg6/better-auth-cloudflare

## 4. Pourquoi ne pas utiliser Supabase en premier ?

Supabase reste une alternative crédible, surtout si PostgreSQL et RLS deviennent prioritaires. Son offre gratuite est intéressante pour le prototypage, mais les projets peu actifs peuvent être mis en pause et les sauvegardes automatiques ne sont pas incluses. Le plan Pro démarre à 25 USD/mois selon la page tarifaire consultée précédemment.

Cloudflare permet de tester une API Worker et une base D1 dans le même environnement, avec une offre gratuite généreuse pour le prototype. En revanche, D1 est SQLite, pas PostgreSQL, et n'offre pas de RLS PostgreSQL. Il faut donc imposer une isolation multi-tenant stricte dans le serveur et prévoir des tests de sécurité approfondis.

## 5. Limites et risques connus

1. **D1 n'est pas PostgreSQL.** Les migrations et requêtes doivent rester derrière un dépôt abstrait pour permettre un changement ultérieur.
2. **Pas de RLS PostgreSQL.** Chaque requête métier doit être scoppée au tenant côté serveur, avec tests négatifs entre deux entreprises.
3. **Quotas gratuits.** En cas de dépassement, les requêtes peuvent échouer ; l'app doit gérer proprement l'indisponibilité et ne jamais déclencher une mise à niveau payante.
4. **Sauvegardes.** Time Travel 7 jours ne suffit pas pour garantir la reprise d'un service professionnel.
5. **Documents.** R2 est reporté jusqu'à vérification du processus d'activation, des coûts et des garanties de stockage privé.
6. **Données en Europe.** Ne pas déduire une garantie de résidence des données en France/UE du seul fait d'utiliser Cloudflare. Vérifier les garanties et la configuration exactes avant toute donnée réelle.
7. **Auth.** Better Auth et son intégration D1 sont un candidat à valider, pas une dépendance déjà approuvée.

## 6. Plan financier et de lancement

### Avant revenus
- Développement local gratuit.
- Données fictives uniquement.
- Si un prototype cloud gratuit est nécessaire, utiliser uniquement les ressources gratuites sans carte ni facturation activée.
- Si une fonctionnalité exige un paiement ou une carte, la laisser désactivée et poursuivre en local.

### Avant les premiers vrais utilisateurs
- Vérifier la séparation des entreprises et les permissions.
- Vérifier le traitement des données, les contrats et obligations applicables.
- Mettre en place des sauvegardes indépendantes et tester la restauration.
- Établir le coût de production réel et un budget plafond.
- Ne jamais faire dépendre la disponibilité des données clients d'une offre gratuite non garantie.

### Après les premiers revenus
- Réinvestir progressivement dans le domaine, stockage, sauvegardes, hébergement et outils nécessaires.
- Comparer le coût réel Cloudflare avec PostgreSQL managé et autres fournisseurs.
- Ne changer d'offre qu'après estimation du nombre d'artisans, du stockage, des requêtes et des coûts de sauvegarde.

## 7. Décision

Cloudflare est retenu pour la conception et le prototype gratuit, avec D1 comme base de test et une couche d'accès indépendante du fournisseur. R2 et tout service payant restent désactivés. La production avec des données réelles n'est pas autorisée par cette décision : elle nécessitera une validation de sécurité, de sauvegardes, de confidentialité et de coût.

Aucune ressource distante n'a été créée, aucun compte n'a été configuré, aucun paiement n'a été engagé et aucune donnée réelle n'a été transférée.
