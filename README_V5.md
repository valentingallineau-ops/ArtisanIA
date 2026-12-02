# ArtisanIA — Version de test V5

ArtisanIA est une application gratuite de gestion et d'assistance destinée aux artisans. Cette archive est une **version de développement V5** : elle est destinée aux tests, et non à une publication de production.

## Modules inclus

- **Devis et tarifs** : module historique de l'application.
- **Espace entreprise** : clients, prospects, chantiers, tâches, planning, notes, factures et dépenses.
- **Assistant local** : commandes simples, recherche et synthèses à partir des données locales.
- **Documents V4** : classement et registre documentaire.
- **V5.1 Fournisseurs & achats** : fournisseurs, catalogue matériaux, listes de besoins, commandes, réception, comparaisons de prix, export CSV et PDF.
- **V5.2 Communication & relances** : modèles d'e-mails/SMS, préparation de brouillons, historique des échanges et dates de relance. L'application n'envoie pas de message automatiquement.
- **V5.3 Trésorerie** : import de relevés CSV, classement de transactions, rapprochement manuel avec les factures/dépenses, notes et export CSV. Aucun accès bancaire ni mot de passe n'est demandé.
- **V5.4 Actions unifiées** : une relance de communication peut créer une tâche dans l'espace entreprise (sans doublon). Après rapprochement d'un mouvement bancaire avec une facture et vérification du montant, l'utilisateur peut confirmer explicitement le règlement complet pour marquer la facture payée.
- **V5.5 Bilan & audit** : tableau de bord transversal, accès rapides et audit de cohérence en lecture seule avec export CSV.

## Tester sur PC

1. Décompresser l'archive dans un dossier.
2. Ouvrir `index.html` dans un navigateur moderne.
3. Pour le mode hors ligne/PWA, héberger le dossier sur HTTPS (GitHub Pages convient).

## Tester sur téléphone

1. Publier ou héberger temporairement cette version de test sur HTTPS.
2. Ouvrir le lien depuis le téléphone.
3. Utiliser l'option du navigateur « Ajouter à l'écran d'accueil ».

## Import CSV bancaire

Le module V5.3 accepte des fichiers CSV exportés depuis un compte bancaire. Les formats courants sont détectés : date, libellé/description, montant signé ou colonnes débit/crédit. Le séparateur `;` ou `,` est détecté. Vérifie les mouvements importés et leurs montants avant rapprochement.

- Montant positif : entrée.
- Montant négatif : sortie.
- Les doublons identiques (date, libellé, montant) sont ignorés.
- Le rapprochement est manuel : une transaction est reliée à une facture ou dépense choisie.

Le module ne se connecte pas à la banque, ne valide pas les paiements et ne remplace ni la comptabilité ni les conseils professionnels.

## Données, sauvegarde et confidentialité

- Les données sont stockées localement dans le navigateur.
- Il n'y a pas de compte, synchronisation cloud, API payante ou service externe requis.
- Utilise régulièrement l'export JSON de l'espace entreprise et conserve une copie en lieu sûr.
- L'import d'une sauvegarde remplace les données de l'espace entreprise : fais une copie avant restauration.
- Les fichiers CSV bancaires peuvent contenir des informations sensibles : ne partage pas les relevés de test avec des tiers.

## Tests automatisés

La branche V5.3 est contrôlée par GitHub Actions : syntaxe JavaScript, intégration/offline, test navigateur des modules V5.1/V5.2/V5.3, import CSV, rapprochement, export et sauvegarde. Le test automatisé ne remplace pas ton test manuel sur PC et téléphone.

## Limites de développement

- Pas de synchronisation multi-appareils.
- Pas de connexion bancaire directe.
- Pas d'envoi automatique d'e-mails/SMS.
- Pas de notifications garanties navigateur fermé.
- Pas de reconnaissance OCR/comptable certifiée ni de génération fiscale.
- Les modules restent des outils de suivi : vérifie les informations et les rapprochements.

