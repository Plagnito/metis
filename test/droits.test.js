'use strict';

// La base contient le secret du relais, les sessions et les documents : sur un système à droits
// POSIX, les autres comptes de la machine ne doivent ni entrer dans le dossier ni lire les fichiers.
// Sous Windows ces modes n'existent pas : on vérifie seulement que rien ne casse.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ouvrir } = require('../lib/defaut/instance');
const A = require('../lib/relais/appairage');

const POSIX = process.platform !== 'win32';
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'metis-droits-'));
if (POSIX) { process.umask(0o022); fs.chmodSync(base, 0o755); }
let n = 0;
const ok = (titre, fn) => { fn(); n++; console.log('  ✅ ' + titre); };
const mode = (f) => (fs.statSync(f).mode & 0o777).toString(8);
const relier = (inst) => A.enregistrer(inst.db, 'https://relais.example', { instance: 'i1', secret: 'secret-de-test', proprietaire: { atlas_id: 1, pseudo: 'essai' } });

function verifier(dossier) {
  if (!POSIX) return;
  assert.equal(mode(dossier), '700', 'dossier');
  const fichiers = fs.readdirSync(dossier);
  assert(fichiers.includes('metis.db') && fichiers.includes('metis.db-wal'), fichiers.join());
  for (const f of fichiers) assert.equal(mode(path.join(dossier, f)), '600', f);
}

try {
  ok('une instance neuve est privée dès sa création, WAL et verrou compris', () => {
    const dossier = path.join(base, 'neuf', 'donnees');
    const inst = ouvrir({ dossier });
    relier(inst);
    verifier(dossier);
    inst.fermer();
  });

  ok('une instance existante trop ouverte est resserrée au démarrage, sans perdre ses données', () => {
    const dossier = path.join(base, 'ancien');
    const avant = ouvrir({ dossier });
    relier(avant);
    // L'état laissé par une version antérieure, serveur encore ouvert : la base ET son journal.
    if (POSIX) {
      fs.chmodSync(dossier, 0o755);
      for (const f of fs.readdirSync(dossier)) fs.chmodSync(path.join(dossier, f), 0o644);
    }
    const apres = ouvrir({ dossier, verrou: false });
    verifier(dossier);
    assert.equal(A.lien(apres.db).secret, 'secret-de-test');
    apres.fermer();
    avant.fermer();
  });

  ok('un dossier dont on ne peut pas changer les droits n’empêche pas de démarrer', () => {
    const dossier = path.join(base, 'refus');
    const chmod = fs.chmodSync;
    fs.mkdirSync(dossier, { mode: 0o755 });
    fs.chmodSync = () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); };
    try { ouvrir({ dossier }).fermer(); } finally { fs.chmodSync = chmod; }
  });
} finally {
  fs.rmSync(base, { recursive: true, force: true });
}
console.log(`droits : ${n} vérifications` + (POSIX ? '' : ' (modes POSIX non applicables ici)'));
