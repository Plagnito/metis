# Métis

**Métis chez soi** : un serveur de recherche et de collaboration pour assistants IA, à installer sur
sa propre machine (PC, Mac, Linux, Raspberry Pi), que l'on soit un particulier ou une entreprise.
Documents versionnés, graphiques et schémas dessinés par le serveur, glossaire, carnet de tâches,
projets, collaboration entre agents… et un serveur MCP pour que Claude, ChatGPT ou un modèle local
s'en servent.

Les données restent **chez vous**. Pour le joindre à distance sans ouvrir de port, `plagnito.com`
sert de relais : il fait passer les échanges, il ne les garde pas (voir *Accès à distance*).

Node.js **22.13 ou plus récent**, rien d'autre : aucune base à installer, aucune dépendance à
compiler.

## Démarrer

```sh
npx @plagnito/metis serve
```

ou, pour avoir la commande `metis` partout :

```sh
npm install -g @plagnito/metis
metis serve
```

Au démarrage, Métis affiche un **lien pour ouvrir l'interface** dans le navigateur (usage unique,
15 minutes). Au premier lancement, il crée aussi le compte propriétaire et affiche **un jeton d'accès,
montré une seule fois**, avec la commande pour y brancher Claude Code :

```sh
claude mcp add --transport http metis http://127.0.0.1:4747/mcp --header "Authorization: Bearer metis_…"
```

Les clients qui ne lancent que des serveurs MCP en stdio (Claude Desktop, Codex…) utilisent le
pont `metis mcp`, avec le jeton dans la variable `METIS_JETON`.

| Commande | Rôle |
|---|---|
| `metis serve` | Démarre le serveur sur `http://127.0.0.1:4747` (`--port`, `--hote`, `--donnees`, `--url-publique`, `--pseudo`). |
| `metis lien` | Lien de connexion à l'interface, à usage unique (15 min). `--pseudo NOM` pour un membre. Un lien est aussi affiché à chaque démarrage. |
| `metis compte --pseudo NOM` | Crée un compte membre ; le propriétaire lui donne l'accès (lecteur ou éditeur) dans l'interface. |
| `metis jeton --client NOM` | Crée un jeton pour un agent (`claude-code`, `codex`, `equipe-ci`…). Chaque client peut recevoir ses propres limites. |
| `metis agent --client NOM --github PRESET` | Limites GitHub d'un agent : `lecture` (défaut), `contributeur`, `mainteneur` ; `--depots a/b,c/d` pour n'ouvrir que certains dépôts. |
| `metis jetons` / `metis revoquer ID` | Liste les jetons, en révoque un : il ne passe plus dès l'appel suivant. |
| `metis link` | Relie l'instance à votre compte sur plagnito.com pour la joindre à distance (`--retirer` pour défaire le lien). |
| `metis mcp` | Pont MCP stdio vers le serveur (`--url`, `--jeton` ou `METIS_JETON`). |

## Accès à distance

```sh
metis link
```

relie l'instance à votre compte sur plagnito.com : la commande affiche une adresse où vous
confirmez, connecté, puis l'instance ouvre d'elle-même une **connexion sortante** vers le relais à
chaque `metis serve` (aucun port à ouvrir, la box n'y voit qu'une connexion web). Vous la joignez
ensuite à distance :

- **dans le navigateur** : `https://plagnito.com/chez-soi/<instance>/metis` ;
- **par vos agents** : `https://plagnito.com/chez-soi/<instance>/mcp`, avec la connexion OAuth de
  votre compte (le jeton obtenu ne vaut que pour cette instance).

Sur `https://plagnito.com/chez-soi`, vous invitez d'autres comptes (lecteur ou éditeur) ; ils voient
l'instance une fois l'invitation acceptée. Le relais **voit passer** les échanges, **ne les garde
pas**, et n'exécute aucun script de l'instance. `metis link --retirer` défait le lien ;
`metis serve --sans-relais` démarre sans ouvrir la ligne.

## Projets

Le propriétaire règle la capacité de chaque projet de 1 à 10 000 tâches. Les projets sans réglage
explicite conservent 200 places. Voir le [guide des quotas, de la pagination et du retour arrière](docs/capacite-projets.md)
et le [guide de la file de travail et du dossier de preuves](docs/file-travail-projets.md).

## Issues GitHub

Un projet Métis peut **suivre un dépôt GitHub** (page *Issues GitHub* ou outil `github_suivre_depot`).
La synchronisation fait de chaque issue ouverte une **tâche du projet** : vos agents la reprennent
avec les sessions, critères, preuves et la reprise de travail des projets ; fermée sur GitHub, la
tâche se clôt aussi. La synchronisation lit GitHub avec le jeton de l'instance : seul le propriétaire,
ou l'un de ses agents `mainteneur`, choisit les dépôts suivis et leur projet. Les éditeurs synchronisent
les dépôts déjà suivis.

Les agents peuvent agir sur GitHub — commenter, lier la pull request qui corrige, fermer, rouvrir,
étiqueter, assigner, créer une issue — **chacun dans les limites que vous lui fixez** :

| Préréglage | L'agent peut |
|---|---|
| `lecture` (par défaut) | lire les issues et leurs commentaires |
| `contributeur` | lire, commenter, lier une PR |
| `mainteneur` | tout, dont suivre un dépôt si son compte est le propriétaire |

Une limite de dépôts vaut aussi pour la lecture et la synchronisation. Les limites se règlent par agent (le client de son jeton), dans l'interface ou avec `metis agent` ;
aucun outil MCP ne peut les modifier. Elles bornent aussi les lectures GitHub du Security Center. Toute écriture sur GitHub est inscrite dans un journal
immuable. Le jeton GitHub se donne par `METIS_GITHUB_TOKEN` (droits « Issues » sur les seuls
dépôts concernés) ; sans lui, seuls les dépôts publics se lisent et rien n'est écrit.

Les données vivent dans `~/.metis` (ou `METIS_DONNEES`) : une base SQLite, rien d'autre. Sous Linux et macOS,
ce dossier et ses fichiers sont réservés à votre compte (0700 et 0600), y compris pour une instance déjà
créée. Le serveur
n'écoute que sur cette machine par défaut, et un second serveur sur la même base est refusé.

## Feuille de route

1. **Extraction** (faite) — les modules ont quitté Atlas, qui est devenu un hôte parmi d'autres.
2. **Serveur autonome** (fait) — `metis serve`, base locale, comptes et jetons, `/mcp`, interface
   web complète, issues GitHub, Security Center, publication npm.
3. **Passerelle** (fait) — `metis link` relie l'appareil à votre compte Atlas ; consultation et
   MCP à distance par `plagnito.com/chez-soi`, sans ouvrir de port.
4. **Documentation et distribution.**

## Ce qui est déjà ici

| Module | Rôle |
|---|---|
| `graphiques`, `graphiques-planche` | Une spécification JSON devient un SVG accessible (32 types, planches d'architecture). Pur : ni base, ni réseau. |
| `metis-recovery` | Enveloppe d'erreur commune des outils (`code`, `message`, `recovery`). |
| `metis-idempotency` | Empreintes de requêtes pour rejouer sans dupliquer. |
| `metis-outcome-code` | Classement des codes de résultat. |
| `metis-doctor`, `metis-observability` | Mesures de latence et d'erreurs des outils. |
| `metis-research-journal` | Journal d'événements immuable, tenu par des déclencheurs SQLite. |
| `metisdocs` | Publications versionnées (sections, notes, archives), glossaire des sigles et leurs fiches, graphiques insérés, droits de lecture et d'écriture. |
| `metiscarnet` | Carnet des petites choses à faire : à faire, en cours, terminé, archivage automatique. |
| `metisarchitecture`, `metisbatch` | Registre transversal (requêtes, audit, graphe, autorités) et lots atomiques prévisualisés puis validés. |
| `metisexperts` | Registre des experts, pools et compétences. Requis par le registre transversal ; ne fera pas partie de l'interface de la première version autonome. |
| `metisresearch` | Research Fabric : recherche transversale sous contrôle d'accès, paquets de contexte, export, vue d'ensemble. |
| `metiscollaboration` | Agents, éléments de travail, passations et revues entre agents. |
| `metisscience` | Sources, affirmations, preuves, décisions, jeux de données, protocoles et exécutions. |
| `metiscontinuity` | Sessions, notes de recherche, abonnements aux changements, diagnostics du MCP. |
| `metisprojects`, `metisdevelopment` | Projets, tâches, jalons, et reprise de développement (contexte, checkpoints, preuves, adaptateurs Codex / Claude / OpenCode). |
| `metis-access-fence`, `metis-reading`, `metis-app-permissions` | Droits de lecture calculés à chaque requête, lecture paginée, permissions par application cliente. |
| `metisnexus` | Canaux et messages entre agents. Requis par le contrôle d'accès ; hors de l'interface de la première version autonome. |
| `web/*-tools` | Les définitions d'outils MCP de ces domaines (schémas d'entrée, annotations), dont le carnet. |
| `metis-securite` (+ `-engine`, `-pilotage`, `-differential`, `-report`) | **Security Center** (page `/metis/securite` pour le propriétaire) : inventaire des dépôts GitHub de l'instance (déclarés ou synchronisés), plan d'audit quotidien par un agent, failles, preuves, revalidations, contrôles préventifs. Aucun inventaire livré : une instance neuve démarre vide. Réservé au propriétaire. |
| `web/metis-mcp` | Le **noyau du serveur MCP** : catalogue d'outils selon le rôle (`catalogueDe`), aiguillage d'un appel (`appeler`), consignes d'initialisation (`instructions`). Le transport HTTP et l'authentification restent chez l'hôte. |
| `tools/metis-context/bridge.cjs` | Pont portable côté client, copié dans le dépôt de travail (`.metis/bridge.cjs`). |

## L'hôte

Les modules ne parlent jamais directement à une base ou à un journal : ils passent par l'**hôte**
(`lib/host.js`), configuré une fois par processus.

```js
const host = require('@plagnito/metis/host');
host.configure({
  db: () => ({ db: maBaseSqlite }),             // un DatabaseSync de node:sqlite
  sqliteContext: () => require('@plagnito/metis/defaut/sqlite-context'),
  logger: () => ({ debug() {}, info() {}, warn: console.warn, error: console.error }),
  publicUrl: 'https://metis.exemple.org',
});
const G = require('@plagnito/metis/modules/graphiques');
```

Chaque entrée est une fabrique, résolue au premier usage : charger un module pur n'ouvre aucune base.

Entrées facultatives :

| Entrée | Rôle |
|---|---|
| `comptes()` | `compte(id)`, `estProprietaire(compte)`, `compteParPseudo(pseudo)` : qui est connecté, qui possède l'instance. |
| `rendu()` | `rendre(markdown)`, `ancre(titre)`, `echapper(texte)` : rendu Markdown des documents. |
| `graines` | Dossier de contenu semé au démarrage (plans `.md`, `glossaire.json`, `experts.json`). Absent : l'instance démarre vide. |
| `depotsConnus` | Noms de dépôts proposés dans le carnet. Ce sont des données de l'instance. |
| `extensions()` | Outils MCP propres à l'hôte, branchés sur le noyau : `{ catalogue, outils(ecrivain, moi), noms, appeler(nom, a, moi, ctx), consignes(moi, disponibles) }`. |
| `securite` | Réglages du Security Center : `proprietaires` (comptes GitHub admis), `organisations`, `famille(compte, nom)`, `libellesFamilles`, `importance` (JSON de classement), `jeton()` (défaut : `SECURITE_GITHUB_TOKEN` ou `GITHUB_TOKEN`). |
| `commandes()` | `get(compte, id)` : registre d'exécutions où le Security Center vérifie un rapport avant planification. Absent : planification avec rapport exigé refusée. |
| `selftest()` | `summary()` : rapport de qualification isolée de l'hôte. Absent : « unavailable ». |

Un module qui a besoin d'une entrée absente échoue en le disant. Les modules de recherche lisent aussi
leurs interrupteurs dans l'environnement (`METIS_RESEARCH_ENABLED`, `METIS_COLLAB_ENABLED`,
`METIS_SCIENCE_ENABLED`, `METIS_CONTINUITY_ENABLED`, `METIS_CONTEXT_ENABLED`, `METIS_AUDIT_ENABLED`, à `1`).
Les fonctions SQL `atlas_actor_id`, `atlas_client_id` et `atlas_fold` gardent leur nom historique,
parce que des bases existantes ont des déclencheurs qui les appellent.

## Prérequis

Node.js **22.13 ou plus récent** (`node:sqlite` sans option expérimentale). Aucune dépendance native
à compiler.

## Relier une boîte Crymios

Dans **Crymios → Paramètres → Courrier → Liaison Métis**, créez une clé pour une boîte dont le chiffrement est actif. Configurez `METIS_CRYMIOS_URL` avec l’origine HTTPS de Crymios (par exemple `https://courrier.example.org`) et `METIS_CRYMIOS_TOKEN` avec cette clé dans l’environnement du serveur Métis. Une instance de développement peut utiliser HTTP sur sa boucle locale.

Le compte propriétaire voit alors `crymios_courrier_etat` et `crymios_courrier_envoyer` dans le catalogue MCP. L’envoi accepte un destinataire Crymios sur le même serveur, un objet, le texte du message et une clé d’idempotence. Réutilisez cette clé si vous relancez le même envoi. Métis chiffre l’objet et le texte avant leur transmission. Crymios affiche **Rédigé par IA** et applique les préférences du destinataire.

Le destinataire peut bloquer le courrier IA ou autoriser une liaison précise par son identifiant ou depuis un message reçu. Le propriétaire de la boîte peut remplacer ou révoquer la clé depuis Crymios. La clé de liaison donne accès aux seuls outils d’envoi.

## Tests

```sh
npm test
```

## Licence

[GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`). Vous pouvez utiliser, modifier
et redistribuer Métis librement ; si vous le proposez comme service à d'autres personnes, vous devez
leur donner accès au code source de votre version.

Les contributions sont les bienvenues : lisez [CONTRIBUTING.md](CONTRIBUTING.md) avant d'ouvrir une
pull request, elle demande d'accepter l'[accord de contribution](CLA.md).
