'use strict';

// Every run uses a disposable SQLite database, with a fresh process for each candidate version.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const load = name => require(path.join(root, 'lib', name));
for (const flag of ['RESEARCH', 'COLLAB']) process.env['METIS_' + flag + '_ENABLED'] = '1';
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'metis-project-capacity-'));
const instance = load('defaut/instance').ouvrir({ dossier: directory, verrou: false, publicUrl: 'http://localhost' });
const { db } = instance;
const P = load('modules/metisprojects'), J = load('modules/metis-research-journal');
const C = load('modules/metiscollaboration'), pages = load('web/metis-project-pages');
const owner = instance.creerCompte('fixture-owner', 'proprietaire').id;
const call = (module, name, args) => J.withIdentity(owner, 'benchmark', () => module.call(name, { max_tokens: 15000, ...args }, owner));
const requireOk = result => { assert(result.ok, JSON.stringify(result)); return result.data; };
requireOk(call(C, 'register_agent', { label: 'Fixture locale', idempotency_key: 'benchmark-agent' }));

const maxSize = process.argv[4] === undefined ? 10000 : Number(process.argv[4]);
const sizes = [200, 500, 1000, 2000, 5000, 10000].filter(size => size <= maxSize);
const shape = process.argv[3] || 'chain';
const repetitions = 5;
const day = '2026-01-05';
const started = performance.now();
const ramBudget = 768 * 1024 * 1024;
const timeBudget = 180000;
const blocks = [];
const taskId = n => 'task:fixture-' + String(n).padStart(6, '0');
const dependencies = {
  chain: i => i ? [taskId(i - 1)] : [],
  wide: i => i ? [taskId(0)] : [],
  mixed: i => i > 8 ? [...new Set([taskId(i - 1), taskId(Math.floor(i / 3)), taskId(i % 7)])] : [],
  dense: i => Array.from({ length: Math.min(i, 30) }, (_, n) => taskId(i - n - 1)),
};
const task = (shape, i) => ({ id: taskId(i), revision: 1, title: 'Tâche synthétique ' + i,
  description: 'Documenter la décision et vérifier les résultats de la recette. '.repeat(3), state: 'ready',
  priority: i % 23 === 0 ? 'high' : 'normal', assignee: 'fixture', depends_on: dependencies[shape](i),
  checklist: [{ title: 'Vérifier la preuve', done: false }], start_on: null, due_on: null, remind_on: null,
  estimate_minutes: 5, spent_minutes: 0, blocked_reason: '', outcome: '', milestone_id: null });

function record(samples, name, action) {
  const cpu = process.cpuUsage(), start = performance.now();
  const result = action();
  const ms = performance.now() - start, { user, system } = process.cpuUsage(cpu);
  (samples[name] ??= []).push({ ms, cpu_ms: (user + system) / 1000, rss_bytes: process.memoryUsage.rss(), ...result });
  if (performance.now() - started > timeBudget || process.memoryUsage.rss() > ramBudget) throw new Error('Budget local du banc dépassé.');
}

try {
  assert(Object.hasOwn(dependencies, shape), 'Profil attendu : chain, wide, mixed ou dense.');
  assert(sizes.length, 'Taille maximale attendue entre 200 et 10 000.');
  {
    // Measure writes against N−1 tasks and reads against a separate N-task snapshot.
    const project = requireOk(call(P, 'projets_creer', { title: shape, goal: 'Banc synthétique', expected_revision: 0, idempotency_key: 'project-' + shape })).project;
    const row = P.get(owner, project.id), metadata = JSON.parse(row.data);
    const update = db.prepare('UPDATE metis_projects SET data=? WHERE id=?');
    for (const size of sizes) {
      const tasks = Array.from({ length: size }, (_, i) => task(shape, i)).reverse();
      const args = { project_id: project.id }, take = { ...args, on: day, limit: 100 };
      const write = { ...args, expected_revision: project.revision };
      const planning = { ...args, start_on: day, daily_minutes: 240, horizon_days: 14, limit: 100 };
      const samples = {};
      const serialized = JSON.stringify({ ...metadata, task_limit: size, tasks });
      const beforeCreate = JSON.stringify({ ...metadata, task_limit: size, tasks: tasks.slice(1) });
      for (let i = 0; i < repetitions; i++) {
        update.run(beforeCreate, project.id);
        db.exec('SAVEPOINT benchmark_create');
        record(samples, 'create', () => {
          const result = call(P, 'projets_tache_creer', { ...write, title: 'Place finale', depends_on: tasks[0].depends_on, idempotency_key: 'last-' + size + '-' + i });
          if (P.MAX_TASK_LIMIT) assert.equal(requireOk(result).project.task_quota.used, size);
          return { ok: result.ok, code: result.error?.code ?? null, message: result.error?.message ?? null };
        });
        db.exec('ROLLBACK TO benchmark_create; RELEASE benchmark_create');
        update.run(serialized, project.id);
        record(samples, 'read', () => {
          const reply = call(P, 'projets_lire', args);
          assert.equal(requireOk(reply).task_total, size);
          return { bytes: Buffer.byteLength(JSON.stringify(reply)) };
        });
        record(samples, 'pagination_two_pages', () => {
          const head = call(P, 'projets_taches', take), tail = call(P, 'projets_taches', { ...take, cursor: head.next_cursor });
          const ids = [...requireOk(head).items, ...requireOk(tail).items].map(t => t.id);
          assert.equal(new Set(ids).size, ids.length);
          return { records: ids.length, bytes: Buffer.byteLength(JSON.stringify(head)) + Buffer.byteLength(JSON.stringify(tail)) };
        });
        record(samples, 'plan', () => {
          const reply = call(P, 'projets_planifier', planning);
          if (P.MAX_TASK_LIMIT) assert.equal(requireOk(reply).scheduled + reply.data.excluded, size);
          return { ok: reply.ok, code: reply.error?.code ?? null, scheduled: reply.data?.scheduled, excluded: reply.data?.excluded };
        });
        record(samples, 'cycle', () => {
          const reply = call(P, 'projets_tache_modifier', { ...write, task_id: taskId(0), depends_on: [taskId(size - 1)], idempotency_key: 'cycle-' + size + '-' + i });
          if (P.MAX_TASK_LIMIT) assert.match(reply.error?.message, /Cycle/);
          return { code: reply.error?.code, message: reply.error?.message };
        });
        record(samples, 'missing_reference', () => {
          const reply = call(P, 'projets_tache_modifier', { ...write, task_id: taskId(0), depends_on: ['task:missing'], idempotency_key: 'missing-' + size + '-' + i });
          if (P.MAX_TASK_LIMIT) assert.match(reply.error?.message, /Dépendance absente/);
          return { code: reply.error?.code, message: reply.error?.message };
        });
        record(samples, 'html', () => {
          const html = pages.detail({ ...row, data: serialized }, owner);
          const cards = [...html.matchAll(/<article class="project-task">/g)].length;
          assert.equal(cards, P.MAX_TASK_LIMIT ? 40 : size);
          return { bytes: Buffer.byteLength(html), cards };
        });
      }
      blocks.push({ shape, size, samples, row_bytes: Buffer.byteLength(serialized),
        file_bytes: Object.fromEntries(fs.readdirSync(directory).map(name => [name, fs.statSync(path.join(directory, name)).size])) });
    }
  }
  console.log(JSON.stringify({ node: process.version, os: os.platform() + ' ' + os.release(), arch: os.arch(), cpu: os.cpus()[0].model,
    host_ram_bytes: os.totalmem(), ram_budget_bytes: ramBudget, time_budget_ms: timeBudget, elapsed_ms: performance.now() - started,
    max_rss_kib: process.resourceUsage().maxRSS, repetitions, blocks }, null, 2));
} finally {
  db.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
