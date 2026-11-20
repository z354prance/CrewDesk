'use strict';
// Backup integrity metadata contains counts and content hashes, never people or file titles.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
async function hashPart(file, offset = 0, size = fs.statSync(file).size) {
  const hash = crypto.createHash('sha256'); let read = 0;
  if (size) for await (const chunk of fs.createReadStream(file, { start: offset, end: offset + size - 1 })) { hash.update(chunk); read += chunk.length; }
  if (read !== size) throw new Error('A backup file is incomplete.');
  return hash.digest('hex');
}
const payloadPath = (name) => /^(crewdesk\.db|images\/[A-Za-z0-9][A-Za-z0-9._-]{0,150}|files\/[a-f0-9]{64}(\.enc)?)$/.test(name);   // .enc: an encrypted copy (crewdesk271)
async function writeManifest(root, files, metadata) {
  const entries = [];
  for (const name of files) {
    if (!payloadPath(name)) throw new Error('A backup contains an unsupported file path.');
    const full = path.join(root, name), size = fs.statSync(full).size;
    const sha256 = await hashPart(full, 0, size), addressed = name.match(/^(?:files\/([a-f0-9]{64})|images\/([a-f0-9]{64})\.(?:png|jpg|gif|webp))$/);
    if (addressed && sha256 !== (addressed[1] || addressed[2])) throw new Error('A stored backup attachment failed its integrity check.');
    entries.push({ path: name, size, sha256 });
  }
  const manifest = { format: 'crewdesk-backup', formatVersion: 1, ...metadata, files: entries };
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}
async function verifyArchive(file, entries) {
  const manifests = entries.filter((e) => /(^|\/)manifest\.json$/.test(e.name));
  if (!manifests.length) {
    // Legacy content-addressed attachments can still be checked against their own names.
    for (const e of entries) {
      const match = e.name.match(/(?:^|\/)(?:files\/([a-f0-9]{64})|images\/([a-f0-9]{64})\.(?:png|jpg|gif|webp))$/);
      if (match && await hashPart(file, e.offset, e.size) !== (match[1] || match[2])) throw new Error('A backup attachment is damaged. Use another backup.');
    }
    return null;
  }
  if (manifests.length !== 1 || manifests[0].size > 16 * 1024 * 1024) throw new Error('The backup manifest is invalid.');
  const m = manifests[0], data = Buffer.alloc(m.size), fd = fs.openSync(file, 'r');
  try { if (fs.readSync(fd, data, 0, data.length, m.offset) !== data.length) throw new Error('The backup manifest is incomplete.'); } finally { fs.closeSync(fd); }
  let manifest; try { manifest = JSON.parse(data.toString('utf8')); } catch { throw new Error('The backup manifest cannot be read.'); }
  if (!manifest || typeof manifest !== 'object' || manifest.format !== 'crewdesk-backup' || manifest.formatVersion !== 1 || !Array.isArray(manifest.files) || manifest.files.length > 200000) throw new Error('This backup manifest format is not supported.');
  const prefix = m.name.slice(0, -'manifest.json'.length), seen = new Set();
  if (entries.length !== manifest.files.length + 1) throw new Error('The backup inventory does not match its manifest.');
  const archived = new Map();
  for (const e of entries) { if (archived.has(e.name)) throw new Error('The backup contains duplicate file paths.'); archived.set(e.name, e); }
  for (const item of manifest.files) {
    if (!item || typeof item.path !== 'string' || !payloadPath(item.path) || seen.has(item.path) || !Number.isSafeInteger(item.size) || item.size < 0 || !/^[a-f0-9]{64}$/.test(item.sha256)) throw new Error('The backup inventory is invalid.');
    seen.add(item.path); const e = archived.get(prefix + item.path);
    if (!e || e.size !== item.size || await hashPart(file, e.offset, e.size) !== item.sha256) throw new Error('A backup file is missing or damaged. Use another backup.');
    const addressed = item.path.match(/^(?:files\/([a-f0-9]{64})|images\/([a-f0-9]{64})\.(?:png|jpg|gif|webp))$/);
    if (addressed && item.sha256 !== (addressed[1] || addressed[2])) throw new Error('A backup attachment does not match its content address.');
  }
  if (!seen.has('crewdesk.db')) throw new Error('The backup manifest has no database.');
  return manifest;
}
module.exports = { hashPart, writeManifest, verifyArchive };
