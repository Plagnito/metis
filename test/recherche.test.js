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
