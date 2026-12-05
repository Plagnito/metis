'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

if (process.argv[2] !== '--step') {
  assert(process.argv[2], 'Indiquer le chemin du checkout 0.10.2.');
  const baseline = path.resolve(process.argv[2]);
  const candidate = path.join(__dirname, '..');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'metis-project-rollback-'));
  const live = path.join(scratch, 'live'), restored = path.join(scratch, 'restored');
  const snapshot = path.join(scratch, 'snapshot.db');
  const run = (root, directory, step) => {
    const result = spawnSync(process.execPath, ['--no-warnings', __filename, '--step', root, directory, step], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    process.stdout.write(result.stdout);
  };
  try {
    run(baseline, live, 'prepare');
    fs.copyFileSync(path.join(live, 'metis.db'), snapshot);
    run(candidate, live, 'upgrade');
    run(baseline, live, 'old-version');
    fs.mkdirSync(restored);
    fs.copyFileSync(snapshot, path.join(restored, 'metis.db'));
    run(baseline, restored, 'restored');
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
} else {
  const [, , , root, dossier, step] = process.argv;
  for (const flag of ['RESEARCH', 'COLLAB']) process.env['METIS_' + flag + '_ENABLED'] = '1';
  const load = name => require(path.join(root, 'lib', name));
  const instance = load('defaut/instance').ouvrir({ dossier, verrou: false });
  const { db } = instance;
  const P = load('modules/metisprojects'), J = load('modules/metis-research-journal'), C = load('modules/metiscollaboration');
  const owner = (instance.proprietaire() || instance.creerCompte('essai', 'proprietaire')).id;
  const call = (module, name, args) => J.withIdentity(owner, 'rollback', () => module.call(name, args, owner));
  const ok = result => { assert(result.ok, JSON.stringify(result)); return result.data; };
  if (step === 'prepare') {
    ok(call(C, 'register_agent', { label: 'Fixture de restauration', idempotency_key: 'agent' }));
    const { project } = ok(call(P, 'projets_creer', { title: 'Restauration', goal: 'Fixture jetable', idempotency_key: 'project', expected_revision: 0 }));
    const metadata = JSON.parse(P.get(owner, project.id).data);
    const seedTask = ok(call(P, 'projets_tache_creer', { project_id: project.id, title: 'Témoin', idempotency_key: 'seed', expected_revision: 1 })).task;
    const tasks = Array.from({ length: 200 }, (_, i) => ({ ...seedTask, id: 'task:fixture-' + i }));
    db.prepare('UPDATE metis_projects SET data=? WHERE id=?').run(JSON.stringify({ ...metadata, tasks }), project.id);
  } else {
    const project_id = db.prepare('SELECT id FROM metis_projects').get().id;
    const read = () => ok(call(P, 'projets_lire', { project_id }));
    if (step === 'upgrade') {
      assert.equal(read().task_quota.remaining, 0);
      ok(call(P, 'projets_modifier', { project_id, task_limit: 10000, idempotency_key: 'upgrade', expected_revision: 2 }));
      ok(call(P, 'projets_tache_creer', { project_id, title: 'Tâche 201', idempotency_key: 'new-task', expected_revision: 3 }));
      assert.equal(read().task_total, 201);
    } else if (step === 'old-version') {
      assert.equal(read().task_total, 201);
      const refused = call(P, 'projets_tache_creer', { project_id, title: 'Tâche 202', idempotency_key: 'legacy-write', expected_revision: 4 });
      assert.match(refused.error?.message, /200 tâches/);
    } else {
      assert.equal(read().task_total, 200);
      assert.equal(read().revision, 2);
      const tasks = JSON.parse(P.get(owner, project_id).data).tasks;
      assert.deepEqual(tasks.map(t => t.id), Array.from({ length: 200 }, (_, i) => 'task:fixture-' + i));
      ok(call(P, 'projets_tache_modifier', { project_id, task_id: tasks[0].id, title: 'Témoin restauré', idempotency_key: 'restore-write', expected_revision: 2 }));
    }
  }
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  db.close();
  console.log(step + ' : OK');
}
