# File de travail d’un projet Métis

`projets_file_travail` réunit en lecture seule les tâches prêtes, en cours ou bloquées d’un projet. Il utilise le même calcul de disponibilité que `projets_taches` et `projets_prochaines_actions`. Les lignes sont ordonnées par priorité, échéance et identifiant.

- `state` conserve l’état enregistré. `queue_state` vaut `blocked` lorsqu’il reste une dépendance ouverte, avec son identifiant et son état dans `remaining_dependencies`. Une dépendance en `review` signale une revue enregistrée. `actionable` tient aussi compte de l’état du projet et de la date de départ.
- `session` décrit uniquement un bail d’écriture enregistré pour la tâche. Un bail à l’échelle du projet apparaît dans `project_session`. `not_accessible` est uniforme pour un lecteur auquel la session n’est pas montrée. Aucun de ces états ne confère un droit d’exécution.
- `expected_proof` reprend les critères et le résultat attendu déclarés. `next_action` provient du dernier checkpoint lisible qui correspond au contrat courant de la tâche. Sans checkout fourni, la fraîcheur du code reste inconnue. `project_next_action` provient du projet.
- Envoyer `project_id` et, au besoin, `state` (`ready`, `in_progress` ou `blocked`), `query`, `on` et `limit`. Poursuivre `next_cursor` avec la même sélection et les droits courants. Une modification du projet, du journal Métis ou de l’état du bail reçu invalide la continuation. `STALE_CURSOR` demande de recommencer à la première page.

Sur la fixture `test/recherche.test.js`, trois tâches candidates ont été lues en un appel (2 166 octets JSON hors transport). Le parcours `projets_lire`, `projets_taches`, `projets_session` et `projets_checkpoints` prenait quatre appels (6 076 octets) pour réunir les données de départ.

## Dossier de preuves

`projets_dossier_preuves` indexe les notes, les checkpoints, les révisions d’une tâche et les rapports de validation qui lui sont rattachés. Fournir `project_id` et `task_id` et, pour cibler une source, `kind`. Conserver filtres et budget en suivant `next_cursor`. Une page peut être invalidée par un changement des données ou des droits.

Chaque entrée indique sa provenance et l’outil de détail. `projets_notes` et `projets_journal` acceptent désormais `task_id`. Dans un rapport, l’empreinte d’un artefact est celle déclarée par l’auteur. Le fichier et les arguments d’exécution ne sont pas redistribués dans l’index. `task_contract` compare le contrat enregistré au contrat courant, et `independently_verified` reprend la déclaration du serveur.

### Journaux Workspace

Le connecteur Atlas expose `workspace_task_evidence` quand le Lab est disponible et que le client dispose de l’autorisation requise. Fournir le couple `task.project_id` et `task.task_id` indiqué par le dossier principal. La recherche couvre les Workspaces de ce client. Un `workspace_id` et sa `revision` peuvent limiter la sélection. Poursuivre `next_offset` en renvoyant `snapshot_sha256`. `STALE_CURSOR` demande de recommencer à zéro.

Une note de validation `workspace_note_append` peut préciser le `job_id` d’un job terminé appartenant au même Workspace et à la révision de la note. Le Lab vérifie cette relation et conserve le reçu qu’il observe au moment de la note. L’index restitue les références, les états enregistrés et les empreintes disponibles. Les identifiants cités dans le texte des notes historiques restent des références déclaratives. Ils peuvent être vérifiés au Lab avant export.

Pour un couple `workspace_id` et `job_id` attesté et accessible dans le Lab, demander `workspace_export` en mode `job_results` avec une clé d’idempotence. Cet export crée une archive temporaire au nom du client autorisé. Suivre `workspace_export_read` à partir de l’offset zéro, vérifier l’identifiant d’archive, l’empreinte et la taille sur chaque page, puis vérifier le SHA-256 du ZIP reconstitué avant de lire `logs.txt`. Le fichier garde les octets du journal, dont l’ordre et les fins de ligne. L’accès au projet Métis seul ne donne pas accès à l’archive Workspace.

La recette Atlas `test_job_results_export_preserves_922_tap_lines_and_workspace_acl` a reconstitué un TAP synthétique de 922 lignes en quatre lectures d’archive, après un appel de préparation. Elle a comparé les empreintes du ZIP et du journal et a vérifié le refus d’un autre client pour la création et la lecture. Cette recette utilise le chemin d’export, qui restitue le journal complet. La vue `workspace_logs` fournit des pages de lignes bornées et peut raccourcir les lignes longues.
