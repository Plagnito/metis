# Capacité des projets Métis

## Régler le plafond

Les projets sans réglage explicite conservent 200 places. Le propriétaire peut choisir un plafond de 1 à 10 000 dans la section **Tâches**. Le compteur inclut les tâches terminées et annulées. La capacité restante est visible pour les lecteurs autorisés. Un abaissement sous le nombre de tâches conservées est refusé.

Avec MCP, lire d’abord `projets_lire`, puis appeler `projets_modifier` avec `task_limit`, `expected_revision` et une clé d’idempotence. `projets_creer` accepte aussi le champ facultatif `task_limit`. `projets_journal` conserve l’ancien plafond, le nouveau, la révision et l’identité observée. `PROJECT_TASK_QUOTA` renvoie les compteurs dans `error.details.task_quota`. Réutiliser la clé uniquement pour rejouer la même configuration ou création.

`projets_taches` accepte `state` et `query` (titre, description, responsable). Conserver le même périmètre et suivre `next_cursor` jusqu’à la dernière page. Un changement de révision, de droits ou de filtre invalide la continuation. Le Web affiche au plus 40 tâches ou entrées de planning par page et revient à la première page si la révision a changé.

## Limites du serveur

- Jusqu’à 30 dépendances directes par tâche. Le parcours du graphe est itératif et indexé par ID. Le tri du planning conserve la priorité, l’échéance et l’ID parmi ses points de départ. Le budget de planification reste de 180 jours, avec la capacité quotidienne déclarée pour un seul exécutant.
- La sauvegarde reste un document SQLite JSON par projet. Le budget est de 512 000 octets, plus 8 192 octets par place configurée au-delà de 200, avec un maximum de 80 793 600 octets. Il s’applique à l’ensemble du document, y compris au planning enregistré et aux références. `PROJECT_STORAGE_QUOTA` renvoie les octets utilisés et le budget. La taille des tâches détermine si ce budget est atteint avant le plafond numérique.
- Le budget des réponses MCP reste de 15 000 octets au maximum. Une page peut contenir moins que `limit`. Une entrée qui dépasse à elle seule le budget déclenche `TRUNCATED`. Le quota d’appels reste de 120 par outil et par compte par minute. Les bornes du graphe d’ACL restent de 64 niveaux et 512 visites, indépendamment du graphe d’ordonnancement. Des projets à forte densité de références de confidentialité peuvent atteindre ces bornes plus tôt.
- La recherche globale reste fondée sur le corpus SQLite et ses ACL. La recherche locale de tâches est couverte par un test de filtrage et de continuation de page.

## Mise à jour et retour arrière

1. Sauvegarder la base via l’API de sauvegarde SQLite ou copier le fichier après arrêt du serveur et vidage du WAL. Vérifier la lisibilité de la copie avant mise à jour.
2. Sur un clone de la base, relever la révision et les IDs du projet. Qualifier la lecture, le planning et l’export avec la nouvelle version. Le réglage est un champ facultatif du document existant et ne crée aucune migration de table.
3. Après la revue et l’autorisation d’exploitation, relever `task_limit` via le formulaire propriétaire ou via MCP. Pour Métis Git, préparer la valeur de 10 000 avec la révision alors observée. Comparer les compteurs, les IDs, les dépendances et la lecture du planning avant et après.
4. En cas de retour à 0.10.2 après dépassement des anciennes bornes, conserver une sauvegarde de la base courante. L’ancienne version réapplique 200 tâches et le budget de 512 000 octets à ses écritures. Restaurer la sauvegarde pré-mise à jour pour rétablir les garanties d’écriture 0.10.2, puis rapprocher les nouvelles écritures avant une nouvelle reprise. Une restauration remplace les données par leur état au moment de la sauvegarde.

## Banc synthétique

Depuis un même checkout de la nouvelle version, exécuter `node tools/benchmark-project-capacity.cjs <checkout-version> <profil>` avec `chain`, `wide`, `mixed` ou `dense`. Chaque processus utilise une base SQLite jetable en WAL. Les tailles sont 200, 500, 1 000, 2 000, 5 000 et 10 000. Le profil dense acyclique conserve jusqu’à 30 dépendances par tâche. Les lignes sont préchargées pour mesurer des opérations sur un graphe de taille connue tout en respectant le quota d’appels. La création mesurée passe par le contrat MCP pour la dernière place. Les refus de cycle et de référence absente passent également par le contrat MCP.

Les graphes de plus de 200 tâches sont injectés pour les mesures diagnostiques sur 0.10.2, où leur création par l’API est refusée. Le scénario de planification utilise 14 jours, 240 minutes par jour et des tâches de 5 minutes. Chaque mesure utilise cinq répétitions et le p95 empirique est le maximum observé. La pagination du banc mesure deux pages consécutives, et le rendu HTML est mesuré côté serveur. Les mesures CPU et RSS concernent le processus Node. Les tailles de base et de WAL varient selon le moment des points de contrôle SQLite.

Référence 0.10.2 au commit `d05ad6f3370295a6f8eb63bb54bf060f6a125ba3`, sur le même poste Windows et la même version Node 26.12.1. Le profil dense de référence à 10 000 a dépassé le budget de 180 secondes et a été interrompu. Il a été repris jusqu’à 5 000. Le candidat a terminé les quatre profils jusqu’à 10 000 dans le budget de 768 Mio fixé pour le processus Node.

| Profil candidat à 10 000 | Création p50 / p95 | Lecture p50 / p95 | Deux pages p50 / p95 | Planning p50 / p95 | RSS maximale |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chaîne | 86 / 88 ms | 33 / 35 ms | 70 / 75 ms | 54 / 58 ms | 374 Mio |
| Large | 84 / 89 ms | 33 / 37 ms | 67 / 76 ms | 56 / 60 ms | 381 Mio |
| Mixte | 93 / 98 ms | 36 / 39 ms | 69 / 71 ms | 60 / 75 ms | 385 Mio |
| Dense | 184 / 199 ms | 76 / 79 ms | 120 / 130 ms | 116 / 139 ms | 704 Mio |

À 10 000 tâches en chaîne, le p95 du planning passe de 516 à 58 ms. En mixte, il passe de 2 876 à 75 ms. Sur le profil dense à 10 000, le document SQLite comporte 12 237 995 octets et la page HTML 66 064 octets pour 40 cartes. Ce banc qualifie le comportement sur le poste testé. La consommation maximale relevée pour le cas dense reste à prendre en compte sur la machine cible.

Mesures brutes par profil. [Chaîne avant](capacite-mesures-avant-chain.json), [large avant](capacite-mesures-avant-wide.json), [mixte avant](capacite-mesures-avant-mixed.json), [dense avant](capacite-mesures-avant-dense.json). [Chaîne après](capacite-mesures-apres-chain.json), [large après](capacite-mesures-apres-wide.json), [mixte après](capacite-mesures-apres-mixed.json), [dense après](capacite-mesures-apres-dense.json).

L’exercice `node tools/check-project-capacity-rollback.cjs <checkout-0.10.2>` a validé quatre étapes sur des copies jetables. Une base à 200 tâches a accepté sa 201e avec le candidat. La version antérieure a lu les 201 tâches mais a bloqué leur extension. La copie sauvegardée a été restaurée avec ses 200 identifiants et sa révision, puis a accepté une modification sous 0.10.2.
