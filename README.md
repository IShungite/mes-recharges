# Mes recharges

Planificateur de recharge pour voiture électrique : compare le prix et le temps des bornes sur autoroute et hors autoroute, péages compris.

Page : https://ishungite.github.io/mes-recharges/

- Aucun compte ni serveur : réglages, prix et trajets restent dans le navigateur.
- Bornes : fichier national IRVE et OpenStreetMap (via Opendatasoft). Adresses : Photon et Géoplateforme IGN. Itinéraires : OSRM, ou Valhalla pour éviter les péages. Tronçons payants : Valhalla. Carte : IGN. Voitures : EV Database.
- Les péages, la consommation et la courbe de charge (MG4 EV 2026, 64 kWh) sont des estimations.

Tests du calcul : `node test.js`
