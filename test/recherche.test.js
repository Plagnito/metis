'use strict';

// Le nœud recherche / collaboration / projets / développement / continuité tourne SANS
// Atlas : base en mémoire, comptes factices, adresse publique propre à l'instance, et un
// hôte qui ne fournit ni extension MCP ni rapport de qualification. Les adresses rendues
// doivent être celles de l'instance, jamais plagnito.com.
for (const f of ['RESEARCH', 'COLLAB', 'CONTEXT', 'AUDIT', 'SCIENCE', 'CONTINUITY']) process.env['METIS_' + f + '_ENABLED'] = '1';
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const host = require('../lib/host');
const contexte = require('../lib/defaut/sqlite-context');

let n = 0, cle = 0;
const ok = (titre, fn) => { fn(); n++; console.log('  ✅ ' + titre); };

const db = new DatabaseSync(':memory:');
contexte.register(db);
const COMPTES = { 1: { id: 1, pseudo: 'proprio', active: 1 }, 2: { id: 2, pseudo: 'lectrice', active: 1 } };
const echapper = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
host.configure({
  db: () => ({ db }),
  sqliteContext: () => contexte,
  logger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
  comptes: () => ({
    compte: id => COMPTES[id] || null,
    estProprietaire: c => c.id === 1,
    compteParPseudo: p => Object.values(COMPTES).find(c => c.pseudo === p) || null,
  }),
  rendu: () => ({ rendre: t => ({ html: '<p>' + echapper(t) + '</p>', titres: [] }), ancre: t => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-'), echapper }),
  publicUrl: 'https://metis.exemple.org',
});

const M = require('../lib/modules/metisdocs');
const J = require('../lib/modules/metis-research-journal');
const R = require('../lib/modules/metisresearch');
const C = require('../lib/modules/metiscollaboration');
const P = require('../lib/modules/metisprojects');
const D = require('../lib/modules/metisdevelopment');
const K = require('../lib/modules/metiscontinuity');
const PROPRIO = 1;

const donnees = r => { assert(r && r.ok, JSON.stringify(r && r.error)); return r.data; };
const appeler = (module, nom, args = {}, user = PROPRIO) => J.withIdentity(user, 'essai', () => module.call(nom, { max_tokens: 15000, ...args }, user));
const ecrire = (module, nom, args) => donnees(appeler(module, nom, { expected_revision: 0, idempotency_key: 'essai-' + (++cle), ...args }));

M.init();
M.accorder(PROPRIO, 'lectrice');

// État d'une base issue d'une version qui stocke encore les notes dans le projet.
const legacyId = 'project:fixture-notes';
const legacyNotes = Array.from({ length: 200 }, (_, index) => ({
  id: 'project_note:fixture-' + index,
  kind: index === 199 ? 'session' : 'note',
  title: 'Témoin immuable ' + index,
  body: 'é'.repeat(1000),
  created_at: '2026-11-30T12:00:00.000Z',
  author: 'agent:historique',
}));
db.exec(`CREATE TABLE metis_projects (
  id TEXT PRIMARY KEY, owner_account INTEGER NOT NULL, owner_agent TEXT NOT NULL,
  visibility TEXT NOT NULL, data TEXT NOT NULL, revision INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
db.prepare('INSERT INTO metis_projects VALUES(?,?,?,?,?,?,?,?)').run(legacyId, PROPRIO, 'agent:historique', 'metis_readers',
  JSON.stringify({ title: 'Projet à saturation', goal: 'Fixture de migration', state: 'active', priority: 'normal',
    tags: [], due_on: null, next_action: 'Reprendre', links: [], tasks: [], milestones: [], notes: legacyNotes }),
  407, legacyNotes[0].created_at, legacyNotes[0].created_at);

ok('un agent s’enregistre (collaboration)', () => {
  donnees(appeler(C, 'register_agent', { label: 'Agent d’essai', idempotency_key: 'agent-1' }));
});

let projet;
ok('le propriétaire crée un projet', () => {
  projet = ecrire(P, 'projets_creer', { title: 'Programme portable', goal: 'Reprendre le travail sans l’ancienne conversation' }).project;
  assert.match(projet.id, /^project:/);
});

ok('la file de travail assemble tâches, dépendances, session et prochaine action versionnée', () => {
  let project = ecrire(P, 'projets_creer', { title: 'File de travail', goal: 'Reprendre par priorité', visibility: 'metis_readers', next_action: 'Relire la recette' }).project;
  const project_id = project.id;
  const create = args => {
    const result = ecrire(P, 'projets_tache_creer', { project_id, expected_revision: project.revision, ...args });
    project = result.project;
    return result.task;
  };
  const gate = create({ title: 'Approbation', state: 'review' });
  const blocked = create({ title: 'Lot en attente', state: 'ready', priority: 'urgent', depends_on: [gate.id] });
  const ready = create({ title: 'Recette immédiate', state: 'ready', expected_result: 'Rapport', acceptance_criteria: [{ id: 'check', title: 'Relire le rapport', kind: 'manual' }] });
  const read = (args, user) => appeler(P, 'projets_file_travail', { project_id, on: '2026-01-05', ...args }, user);
  const first = read({ limit: 1 });
  const firstTask = donnees(first).items[0];
  assert.equal(firstTask.id, blocked.id);
  assert.equal(firstTask.queue_state, 'blocked');
  assert.equal(firstTask.actionable, false);
  assert.deepEqual(firstTask.remaining_dependencies, [{ id: gate.id, title: 'Approbation', state: 'review' }]);
  assert.deepEqual(firstTask.session, { state: 'not_recorded' });
  const second = donnees(read({ cursor: first.next_cursor })).items[0];
  assert.equal(second.id, ready.id);
  assert.equal(second.actionable, true);
  assert.equal(second.expected_proof.expected_result, 'Rapport');
  assert.equal(second.next_action, null);
  create({ title: 'Autre tâche prête', state: 'ready' });
  assert.equal(read({ cursor: first.next_cursor }).error.code, 'STALE_CURSOR');
  ecrire(D, 'projets_configurer_contexte', { project_id, repositories: [{ id: 'fixture', url: 'https://example.test/fixture', subdir: '.' }], modules: [] });
  const checkout = { repository_id: 'fixture', branch: 'main', commit: 'a'.repeat(40), dirty: false, dirty_hash: null, workspace_key: 'b'.repeat(64) };
  const lease = ecrire(D, 'projets_session', { project_id, task_id: ready.id, action: 'acquire', checkout, harness: 'fixture' }).session;
  const checkpoint = ecrire(D, 'projets_checkpoint', { project_id, task_id: ready.id, source: checkout, title: 'Recette', changes: [], blockers: [], next_action: 'Lire les résultats' }).checkpoint;
  const attached = donnees(read({ state: 'ready', query: 'immédiate' })).items[0];
  assert.equal(attached.session.id, lease.id);
  assert.equal(attached.session.state, 'active');
  assert.equal(attached.next_action.record_id, checkpoint.id);
  assert.equal(attached.next_action.checkout_freshness, 'unknown');
  assert.deepEqual(donnees(read({ state: 'ready', query: 'immédiate' }, 2)).items[0].session, { state: 'not_accessible' });
  const legacy = [appeler(P, 'projets_lire', { project_id }), appeler(P, 'projets_taches', { project_id, limit: 100 }),
    appeler(D, 'projets_session', { project_id, action: 'status' }), appeler(D, 'projets_checkpoints', { project_id, limit: 100 })];
  const queue = read({ limit: 100 });
  const bytes = result => Buffer.byteLength(JSON.stringify(result));
  assert(legacy.every(result => result.ok && !result.next_cursor));
  assert.equal(donnees(queue).items.length, 3);
  console.log('  File de travail, octets JSON hors transport : ' + legacy.reduce((sum, result) => sum + bytes(result), 0)
    + ' en 4 appels → ' + bytes(queue) + ' en 1 appel.');
  const note = ecrire(P, 'projets_note_ajouter', { project_id, task_id: ready.id, expected_revision: project.revision,
    title: 'Journal de recette', body: 'Contenu textuel de la recette' });
  project = note.project;
  const otherNote = ecrire(P, 'projets_note_ajouter', { project_id, task_id: blocked.id, expected_revision: project.revision,
    title: 'Autre note privée de la tâche', body: 'Autre contenu' });
  project = otherNote.project;
  const proof = ecrire(D, 'projets_preuve_ajouter', { project_id, task_id: ready.id, report: {
    kind: 'manual', criterion_ids: ['check'], source: checkout, decision: 'approve', executed_at: '2026-01-05T00:00:00.000Z',
    artifacts: [{ path: 'logs/tap.txt', sha256: 'c'.repeat(64) }],
  } }).evidence;
  const dossier = (args, user) => appeler(D, 'projets_dossier_preuves', { project_id, task_id: ready.id, ...args }, user);
  let current = dossier({ limit: 1 });
  const items = [];
  for (;;) {
    items.push(...donnees(current).items);
    if (!current.next_cursor) break;
    current = dossier({ limit: 1, cursor: current.next_cursor });
  }
  assert.equal(items.length, 4);
  assert(!items.some(item => item.id === otherNote.note.id));
  assert.equal(items.find(item => item.kind === 'note').id, note.note.id);
  assert.equal(items.find(item => item.kind === 'checkpoint').id, checkpoint.id);
  const indexedProof = items.find(item => item.kind === 'evidence');
  assert.equal(indexedProof.id, proof.id);
  assert.equal(indexedProof.task_contract, 'matching');
  assert.equal(indexedProof.independently_verified, false);
  assert.deepEqual(indexedProof.artifacts, [{ path: 'logs/tap.txt', sha256: 'c'.repeat(64), provenance: 'reported', bytes_available: false }]);
  assert.equal(donnees(appeler(P, 'projets_notes', { project_id, task_id: ready.id })).items.length, 1);
  assert.equal(donnees(appeler(P, 'projets_journal', { project_id, task_id: ready.id })).items.length, 1);
  const stale = dossier({ limit: 1 });
  const addedNote = ecrire(P, 'projets_note_ajouter', { project_id, task_id: ready.id, expected_revision: project.revision,
    title: 'Note reçue pendant la lecture', body: 'Note additionnelle' });
  project = addedNote.project;
  assert.equal(dossier({ cursor: stale.next_cursor }).error.code, 'STALE_CURSOR');
  ecrire(P, 'projets_modifier', { project_id, expected_revision: project.revision, visibility: 'private' });
  assert.equal(read({ state: 'ready' }, 2).error.code, 'NOT_FOUND');
  assert.equal(dossier({}, 2).error.code, 'NOT_FOUND');
  assert.equal(appeler(P, 'projets_notes', { project_id, task_id: ready.id }, 2).error.code, 'NOT_FOUND');
  ecrire(D, 'projets_session', { project_id, action: 'release', session_id: lease.id, expected_revision: lease.revision });
});

ok('parcourt un ancien projet puis augmente sa capacité sans perdre les tâches', () => {
  const projectId = 'project:fixture-tasks';
  const stamp = '2026-01-05T00:00:00.000Z';
  const original = Array.from({ length: 200 }, (_, index) => ({
    id: 'task:fixture-' + index, revision: 1, title: 'Étape ' + index, description: index > 195 ? 'Livraison' : 'Préparation',
    assignee: '', state: 'ready', priority: 'normal', depends_on: index ? ['task:fixture-' + (index - 1)] : [], checklist: [],
    estimate_minutes: 5, spent_minutes: 0, updated_at: stamp,
  }));
  db.prepare('INSERT INTO metis_projects VALUES(?,?,?,?,?,?,?,?)').run(projectId, PROPRIO, 'agent:historique', 'metis_readers',
    JSON.stringify({ title: 'Projet historique', goal: 'Capacité par projet', state: 'active', priority: 'normal',
      tags: [], due_on: null, next_action: '', links: [], tasks: original, milestones: [] }), 200, stamp, stamp);
  const lire = (name, args = {}, user) => appeler(P, name, { project_id: projectId, ...args }, user);
  assert.deepEqual(donnees(lire('projets_lire')).task_quota, { used: 200, limit: 200, remaining: 0, maximum: 10000 });
  const full = lire('projets_tache_creer', { title: '201', expected_revision: 200, idempotency_key: 'full-task' });
  assert.equal(full.error.code, 'PROJECT_TASK_QUOTA');
  assert.equal(full.error.details.task_quota.remaining, 0);
  const before = lire('projets_taches', { state: 'ready', query: 'livraison', limit: 2 });
  assert.deepEqual(donnees(before).items.map(t => t.id), original.slice(196, 198).map(t => t.id));
  assert.equal(before.data.total, 4);
  assert.equal(before.data.items[0].actionable, false);
  assert.equal(before.data.items[0].blocking_ids[0], original[195].id);
  assert.deepEqual(donnees(lire('projets_taches', { state: 'ready', query: 'livraison', cursor: before.next_cursor })).items.map(t => t.id), original.slice(198).map(t => t.id));
  const settings = { task_limit: 10000, expected_revision: 200, idempotency_key: 'task-limit-large' };
  assert.equal(lire('projets_modifier', settings, 2).error.code, 'PERMISSION_DENIED');
  const audit = donnees(lire('projets_modifier', settings));
  assert.deepEqual(audit.task_limit_change, { previous: 200, current: 10000 });
  assert.equal(donnees(lire('projets_modifier', settings)).project.revision, 201);
  assert.equal(lire('projets_taches', { state: 'ready', query: 'livraison', cursor: before.next_cursor }).error.code, 'STALE_CURSOR');
  const creation = donnees(lire('projets_tache_creer', { title: 'Étape ajoutée', expected_revision: 201, idempotency_key: 'task-201' }));
  assert.equal(creation.project.task_quota.used, 201);
  assert.equal(lire('projets_modifier', { task_limit: 200, expected_revision: 202, idempotency_key: 'task-limit-reduced' }).error.code, 'FAILED_PRECONDITION');
  assert.deepEqual(JSON.parse(P.get(PROPRIO, projectId).data).tasks.slice(0, 200), original);
  const planArgs = { start_on: '2026-01-05', daily_minutes: 60, horizon_days: 2 };
  const proposal = lire('projets_planifier', { ...planArgs, limit: 1 });
  assert.equal(donnees(proposal).scheduled, 24);
  assert.equal(proposal.data.excluded, 177);
  assert.equal(proposal.data.items[0].task_id, original[0].id);
  assert.equal(donnees(lire('projets_planifier', { ...planArgs, cursor: proposal.next_cursor })).items[0].task_id, original[1].id);
  const applied = donnees(lire('projets_appliquer_plan', { ...planArgs,
    plan_hash: proposal.data.plan_hash, expected_revision: 202, idempotency_key: 'capacity-apply-plan' }));
  assert.equal(applied.scheduled, 24);
  const html = require('../lib/web/metis-project-pages').detail(P.get(PROPRIO, projectId), 2, { taches_page: '5', taches_revision: '203' });
  assert.match(html, /Page 5 sur 6/);
  assert.match(html, /<h4>Étape 160<\/h4>/);
  assert.doesNotMatch(html, /name="task_limit"/);
  assert.equal([...html.matchAll(/<article class="project-task">/g)].length, 40);
});

ok('la recherche transversale retrouve le projet avec une adresse de l’instance', () => {
  const r = donnees(appeler(R, 'search_everything', { query: 'portable', kinds: ['project'] }));
  assert(r.results.length >= 1, JSON.stringify(r));
  const url = JSON.stringify(r.results);
  assert.match(url, /https:\/\/metis\.exemple\.org\/metis\/projets\//);
  assert.doesNotMatch(url, /plagnito\.com/);
});

ok('un document publié est retrouvé, son lien pointe vers l’instance', () => {
  const pub = M.publier(PROPRIO, { titre: 'Journal de bord', corps: '## Contexte\n\nUne note de recherche assez longue pour passer les contrôles.', categorie: 'Note' }, { auteur: 'proprio' });
  assert.equal(pub.ok, true, pub.error);
  const r = donnees(appeler(R, 'search_everything', { query: 'bord', kinds: ['document'] }));
  assert(r.results.length >= 1, JSON.stringify(r));
  assert.doesNotMatch(JSON.stringify(r), /plagnito\.com/);
});

ok('l’adaptateur OpenCode vise le MCP de l’instance', () => {
  const a = donnees(appeler(D, 'projets_adaptateur', { project_id: projet.id, harness: 'opencode' }));
  assert.equal(a.remote_configuration.mcp.servers.metis.url, 'https://metis.exemple.org/mcp');
  assert.match(a.bridge_url, /^https:\/\/metis\.exemple\.org\/metis\/projets\//);
  assert.match(a.bridge_sha256, /^[a-f0-9]{64}$/);
  assert(a.setup_commands.every(c => !c.includes('plagnito')));
});

ok('les diagnostics lisent le catalogue du paquet ; sans rapport de l’hôte, « unavailable »', () => {
  const d = donnees(appeler(K, 'mcp_diagnostics', { limit: 100 }));
  assert(d.items.length > 0);
  assert(d.items.some(i => i.tool === 'mcp_diagnostics'));
  assert.equal(d.selftest.status, 'unavailable');
});

ok('une lectrice ne voit pas le projet privé du propriétaire', () => {
  const r = donnees(appeler(R, 'search_everything', { query: 'portable', kinds: ['project'] }, 2));
  assert.equal(r.results.length, 0);
});

ok('migre le quota historique et reprend les écritures sous CAS sans perdre les notes', () => {
  const first = donnees(appeler(P, 'projets_lire', { project_id: legacyId }));
  assert.equal(first.revision, 407);
  assert.deepEqual(first.note_quota, { used: 200, limit: 200, remaining: 0, near_limit: true });
  assert.equal(P.childContainer(legacyNotes[0].id).data, JSON.stringify(legacyNotes[0]));
  assert.equal(db.prepare('SELECT json_type(data,\'$.notes\') AS notes FROM metis_projects WHERE id=?').get(legacyId).notes, 'array');
  require('../lib/modules/metis-project-notes').install();
  assert.throws(() => db.prepare('DELETE FROM metis_project_notes WHERE id=?').run(legacyNotes[0].id), /Immutable project note/);

  const request = { project_id: legacyId, expected_revision: 407, idempotency_key: 'note-reprise', title: 'Reprise après quota', body: 'Note synthétique' };
  const refused = appeler(P, 'projets_note_ajouter', request);
  assert.equal(refused.error.code, 'PROJECT_NOTE_QUOTA');
  assert.deepEqual(refused.error.details.note_quota, first.note_quota);
  M.accorder(PROPRIO, 'lectrice', 'editeur');
  donnees(appeler(C, 'register_agent', { label: 'Autre compte', idempotency_key: 'agent-2' }, 2));
  const modify = { project_id: legacyId, expected_revision: 407, idempotency_key: 'quota-fixture', note_limit: 201 };
  assert.equal(appeler(P, 'projets_modifier', modify, 2).error.code, 'PERMISSION_DENIED');
  assert.equal(appeler(P, 'projets_modifier', { ...modify, note_limit: 199 }).error.code, 'FAILED_PRECONDITION');
  const raised = donnees(appeler(P, 'projets_modifier', modify));
  assert.deepEqual(raised.note_limit_change, { previous: 200, current: 201 });
  assert.equal(db.prepare('SELECT json_type(data,\'$.notes\') AS notes FROM metis_projects WHERE id=?').get(legacyId).notes, null);
  const resumedRequest = { ...request, expected_revision: raised.project.revision, kind: 'session' };
  const resumed = donnees(appeler(P, 'projets_note_ajouter', resumedRequest));
  assert.equal(resumed.project.notes, 201);
  assert.equal(donnees(appeler(P, 'projets_note_ajouter', resumedRequest)).note.id, resumed.note.id);
  assert.equal(appeler(P, 'projets_note_ajouter', { ...resumedRequest, idempotency_key: 'other-client-write' }).error.code, 'REVISION_CONFLICT');
  assert.equal(appeler(P, 'projets_note_ajouter', { ...resumedRequest, idempotency_key: 'new-revision-write', expected_revision: resumed.project.revision }).error.code, 'PROJECT_NOTE_QUOTA');

  const args = { project_id: legacyId, kind: 'session', limit: 1 };
  const page1 = appeler(P, 'projets_notes', args);
  const page2 = donnees(appeler(P, 'projets_notes', { ...args, cursor: page1.next_cursor }));
  assert.equal(donnees(page1).items[0].id, legacyNotes[199].id);
  assert.equal(page2.items[0].id, resumed.note.id);
  assert.equal(page2.has_more, false);
  assert.equal(donnees(appeler(D, 'projets_ouvrir', { project_id: legacyId })).items.at(-1).id, resumed.note.id);
  assert.equal(donnees(appeler(R, 'search_everything', { query: 'Reprise après quota', kinds: ['project_note'] }, 2)).results[0].id, resumed.note.id);
  const html = require('../lib/web/metis-project-pages').detail(P.get(PROPRIO, legacyId), PROPRIO);
  assert.match(html, /201 \/ 201 notes utilisées/);
  assert.match(html, /notes_page=2#notes/);
  assert.match(html, /Reprise après quota/);
  assert.doesNotMatch(html, /Témoin immuable 0</);
});

console.log(`recherche : ${n} vérifications`);
