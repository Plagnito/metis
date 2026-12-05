'use strict';

const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { createServer } = require('node:http');
const { test } = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const host = require('../lib/host');
const sqliteContext = require('../lib/defaut/sqlite-context');

const db = new DatabaseSync(':memory:');
sqliteContext.register(db);
host.configure({
  db: () => ({ db }),
  sqliteContext: () => sqliteContext,
  logger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
  comptes: () => ({
    compte: (id) => ({ id: Number(id), pseudo: 'test-' + id, active: 1 }),
    estProprietaire: (account) => account.id === 1,
  }),
  publicUrl: 'https://metis.example.org',
});

const MCP = require('../lib/web/metis-mcp');
const token = 'cmai_' + 'a'.repeat(43);
const args = {
  to: 'cible@crymios.mail', subject: 'Café', body: 'Texte réservé à la boîte Crymios',
  idempotency_key: 'courrier-test-1',
};
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const decoded = (text) => Buffer.from(text, 'base64');
const subtle = webcrypto.subtle;

async function rsa() {
  const keys = await subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['encrypt', 'decrypt']);
  return { publicKey: b64(await subtle.exportKey('spki', keys.publicKey)), privateKey: keys.privateKey };
}

test('outils Crymios réservés au propriétaire, enveloppes RSA et X-Wing compatibles', async (t) => {
  const { ml_kem768_x25519: xwing } = await import('@noble/post-quantum/hybrid.js');
  const sender = await rsa();
  const recipient = await rsa();
  const identity = await subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const pq = xwing.keygen();
  recipient.pqPublicKey = b64(pq.publicKey);
  recipient.signPublicKey = b64(await subtle.exportKey('spki', identity.publicKey));
  const certificate = Buffer.from('crymios-cle-pq-v1\n' + recipient.publicKey + '\n' + recipient.pqPublicKey);
  recipient.certPq = b64(await subtle.sign('Ed25519', identity.privateKey, certificate));
  const calls = [];
  const noPrivate = ({ privateKey, ...visible }) => visible;
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    calls.push({ authorization: req.headers.authorization, path: req.url, body: raw && JSON.parse(raw) });
    const response = req.url.endsWith('/preparer')
      ? { revision: '1'.repeat(64), sender: noPrivate(sender), recipient: noPrivate(recipient) }
      : req.url.endsWith('/connexion') ? { id: 'source', email: 'source@crymios.mail', label: 'Métis' }
        : { id: 42, replayed: false };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(response));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  process.env.METIS_CRYMIOS_URL = 'http://127.0.0.1:' + server.address().port;
  process.env.METIS_CRYMIOS_TOKEN = token;

  assert(MCP.catalogueDe(1).some((tool) => tool.name === 'crymios_courrier_envoyer'));
  assert(!MCP.catalogueDe(2).some((tool) => tool.name === 'crymios_courrier_envoyer'));
  assert((await MCP.appeler('crymios_courrier_envoyer', args, 2)).isError);
  assert((await MCP.appeler('crymios_courrier_envoyer', args, 1, { current: () => false })).isError);
  assert.equal(calls.length, 0);
  const status = await MCP.appeler('crymios_courrier_etat', {}, 1);
  assert.equal(status.structuredContent.email, 'source@crymios.mail');
  const sent = await MCP.appeler('crymios_courrier_envoyer', args, 1);
  assert.deepEqual(sent.structuredContent, { ok: true, id: 42, replayed: false });
  assert(calls.every((entry) => entry.authorization === 'Bearer ' + token));
  assert(!JSON.stringify(calls).includes(args.body));
  const payload = calls.at(-1).body;
  assert.equal(payload.requestId, args.idempotency_key);

  const rsaKey = await subtle.decrypt('RSA-OAEP', sender.privateKey, decoded(payload.senderKey));
  assert.match(payload.recipientKey, /^xw1:/);
  const envelope = decoded(payload.recipientKey.slice(4));
  const size = xwing.lengths.cipherText;
  const secret = xwing.decapsulate(envelope.subarray(0, size), pq.secretKey);
  const xwingKey = await subtle.importKey('raw', secret, 'AES-GCM', false, ['decrypt']);
  const pqKey = await subtle.decrypt({
    name: 'AES-GCM', iv: envelope.subarray(size, size + 12), additionalData: Buffer.from('crymios-xwing-v1'),
  }, xwingKey, envelope.subarray(size + 12));
  assert.deepEqual(Buffer.from(pqKey), Buffer.from(rsaKey));
  const key = await subtle.importKey('raw', rsaKey, 'AES-GCM', false, ['decrypt']);
  const plaintext = await subtle.decrypt({ name: 'AES-GCM', iv: decoded(payload.iv) }, key, decoded(payload.ciphertext));
  assert.deepEqual(JSON.parse(Buffer.from(plaintext).toString()), { subject: args.subject, body: args.body });
});
