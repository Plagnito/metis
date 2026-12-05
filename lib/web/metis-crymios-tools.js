'use strict';

const { createHmac, webcrypto } = require('node:crypto');
const { subtle } = webcrypto;
const { Buffer } = require('node:buffer');

const CONNECTION = 'crymios_courrier_etat';
const SEND = 'crymios_courrier_envoyer';
const NOMS = [CONNECTION, SEND];
const definition = [
  {
    name: CONNECTION, title: 'Vérifier la liaison Crymios',
    description: 'Lit l’adresse et l’identifiant de la boîte Crymios reliée à cette instance Métis.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: SEND, title: 'Envoyer un courrier Crymios',
    description: 'Envoie un message chiffré à un compte du même serveur Crymios. Crymios attribue le message à la liaison Métis et applique le filtre du destinataire. Réutiliser la même clé pour le même envoi.',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        to: { type: 'string', maxLength: 254, description: 'Adresse du destinataire Crymios' },
        subject: { type: 'string', minLength: 1, maxLength: 200 },
        body: { type: 'string', minLength: 1, maxLength: 12000 },
        idempotency_key: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' },
      },
      required: ['to', 'subject', 'body', 'idempotency_key'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
];

function config() {
  const token = process.env.METIS_CRYMIOS_TOKEN;
  if (!/^cmai_[A-Za-z0-9_-]{43}$/.test(token || '')) return null;
  try {
    const url = new URL(process.env.METIS_CRYMIOS_URL || '');
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/'
      || (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))) return null;
    return { base: url.origin + '/api/mail-ia/', token };
  } catch { return null; }
}

function codeError(code, message) {
  return Object.assign(new Error(message), { code });
}

async function request(connection, route, body) {
  let response;
  try {
    response = await fetch(connection.base + route, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + connection.token, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
  } catch { throw codeError('UNAVAILABLE', 'Crymios est injoignable. Pour rejouer un envoi, conserver la même clé.'); }
  const messages = {
    400: ['INVALID_ARGUMENT', 'Crymios a refusé la forme de la demande.'],
    401: ['PERMISSION_DENIED', 'La clé de liaison Crymios est invalide ou révoquée.'],
    404: ['NOT_FOUND', 'La liaison ou le destinataire est introuvable sur ce serveur Crymios.'],
    409: ['FAILED_PRECONDITION', 'Crymios refuse cet envoi. Vérifier le chiffrement, la disponibilité de la boîte et la clé d’envoi.'],
    429: ['RESOURCE_EXHAUSTED', 'Le plafond quotidien de la liaison Crymios est atteint.'],
  };
  if (!response.ok) {
    const [code, message] = messages[response.status] || ['UNAVAILABLE', 'Crymios n’a pas confirmé la demande.'];
    throw codeError(code, message);
  }
  try { return await response.json(); }
  catch { throw codeError('UNAVAILABLE', 'Réponse de Crymios illisible.'); }
}

const bytes = (value) => Buffer.from(value, 'base64');
const base64 = (value) => Buffer.from(value).toString('base64');
const iv = () => webcrypto.getRandomValues(new Uint8Array(12));

async function certifiedPq(user) {
  if (!user.signPublicKey || !user.pqPublicKey || !user.certPq) return false;
  try {
    const identity = await subtle.importKey('spki', bytes(user.signPublicKey), 'Ed25519', false, ['verify']);
    const certificate = Buffer.from('crymios-cle-pq-v1\n' + user.publicKey + '\n' + user.pqPublicKey);
    return await subtle.verify('Ed25519', identity, bytes(user.certPq), certificate);
  } catch { return false; }
}

async function wrap(raw, user) {
  if (await certifiedPq(user)) {
    const { ml_kem768_x25519: xwing } = await import('@noble/post-quantum/hybrid.js');
    const { cipherText, sharedSecret } = xwing.encapsulate(bytes(user.pqPublicKey));
    const key = await subtle.importKey('raw', sharedSecret, 'AES-GCM', false, ['encrypt']);
    const nonce = iv();
    const encrypted = await subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: Buffer.from('crymios-xwing-v1') }, key, raw);
    return 'xw1:' + base64(Buffer.concat([Buffer.from(cipherText), Buffer.from(nonce), Buffer.from(encrypted)]));
  }
  const key = await subtle.importKey('spki', bytes(user.publicKey), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
  return base64(await subtle.encrypt('RSA-OAEP', key, raw));
}

async function encrypt(payload, sender, recipient) {
  const key = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const raw = await subtle.exportKey('raw', key);
  const nonce = iv();
  const encrypted = await subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, Buffer.from(payload));
  const [senderKey, recipientKey] = await Promise.all([wrap(raw, sender), wrap(raw, recipient)]);
  return { iv: base64(nonce), ciphertext: base64(encrypted), senderKey, recipientKey };
}

function tools(user) {
  return config() && require('../modules/metisdocs').estMaster(user) ? definition : [];
}

function call(name, args, user, { current = () => true } = {}) {
  if (!NOMS.includes(name)) return null;
  return execute(name, args, user, current);
}

async function execute(name, args, user, current) {
  const { texte } = require('./metis-mcp');
  try {
    const connection = config();
    const owner = () => current() && require('../modules/metisdocs').estMaster(user);
    if (!connection || !owner()) throw codeError('PERMISSION_DENIED', 'Liaison Crymios indisponible pour ce compte.');
    if (name === CONNECTION) {
      const { id, email, label } = await request(connection, 'connexion');
      return texte({ ok: true, id, email, label });
    }

    const { to, subject, body, idempotency_key: requestId } = args || {};
    if (typeof to !== 'string' || to.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(to.trim())
      || typeof subject !== 'string' || !subject.trim() || subject.length > 200
      || typeof body !== 'string' || !body.trim() || body.length > 12000
      || typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(requestId)) {
      throw codeError('INVALID_ARGUMENT', 'Adresse Crymios, objet, texte et clé d’envoi requis.');
    }
    const address = to.trim().toLowerCase();
    const payload = JSON.stringify({ subject: subject.trim(), body });
    if (Buffer.byteLength(payload) > 60000) throw codeError('INVALID_ARGUMENT', 'Le message est trop long.');
    const { sender, recipient, revision } = await request(connection, 'preparer', { to: address });
    const encrypted = await encrypt(payload, sender, recipient);
    const contentHash = createHmac('sha256', connection.token).update(payload).digest('hex');
    if (!owner()) throw codeError('PERMISSION_DENIED', 'La session Métis a changé avant l’envoi.');
    const { id, replayed = false } = await request(connection, 'envoyer', { to: address, requestId, revision, contentHash, ...encrypted });
    if (!Number.isSafeInteger(id) || id < 1) throw codeError('UNAVAILABLE', 'Crymios n’a pas confirmé l’envoi.');
    return texte({ ok: true, id, replayed });
  } catch (error) {
    const code = error.code || 'UNAVAILABLE';
    const message = error.code ? error.message : 'Le message Crymios n’a pas pu être préparé.';
    return texte({ ok: false, error: { code, message, retryable: code === 'UNAVAILABLE' } }, true);
  }
}

module.exports = { NOMS, tools, call };
