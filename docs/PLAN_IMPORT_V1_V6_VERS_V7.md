# ArtisanIA V7 — plan d'implémentation de l'import V1–V6

Date : 7 décembre 2026  
Branche : `platform/v7-cloud-foundation`  
Statut : spécification technique ; aucun import réel n'est déclenché par ce document.

## 1. État de départ vérifié

Le prototype sait actuellement :
- analyser une sauvegarde V1–V6 dans le navigateur sans modifier les sources ;
- produire un plan normalisé et un manifeste ;
- créer un dossier d'import `preview` côté API ;
- consulter, annuler et confirmer ce dossier ;
- contrôler le rôle `owner/admin`, le digest déclaré, l'état du plan et l'accusé de revue ;
- journaliser confirmation et annulation de façon atomique.

La confirmation signifie uniquement que l'utilisateur autorise le plan. Elle ne lance pas encore de transfert.

Les tables `import_job_batches`, `import_job_records` et `migration_id_map` existent déjà pour préparer un traitement reprenable. Le normaliseur fournit les collections normalisées, les identifiants historiques, les références historiques et les payloads d'origine.

## 2. Règle de sécurité

Ne jamais importer directement depuis le navigateur vers D1. Le navigateur envoie des lots à l'API ; l'API valide, vérifie les relations, crée les identifiants cibles et écrit dans D1.

Les données locales V1–V6 restent intactes. Aucun effacement, remplacement ou basculement automatique n'est autorisé.

## 3. Étapes de réalisation

### Étape A — contrat de transfert et empreintes vérifiables

- Définir une représentation canonique stable des lots (UTF-8, ordre des clés déterministe, valeurs nulles explicites).
- Calculer côté client une empreinte SHA-256 pour chaque lot et une empreinte globale déterministe du plan.
- Recalculer côté Worker l'empreinte de chaque lot reçu ; rejeter toute divergence.
- Enregistrer les métadonnées des lots et les empreintes avant de permettre leur exécution.
- Vérifier que le nombre d'éléments par collection correspond au manifeste confirmé.
- Refuser un lot inconnu, une collection hors liste, un doublon de numéro de lot ou un lot associé à un autre dossier.

Important : le contrôle actuel compare le digest transmis au digest stocké dans le manifeste. Il ne prouve pas encore que les données transférées correspondent à ce digest. Cette étape doit corriger cette limite avant toute écriture métier.

### Étape B — premier périmètre : contacts, fournisseurs et chantiers

La tranche exécutable couvre désormais vingt-six collections, dans cet ordre :
1. `priceItems`
2. `clients`
3. `prospects`
4. `suppliers`
5. `jobs`
6. `tasks`
7. `taskActions`
8. `calendarEvents`
9. `notes`
10. `materials`
11. `purchaseLists`
12. `purchaseListLines`
13. `purchaseOrders`
14. `purchaseOrderLines`
15. `quotes`
16. `quoteLines`
17. `invoices`
18. `invoicePayments`
19. `expenses`
20. `bankTransactions`
21. `communications`
22. `communicationTemplates`
23. `inboundRequests`
24. `brainEntities`
25. `brainLinks`
26. `documents`

Les actions sont reliées à leur tâche, les lignes à leur devis, les paiements à leur facture, les lignes d'achat à leur liste ou commande et les communications à leurs contacts/tâches. Les demandes entrantes sont reliées au prospect ou client historique. Les devis et factures conservent leurs liens client/chantier ; les dépenses et matériaux conservent leur lien fournisseur. Les mouvements bancaires peuvent être rapprochés d'une facture ou d'une dépense. Les prix V1 et les lignes commerciales conservent leur identifiant historique. Les entités de mémoire structurée et leurs liens sont importés en conservant leurs données JSON, leur niveau de confiance et leurs relations.

Pour chaque élément :
- exiger un identifiant historique non vide et un nom valide ;
- appliquer des limites de taille aux champs texte ;
- générer un identifiant cible côté serveur ;
- conserver le `legacy_id` et le `legacy_payload_json` ;
- enregistrer la correspondance dans `migration_id_map` ;
- utiliser une clé d'idempotence tenant + source + collection + identifiant historique ;
- ne jamais fusionner automatiquement deux personnes sur la seule base de leur nom, téléphone ou email.

Pour les chantiers, le `client_legacy_id` doit être résolu via la correspondance du client dans `migration_id_map`. Si cette correspondance manque, le lot est refusé avant écriture. Un nouvel essai du même lot doit retrouver les correspondances déjà créées, sans dupliquer les fiches.

### Étape C — reprise et audit

- Traiter un lot dans une transaction D1 cohérente : enregistrements, correspondances, statut des lignes et audit.
- Si un lot échoue, ne pas annoncer sa réussite ; conserver un état reprenable.
- Reprendre uniquement les lignes non terminées après vérification des empreintes.
- Exposer un état de progression sans données personnelles superflues.
- Terminer le dossier uniquement lorsque toutes les collections attendues sont traitées et contrôlées.

### Étape D — documents et fichiers binaires

Les métadonnées des documents actifs et de la corbeille sont normalisées dans la collection `documents`. Les fichiers binaires présents dans la sauvegarde complète sont envoyés séparément vers le bucket privé R2, avant l'import des métadonnées. Le Worker contrôle l'appartenance au dossier de migration, la taille (maximum 25 Mo), le type MIME, l'empreinte SHA-256 et l'idempotence de l'envoi. Les métadonnées sont ensuite reliées aux clients, chantiers et fournisseurs via `migration_id_map`.

Si le fichier binaire n'existe pas dans la sauvegarde, les métadonnées peuvent être importées avec `storage_status = 'missing'` : l'interface ne doit pas présenter ce document comme un fichier disponible. Les documents binaires ne sont pas rendus publics et aucune URL directe de bucket n'est exposée. Leur liste est disponible via `GET /api/v1/tenants/:tenantId/documents` (métadonnées uniquement, 500 éléments maximum, sans clé R2), et leur récupération passe par `GET /api/v1/tenants/:tenantId/documents/:documentId/content`. Les deux routes exigent une session authentifiée et vérifient l'appartenance au tenant ; le téléchargement est privé avec `no-store` et `nosniff`. L'espace artisan V7 propose désormais une rubrique Documents en lecture seule et un bouton de téléchargement pour les fichiers dont le stockage est confirmé.

## 4. Tests obligatoires avant activation

- lot valide et empreinte valide ;
- empreinte altérée ou contenu modifié ;
- collection non autorisée ;
- dossier non confirmé ou annulé ;
- rôle insuffisant et accès inter-tenant ;
- doublon historique dans un lot ;
- répétition du même lot (idempotence) ;
- interruption après écriture puis reprise ;
- référence manquante ou référence vers un autre tenant ;
- échec d'une écriture : absence d'état partiellement annoncé comme réussi ;
- comptages finaux comparés au manifeste.

Les tests doivent utiliser deux entreprises fictives et ne jamais toucher à des données réelles.

## 5. Conditions de livraison

La première tranche (clients, prospects, fournisseurs, chantiers, tâches, actions de tâches, événements et notes) ne sera considérée comme terminée qu'après :
- tests unitaires et tests D1 d'intégration verts ;
- tests de sécurité tenant et permissions verts ;
- test de reprise/idempotence réussi ;
- rapport de résultat vérifiable ;
- conservation intacte des sauvegardes sources ;
- pipeline complet de validation et packaging vert.

Aucune migration de données réelles, aucun déploiement Cloudflare et aucun basculement de la V6 ne sont effectués sans validation explicite de l'utilisateur.


## 6. Tranche métier, financière, achats, relation client, mémoire et documents

Le Worker V7 possède désormais une première route d'exécution :
`POST /api/v1/tenants/:tenantId/import-jobs/:jobId/batches`

Périmètre strict actuel :
- collections autorisées : `priceItems`, `clients`, `prospects`, `suppliers`, `jobs`, `tasks`, `taskActions`, `calendarEvents`, `notes`, `materials`, `purchaseLists`, `purchaseListLines`, `purchaseOrders`, `purchaseOrderLines`, `quotes`, `quoteLines`, `invoices`, `invoicePayments`, `expenses`, `bankTransactions`, `communications`, `communicationTemplates`, `inboundRequests`, `brainEntities`, `brainLinks` et `documents` ;
- ordre d'envoi côté interface : tarifs, clients, prospects, fournisseurs, chantiers, tâches, actions, événements, notes, matériaux, listes d'achats, lignes, commandes fournisseurs, lignes de commande, devis, lignes de devis, factures, paiements, dépenses, transactions bancaires, communications, modèles, demandes entrantes, entités de mémoire, liens de mémoire, puis métadonnées documentaires (après transfert des fichiers binaires présents) ;
- résolution stricte des liens chantiers → clients, actions → tâches, matériaux/commandes → fournisseurs, listes/commandes → chantiers, lignes d'achat → listes/commandes et matériaux, devis → clients/chantiers, lignes → devis/tarifs, factures → clients, paiements → factures, dépenses → fournisseurs, transactions bancaires → factures/dépenses, communications → contacts/tâches, demandes entrantes → contacts et liens de mémoire → entités via `migration_id_map` ;
- dossier obligatoirement confirmé ;
- rôle `owner/admin` obligatoire ;
- lots de 1 à 8 enregistrements ;
- empreinte SHA-256 du contenu de chaque lot recalculée côté Worker ;
- champs et tailles contrôlés avant écriture ;
- identifiants cible créés côté serveur ;
- correspondances persistées dans `migration_id_map` ;
- journal des enregistrements et lots conservé ;
- écriture du lot et journal d'audit dans une transaction D1 ;
- même numéro de lot + même empreinte : réponse idempotente, sans seconde insertion ;
- numéro de lot réutilisé avec un contenu différent : rejet ;
- compteur de collection borné par le manifeste confirmé.

Les tests d'intégration couvrent le checksum altéré, l'accès inter-entreprise, l'import des vingt-six collections, l'envoi d'un fichier binaire vers le bucket R2 local, le contrôle SHA-256, la répétition idempotente de cet envoi, la répétition idempotente d'un lot, le refus de références parentes manquantes, les liens client/chantier/tâche/devis/facture/fournisseur/communication/demande entrante/achat/banque/mémoire/document et la conservation des fiches préexistantes. Les tests D1, les permissions et l'isolation, le smoke test navigateur, le test des espaces artisan/administrateur et le packaging ont été validés par les workflows CI du 10 décembre 2026.

Limites connues à ce stade :
- le bouton de transfert de l'espace artisan est maintenant relié à cette API ; l'utilisateur confirme explicitement le transfert après l'analyse ;
- le bouton est réservé aux rôles propriétaire/administrateur et reste masqué si l'analyse détecte une erreur bloquante ;
- l'identifiant du dossier, le tenant, l'empreinte du plan et l'état de confirmation sont conservés dans le stockage local du navigateur ; après rechargement, l'utilisateur doit réanalyser la même sauvegarde pour reconstruire le plan et retrouver le dossier. Les lots déjà terminés sont alors rejoués en mode idempotent ;
- cette reprise dépend du même navigateur et de son stockage local : effacer les données du site, changer d'appareil ou modifier la sauvegarde empêche la reprise automatique ;
- le digest global du plan n'est pas encore recalculé à partir de la sauvegarde source côté serveur ; seuls les checksums des lots et des fichiers binaires sont recalculés et vérifiés ;
- le bucket R2 `artisania-documents` est déclaré dans la configuration, mais doit encore être créé dans le compte Cloudflare cible avant tout déploiement réel ; aucun bucket distant n'a été créé par ces travaux ;
- aucune donnée réelle n'a été migrée et aucun déploiement n'a été effectué.
