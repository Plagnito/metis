'use strict';

const { db } = require('../core/db');

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 2000;

function install() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS metis_project_notes (
      project_id TEXT NOT NULL REFERENCES metis_projects(id),
      sequence INTEGER NOT NULL,
      id TEXT NOT NULL UNIQUE,
      data TEXT NOT NULL,
      kind TEXT GENERATED ALWAYS AS (json_extract(data,'$.kind')) VIRTUAL,
      title TEXT GENERATED ALWAYS AS (json_extract(data,'$.title')) VIRTUAL,
      PRIMARY KEY(project_id,sequence));
    CREATE INDEX IF NOT EXISTS idx_metis_project_note_kind ON metis_project_notes(project_id,kind,sequence);
    CREATE TRIGGER IF NOT EXISTS metis_project_notes_immutable_update BEFORE UPDATE ON metis_project_notes
      BEGIN SELECT RAISE(ABORT,'Immutable project note'); END;
    CREATE TRIGGER IF NOT EXISTS metis_project_notes_immutable_delete BEFORE DELETE ON metis_project_notes
      BEGIN SELECT RAISE(ABORT,'Immutable project note'); END;
    INSERT INTO metis_project_notes(project_id,sequence,id,data)
      SELECT p.id,j.key+1,json_extract(j.value,'$.id'),j.value
      FROM metis_projects p,json_each(p.data,'$.notes') j
      WHERE NOT EXISTS (SELECT 1 FROM metis_project_notes n WHERE n.id=json_extract(j.value,'$.id'));
  `);
}

function quota(projectId, limit = DEFAULT_LIMIT) {
  const used = db.prepare('SELECT coalesce(max(sequence),0) AS n FROM metis_project_notes WHERE project_id=?').get(projectId).n;
  const remaining = Math.max(0, limit - used);
  return { used, limit, remaining, near_limit: remaining <= Math.ceil(limit / 10) };
}

function select(projectId, { kind, taskId, newest = false } = {}) {
  const filters = ['project_id=?'], params = [projectId];
  if (kind !== undefined) { filters.push('kind=?'); params.push(kind); }
  if (taskId !== undefined) { filters.push("json_extract(data,'$.task_id')=?"); params.push(taskId); }
  const where = filters.join(' AND ');
  return {
    length: filters.length === 1 ? quota(projectId).used : db.prepare(`SELECT count(*) AS n FROM metis_project_notes WHERE ${where}`).get(...params).n,
    slice(offset, end) {
      return db.prepare(`SELECT data FROM metis_project_notes WHERE ${where}
        ORDER BY sequence ${newest ? 'DESC' : 'ASC'} LIMIT ? OFFSET ?`)
        .all(...params, end - offset, offset).map(row => JSON.parse(row.data));
    },
  };
}

function historical(projectId, pattern) {
  return db.prepare('SELECT id,title FROM metis_project_notes WHERE project_id=? ORDER BY sequence')
    .all(projectId).filter(note => pattern.test(note.title));
}

function resume(projectId, taskId) {
  return db.prepare(`SELECT data FROM metis_project_notes WHERE project_id=? AND kind IN ('decision','risk','session')
    AND (json_extract(data,'$.task_id') IS NULL OR json_extract(data,'$.task_id')=?)
    ORDER BY sequence DESC LIMIT 12`).all(projectId, taskId ?? null).reverse().map(row => JSON.parse(row.data));
}

function append(projectId, sequence, note) {
  db.prepare('INSERT INTO metis_project_notes(project_id,sequence,id,data) VALUES(?,?,?,?)')
    .run(projectId, sequence, note.id, JSON.stringify(note));
}

module.exports = { DEFAULT_LIMIT, MAX_LIMIT, install, quota, select, historical, resume, append };
