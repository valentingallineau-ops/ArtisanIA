# ArtisanIA V6 — Agent de contact

## Fonctionnalités livrées dans cette première intégration
- Boîte de réception locale des demandes.
- Saisie des demandes reçues par téléphone, email ou formulaire externe.
- Qualification initiale par mots-clés (priorité normale, haute ou urgente).
- Questions complémentaires proposées selon le métier détecté (fuite/eau, toiture, chauffage, électricité).
- Brouillon d'accusé de réception personnalisable, à relire avant envoi.
- Détection d'un client existant par email ou téléphone.
- Création automatique d'un prospect dans le CRM local si le contact n'existe pas.
- Création d'une tâche de rappel liée au contact dans le CRM.
- Statuts, notes internes, export JSON et fiche de demande copiable.
- Stockage local, sans abonnement ni API payante.

## Limites techniques à connaître
Cette version de l'application est une PWA statique hébergée sur GitHub Pages. L'agent fonctionne dans l'espace entreprise de l'artisan et relie les demandes au CRM du même navigateur/appareil.

Le véritable widget public connecté au site d'un artisan, la synchronisation entre appareils, la réception automatique d'emails/appels et l'envoi automatique de messages nécessitent un service serveur sécurisé (authentification, stockage centralisé, protection anti-spam et gestion des consentements). Ces fonctions ne sont pas simulées comme si elles étaient déjà opérationnelles. Les réponses proposées sont des brouillons et ne sont jamais envoyées sans action humaine.

## Test
Ouvrir l'espace entreprise puis « Agent de contact ». Créer une demande de test contenant « fuite urgente », vérifier sa priorité, la création du prospect dans Prospects, puis utiliser « Créer une tâche de rappel ».