'use strict';

// Le Security Center tourne SANS Atlas et sans aucun inventaire livré : l'instance déclare
// ses comptes GitHub, ses dépôts entrent par déclaration, rien de Plagni/Plagnito n'existe.
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const host = require('../lib/host');
const contexte = require('../lib/defaut/sqlite-context');

let n = 0;
const ok = async (titre, fn) => { await fn(); n++; console.log('  ✅ ' + titre); };

const db = new DatabaseSync(':memory:');
contexte.register(db);
let jeton = '';
const COMPTES = { 1: { id: 1, pseudo: 'proprio', active: 1 }, 2: { id: 2, pseudo: 'lectrice', active: 1 } };
host.configure({
  db: () => ({ db }),
  sqliteContext: () => contexte,
  logger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
  comptes: () => ({
    compte: id => COMPTES[id] || null,
    estProprietaire: c => c.id === 1,
    compteParPseudo: p => Object.values(COMPTES).find(c => c.pseudo === p) || null,
  }),
  rendu: () => ({ rendre: t => ({ html: '<p>' + t + '</p>', titres: [] }), ancre: t => t, echapper: t => t }),
  publicUrl: 'https://metis.exemple.org',
  securite: { proprietaires: ['mon-equipe'], jeton: () => jeton },
});

const M = require('../lib/modules/metisdocs');
const S = require('../lib/modules/metis-securite');
const T = require('../lib/web/metis-securite-tools');
const R = require('../lib/modules/metis-securite-report');
M.init();
M.accorder(1, 'lectrice');
const texte = r => r.structuredContent || JSON.parse(r.content[0].text);

(async () => {
  await ok('une instance neuve démarre sans aucun dépôt', () => {
    S.init();
    assert.equal(S.etatDepots().length, 0);
  });

  await ok('les dépôts entrent par déclaration, pour les comptes de l’instance seulement', () => {
    assert.equal(S.declarerDepots(1, { depots: [{ nom_complet: 'mon-equipe/site', public: true }] }).ok, true);
    assert.throws(() => S.declarerDepots(1, { depots: [{ nom_complet: 'Plagni/atlas' }] }), /mon-equipe\/<dépôt>/);
    const d = S.etatDepots();
    assert.deepEqual(d.map(x => x.nom_complet), ['mon-equipe/site']);
    assert.equal(d[0].famille, 'apps');
    assert.equal(d[0].importance.niveau, 'actif');
  });

  await ok('les outils sont réservés au propriétaire ; les textes ne citent que les comptes de l’instance', () => {
    assert(T.tools(1).length > 10);
    assert.equal(T.tools(2).length, 0);
    const refus = texte(T.call('securite_etat', {}, 2));
    assert.equal(refus.error.code, 'PERMISSION_DENIED');
    assert.doesNotMatch(JSON.stringify(T.tools(1)), /Plagni|plagnito/);
    assert.match(JSON.stringify(T.tools(1)), /mon-equipe/);
  });

  await ok('l’état du jour se lit par l’outil MCP', () => {
    const e = texte(T.call('securite_etat', {}, 1));
    assert.equal(e.ok, true, JSON.stringify(e));
    assert.equal(e.resume.depots, 1);
  });

  await ok('sans jeton, la synchronisation dit qu’elle est partielle au lieu d’inventer', async () => {
    const appels = [];
    const r = await S.synchroniserDepots({ fetchImpl: async (url) => { appels.push(url); return { ok: true, json: async () => [] }; } });
    assert.equal(r.ok, false);
    assert.match(r.message, /aucun jeton/);
    assert(appels.every(u => u.startsWith('https://api.github.com/users/mon-equipe/repos')), appels.join(' '));
  });

  await ok('sans registre d’exécutions fourni par l’hôte, un rapport exigé est refusé', () => {
    assert.throws(() => R.assertForPlanning(1, { id: 'command:00000000-0000-0000-0000-000000000000', revision: 1 }), e => e.code === 'FAILED_PRECONDITION');
  });

  await ok('le jeton ne lit que les PR du dépôt de la faille, dans les dépôts ouverts à l’agent', async () => {
    const G = require('../lib/modules/metis-github');
    const J = require('../lib/modules/metis-research-journal');
    S.declarerDepots(1, { depots: [{ nom_complet: 'mon-equipe/export' }, { nom_complet: 'mon-equipe/prive' }] });
    const faille = (depot, pr) => S.declarerFaille(1, { depot, faille: { titre: 'Faille synthétique ' + pr, gravite: 'basse', pr_url: 'https://github.com/' + pr } }).id;
    const sienne = faille('mon-equipe/export', 'Mon-Equipe/Export/pull/1');
    const voisine = faille('mon-equipe/export', 'mon-equipe/source/pull/2');
    const fermee = faille('mon-equipe/prive', 'mon-equipe/prive/pull/3');
    assert.equal(S.lireFaille(1, { id: voisine }).faille.pr_url, 'https://github.com/mon-equipe/source/pull/2', 'le lien vers un dépôt voisin reste enregistré');

    jeton = 'ghp_jeton_de_test';
    try {
      const actualiser = async (client, publics = []) => {
        const appels = new Map();
        const fetchImpl = async (url, { headers }) => {
          const chemin = url.replace('https://api.github.com/repos/', '');
          appels.set(chemin.toLowerCase(), headers.Authorization || null);
          if (!headers.Authorization && !publics.includes(chemin)) return { ok: false, status: 404, json: async () => ({}) };
          return { ok: true, status: 200, json: async () => ({ state: 'open', head: {}, base: {} }) };
        };
        const r = await J.withIdentity(1, client, () => S.suiviCorrections(1, { actualiser: true }, { fetchImpl }));
        return { appels, constat: (id) => r.constats_github.find((c) => c.id === id) };
      };
      const libre = await actualiser('codex');
      assert.equal(libre.appels.get('mon-equipe/export/pulls/1'), 'Bearer ghp_jeton_de_test');
      assert.equal(libre.appels.get('mon-equipe/source/pulls/2'), null, 'PR d’un autre dépôt : jamais avec le jeton');
      assert.equal(libre.constat(sienne).etat, 'ouverte');
      assert.match(libre.constat(voisine).erreur, /autre dépôt/);
      const publique = await actualiser('codex', ['mon-equipe/source/pulls/2']);
      assert.equal(publique.constat(voisine).etat, 'ouverte', 'PR publique d’un dépôt voisin : lue sans jeton');

      G.fixerDroits(1, { compte: 1, client: 'borne', preset: 'mainteneur', depots: ['mon-equipe/export'] });
      const borne = await actualiser('borne');
      assert.equal(borne.constat(sienne).etat, 'ouverte');
      assert.equal(borne.appels.has('mon-equipe/prive/pulls/3'), false, 'dépôt fermé à cet agent : aucun appel');
      assert.match(borne.constat(fermee).erreur, /pas ouvert à cet agent/);
      const controles = { depot: 'mon-equipe/prive', base_sha: 'a'.repeat(40), head_sha: 'b'.repeat(40) };
      const refus = await J.withIdentity(1, 'borne', () => T.call('securite_preparer_controles', controles, 1, { current: () => true }));
      assert.equal(texte(refus).error.code, 'AGENT_LIMITE', JSON.stringify(texte(refus)));
    } finally { jeton = ''; }
  });

  console.log(`securite : ${n} vérifications`);
})().catch(e => { console.error(e); process.exitCode = 1; });
