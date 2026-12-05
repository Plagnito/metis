# File de travail d’un projet Métis

`projets_file_travail` réunit en lecture seule les tâches prêtes, en cours ou bloquées d’un projet. Il utilise le même calcul de disponibilité que `projets_taches` et `projets_prochaines_actions`. Les lignes sont ordonnées par priorité, échéance et identifiant.

- `state` conserve l’état enregistré. `queue_state` vaut `blocked` lorsqu’il reste une dépendance ouverte, avec son identifiant et son état dans `remaining_dependencies`. Une dépendance en `review` signale une revue enregistrée. `actionable` tient aussi compte de l’état du projet et de la date de départ.
- `session` décrit uniquement un bail d’écriture enregistré pour la tâche. Un bail à l’échelle du projet apparaît dans `project_session`. `not_accessible` est uniforme pour un lecteur auquel la session n’est pas montrée. Aucun de ces états ne confère un droit d’exécution.
- `expected_proof` reprend les critères et le résultat attendu déclarés. `next_action` provient du dernier checkpoint lisible qui correspond au contrat courant de la tâche. Sans checkout fourni, la fraîcheur du code reste inconnue. `project_next_action` provient du projet.
- Envoyer `project_id` et, au besoin, `state` (`ready`, `in_progress` ou `blocked`), `query`, `on` et `limit`. Poursuivre `next_cursor` avec la même sélection et les droits courants. Une modification du projet, du journal Métis ou de l’état du bail reçu invalide la continuation. `STALE_CURSOR` demande de recommencer à la première page.

Sur la fixture `test/recherche.test.js`, trois tâches candidates ont été lues en un appel (2 166 octets JSON hors transport). Le parcours `projets_lire`, `projets_taches`, `projets_session` et `projets_checkpoints` prenait quatre appels (6 076 octets) pour réunir les données de départ.
