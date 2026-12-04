# Protocole de migration locale vers ArtisanIA V7

**Statut : conception et contrat de migration — aucune migration réelle exécutée.**

Ce protocole encadre le futur transfert des données d'une installation V1–V6 vers un espace entreprise V7. Il privilégie la conservation des données et la possibilité de revenir en arrière.

## 1. Principes non négociables

1. **Lecture seule de la source** : la migration ne supprime, ne réécrit et ne vide jamais le stockage local V1–V6.
2. **Aperçu avant transfert** : l'utilisateur voit les volumes détectés, les éléments ignorés, les doublons possibles, les liens non résolus et les erreurs.
3. **Consentement explicite** : aucun transfert ne démarre sans confirmation après l'aperçu.
4. **Idempotence** : relancer une migration avec le même identifiant de lot ne crée pas de doublons.
5. **Traçabilité** : chaque lot conserve un identifiant, la version du convertisseur, les compteurs et le résultat.
6. **Isolation entreprise** : chaque écriture est rattachée au tenant issu de la session serveur, jamais à un tenant arbitraire fourni par le navigateur.
7. **Pas de fusion destructive** : une collision ou une donnée ambiguë est signalée et soumise à arbitrage.
8. **Sauvegarde préalable** : l'application demande une sauvegarde exportée et vérifie que le fichier est lisible avant le transfert.

## 2. Sources locales connues

| Source | Données | Traitement |
|---|---|---|
| `artisania.v1` | entreprise, tarifs, devis, séquence | convertir les paramètres et tarifs ; devis à contrôler avant import |
| `artisania.business.v2` | clients, prospects, chantiers, tâches, factures, dépenses, notes, événements | source métier principale ; préserver les identifiants historiques |
| `artisania.purchases.v5.1` | listes et commandes fournisseurs | comparer avec les copies V2 avant import |
| `artisania.communication.v5.2` | historique et modèles de communication | préserver dates, canal et liens client/prospect |
| `artisania.bank.v5.3` | transactions et rapprochements | importer avec statut de rapprochement et référence source |
| `artisania.contact-agent.v6` | demandes entrantes, paramètres et textes d'accueil | convertir les demandes en prospects seulement selon une règle explicite, sans créer deux fois les mêmes fiches |
| IndexedDB `artisania.documents.v4` | métadonnées et fichiers, corbeille | métadonnées en base ; fichiers privés en stockage objet, jamais en gros JSON |
| `artisania.test` | données temporaires de test | exclure par défaut et signaler dans l'aperçu |

Les clés V5 peuvent recopier des éléments déjà présents dans `artisania.business.v2`. Elles ne doivent donc pas être importées indépendamment sans déduplication.

## 3. Déroulement en deux phases

### Phase A — Prévisualisation sans écriture

- Lire les clés locales et les stores IndexedDB autorisés.
- Vérifier les versions et la structure des objets.
- Calculer les compteurs par catégorie.
- Repérer les identifiants absents ou répétés.
- Repérer les références client/chantier/prospect qui ne pointent vers aucun élément.
- Comparer les enregistrements V2 avec les sources spécialisées V5.
- Distinguer les données réelles, les exemples et les éléments de test lorsque l'information existe.
- Présenter les avertissements et les éléments qui nécessitent une décision.

La prévisualisation ne crée aucune ligne dans la base distante et ne téléverse aucun document.

### Phase B — Transfert confirmé

- Créer un lot de migration lié au tenant courant.
- Envoyer les enregistrements par lots limités et validés côté serveur.
- Convertir les données avec une version identifiée du convertisseur.
- Préserver chaque identifiant source dans `legacy_id` et les métadonnées de provenance.
- Résoudre les relations après l'import des entités parentes.
- Téléverser les fichiers documentaires dans un espace privé, avec vérification de taille et de type.
- Enregistrer les erreurs par élément sans effacer la source.
- Produire un bilan final : importés, ignorés, à vérifier, en erreur.

## 4. Ordre de migration et relations

1. Paramètres de l'entreprise et tarifs.
2. Clients et prospects.
3. Chantiers, puis tâches et actions de tâches.
4. Devis, factures et dépenses.
5. Fournisseurs, matériaux, listes et commandes.
6. Communications et événements.
7. Transactions bancaires et rapprochements.
8. Documents et pièces jointes, après validation de leurs liens métier.

Les références sont résolues dans le même tenant. Une relation qui pointe vers une entité absente est conservée comme référence historique dans le rapport, mais ne doit pas créer un lien métier invalide.

## 5. Règles de doublons

- **Même catégorie + même identifiant historique** : traiter comme déjà importé dans le même lot ; ne pas créer une seconde ligne.
- **Copie entre V2 et une clé spécialisée V5** : choisir une source canonique selon le dictionnaire de données ; conserver la provenance secondaire dans le rapport.
- **Identifiants différents mais contenu similaire** : signaler comme doublon potentiel, ne pas fusionner automatiquement.
- **Même email ou téléphone** : indice de rapprochement seulement, jamais une preuve suffisante pour fusionner.
- **Devis d'exemple ou données de démonstration** : exclure de l'import actif par défaut et afficher le motif.

## 6. Documents V4

Les documents sont traités séparément des enregistrements JSON :

- vérifier le nom, le type MIME, la taille et l'identifiant ;
- refuser les fichiers dépassant la limite définie par le serveur ;
- stocker le binaire dans un espace objet privé ;
- enregistrer les métadonnées et la clé objet dans la base ;
- ne jamais exposer une URL publique permanente ;
- vérifier l'intégrité après téléversement ;
- garder les éléments de corbeille séparés et ne pas les restaurer automatiquement.

## 7. Reprise, annulation et contrôle

Chaque lot doit pouvoir être repris après une interruption grâce à son identifiant et à des écritures idempotentes. Une annulation arrête les nouveaux envois ; elle ne supprime pas automatiquement les éléments déjà importés. Toute suppression ultérieure doit faire l'objet d'une opération distincte, prévisualisée, autorisée et journalisée.

Après transfert, comparer les compteurs source/destination et vérifier les relations. La source locale reste intacte jusqu'à ce que l'utilisateur ait contrôlé les données dans V7 et confirmé explicitement qu'il souhaite éventuellement la nettoyer.

## 8. Conditions avant activation

- routes métier nécessaires implémentées et testées ;
- autorisations et limites de taille testées ;
- sauvegarde locale exportée et relisible ;
- aperçu vérifié par l'utilisateur ;
- mécanisme de reprise et rapport d'erreurs testé ;
- stockage documentaire privé configuré ;
- tests multi-tenant prouvant qu'un tenant ne peut lire ni écrire les données d'un autre.

**Aucune de ces étapes de conception n'autorise à elle seule une migration réelle.**

## 9. Inventaire local V7 — première implémentation

L'ancienne application dispose maintenant d'une action **Entreprise → Sauvegarde → Exporter sauvegarde complète V1–V6**. Elle réunit les clés localStorage V1–V6 connues, les documents actifs et les documents de la corbeille V4 dans un fichier JSON portable. Les fichiers binaires sont encodés en base64, les métadonnées et identifiants sont conservés, et le fichier est refusé si la sauvegarde documentaire dépasse la limite de sécurité de 75 Mo. La création utilise uniquement des lectures et laisse les sources intactes. Le fichier contient des données confidentielles : il doit rester privé.

L'écran **Migration V1–V6** appelle désormais `app-v7/migration-v1-v6.js`. Il peut analyser les stockages locaux du navigateur ou le fichier complet exporté depuis un autre navigateur/origine. Cette brique effectue un inventaire en lecture seule :

- lit les clés localStorage V1, V2, V5.1, V5.2, V5.3, V6 et la mémoire structurée V3 ;
- compare les copies de listes/commandes, communications/modèles et transactions bancaires entre le CRM V2 et les stockages spécialisés V5, en s'appuyant sur les identifiants historiques ;
- repère les identifiants manquants ou répétés et certains liens client/chantier non résolus, sans essayer de deviner une relation par le nom ;
- compte séparément les demandes entrantes V6, les prospects déjà reliés à ces demandes, les documents actifs et la corbeille ;
- accepte le fichier complet portable, ou plusieurs fichiers JSON distincts : sauvegarde V1, payload métier V2, export de documents V4 et sauvegarde des demandes V6 ;
- affiche les sources reconnues, les quantités, les doublons techniques et les anomalies à examiner.

Pour IndexedDB, le lecteur vérifie d'abord que le navigateur permet d'énumérer les bases existantes. Il ouvre ensuite uniquement la base documentaire déjà présente et utilise exclusivement des transactions `readonly`. Si l'énumération sûre n'est pas disponible, il n'ouvre pas une base inconnue et demande d'utiliser l'export documentaire V4.

**Limites actuelles :** cette étape est un inventaire et un diagnostic, pas encore un convertisseur complet. Elle ne sauvegarde pas automatiquement tous les stockages dans un fichier unique, ne crée aucune ligne dans D1, ne téléverse aucun document, ne fait pas encore l'arbitrage manuel des collisions et ne lance aucun import. Le fichier JSON est lu dans le navigateur pour accéder aux métadonnées et aux chaînes base64 ; ces chaînes ne sont pas décodées en fichiers, reconstituées ni téléversées pendant l'aperçu. Le navigateur conserve donc temporairement le contenu JSON sélectionné en mémoire. Aucun contenu n'est envoyé à l'API.

Les tests `tests/migration-v1-v6.test.cjs` et le test navigateur vérifient la détection des sources, les dédoublonnages par identifiant, les références orphelines, les documents, les formats invalides et la conservation des valeurs localStorage après analyse.

Le convertisseur pur `app-v7/migration-normalizer-v1-v6.js` est maintenant ajouté et branché à l'aperçu V7. Il prépare les tables métier et leurs sous-éléments (actions de tâches, lignes de devis/achats, paiements), les paramètres entreprise et agent, les demandes V6, les liens de mémoire et les métadonnées documentaires. Il convertit les montants en centimes entiers, normalise les dates reconnues, conserve `legacy_id`, `source_key` et `legacy_payload_json`, et conserve les binaires documentaires séparément en base64. Les devis d'exemple sont exclus par défaut. Les liens ne sont jamais devinés à partir d'un nom : les références manquantes sont signalées et laissées détachées.

Le convertisseur n'attribue aucun identifiant cible, n'envoie rien à l'API et ne modifie aucune donnée. Une erreur sur un champ requis bloque le plan ; les avertissements imposent une vérification. Les tests couvrent les conversions monétaires, les relations, les sous-éléments, les doublons V2/V5, les paramètres de l'agent et les liens de mémoire.

La suite devra construire la table de correspondance des identifiants, puis le protocole d'import idempotent avec lots, reprise, contrôle des relations, sauvegarde de la cible et consentement explicite.

## 13. Renforcement des contrôles avant transfert — 4 décembre 2026

Le convertisseur contrôle maintenant aussi les contraintes relationnelles qui ne sont pas visibles dans les seules listes principales :

- Les lignes de devis vérifient leurs références au catalogue de tarifs.
- Les lignes de listes et de commandes d'achat vérifient leurs références aux matériaux.
- Les communications et demandes entrantes ne peuvent conserver qu'un seul lien actif entre client et prospect, conformément aux contraintes SQL. En cas d'ambiguïté, le lien client est privilégié et l'autre référence reste dans le JSON historique avec un avertissement.
- Une référence vers un élément absent est conservée dans le payload historique, mais le lien métier normalisé devient null. Il n'est jamais transformé en clé étrangère fictive.
- Un identifiant répété dans une même collection déclenche un avertissement et impose une revue. Une copie provenant d'une source secondaire est dédupliquée selon la priorité V2 puis V5.
- Les identifiants documentaires présents à la fois dans les documents actifs et la corbeille bloquent le plan jusqu'à arbitrage.
- Les chaînes base64 sont validées, leur taille binaire réelle est calculée, la limite historique de 25 Mo par fichier est appliquée et les écarts avec la taille déclarée sont signalés.

Les avertissements ne sont pas assimilés à des erreurs techniques, mais imposent une revue humaine. Les erreurs bloquent le plan. Les fichiers sources et leurs payloads historiques restent inchangés. Ces contrôles ne constituent toujours pas un transfert : aucun identifiant cloud n'est créé et aucune donnée n'est envoyée à l'API.

## 14. Arbitrage des sauvegardes concurrentes

L'aperçu V7 ne fusionne plus silencieusement des sources qui contiennent des valeurs différentes pour une même collection. Les règles sont les suivantes :

- Les données déjà présentes dans le stockage local de l'appareil sont prioritaires dans l'aperçu.
- Si plusieurs fichiers distincts fournissent la même collection, le premier fichier reconnu est conservé provisoirement.
- Si plusieurs sauvegardes complètes ou un export documentaire séparé se contredisent, le conflit est affiché.
- Les sources non retenues ne sont pas fusionnées automatiquement. Le plan est marqué comme non prêt pour le transfert tant que le conflit n'a pas été arbitré.
- La lecture reste strictement locale : aucun fichier ni aucune donnée métier n'est envoyé à l'API pendant cette étape.

Cette règle évite qu'un fichier ancien remplace silencieusement des données plus récentes, ou qu'une sauvegarde provenant d'un autre appareil soit considérée comme intégralement importée alors qu'une partie a été écartée.
