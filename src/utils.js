const fs = require('fs');
const path = require('path');

function normalizeId(id) {
  if (!id) return '';
  if (typeof id === 'object' && id._serialized) return id._serialized;
  return String(id);
}

function isGroupId(id) { return normalizeId(id).endsWith('@g.us'); }

function parseMoney(value) {
  const text = String(value || '0').replace(/\./g, '').replace(/,/g, '').trim();
  if (!/^\d+$/.test(text)) throw new Error('Valor inválido. Use apenas números inteiros.');
  return BigInt(text);
}

function moneyToString(value) {
  const n = typeof value === 'bigint' ? value : parseMoney(value);
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function addMoney(a, b) { return (parseMoney(a) + parseMoney(b)).toString(); }
function subMoney(a, b) {
  const r = parseMoney(a) - parseMoney(b);
  if (r < 0n) throw new Error('Saldo insuficiente.');
  return r.toString();
}
function gteMoney(a, b) { return parseMoney(a) >= parseMoney(b); }

function progressBar(current, required, size = 10) {
  const c = Number(parseMoney(current));
  const r = Number(parseMoney(required));
  const pct = r <= 0 ? 100 : Math.min(100, Math.floor((c / r) * 100));
  const filled = Math.round((pct / 100) * size);
  return `[${'█'.repeat(filled)}${'░'.repeat(size - filled)}] ${pct}%`;
}

function xpRequired(level) {
  return (BigInt(20000) * BigInt(level)).toString();
}

function quoteTokenizer(input) {
  const result = [];
  const regex = /"([^"]+)"|'([^']+)'|(\S+)/g;
  let match;
  while ((match = regex.exec(input)) !== null) result.push(match[1] || match[2] || match[3]);
  return result;
}

function parseMultiLineFields(text) {
  const lines = String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const fields = {};
  for (const line of lines) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    fields[key] = value;
  }
  return fields;
}

function cleanCommandBody(body, prefix) {
  return String(body || '').trim().slice(prefix.length).trim();
}

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }

function safeFileName(name) {
  return String(name || 'file').replace(/[^a-z0-9_-]/gi, '_').slice(0, 80);
}

function nowBrtParts() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: process.env.TIMEZONE || 'America/Sao_Paulo',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false
  }).formatToParts(new Date()).reduce((acc, p) => { acc[p.type] = p.value; return acc; }, {});
  return parts;
}

function cycleKeys() {
  const p = nowBrtParts();
  const hour = Number(p.hour);
  const cycle = hour < 12 ? '00' : '12';
  return { dateKey: `${p.year}-${p.month}-${p.day}`, cycleKey: cycle };
}

function mentionedUserId(msg) {
  const ids = msg.mentionedIds || [];
  return ids.length ? ids[0] : null;
}

function firstMentionAndRest(msg, afterCommand) {
  const mention = mentionedUserId(msg);
  let rest = String(afterCommand || '').trim();
  if (mention) rest = rest.replace(/@\d+/g, '').trim();
  return { mention, rest };
}

function saveBase64Media(media, outPath) {
  ensureDir(path.dirname(outPath));
  fs.writeFileSync(outPath, Buffer.from(media.data, 'base64'));
}

module.exports = {
  normalizeId, isGroupId, parseMoney, moneyToString, addMoney, subMoney, gteMoney,
  progressBar, xpRequired, quoteTokenizer, parseMultiLineFields, cleanCommandBody,
  ensureDir, safeFileName, cycleKeys, mentionedUserId, firstMentionAndRest, saveBase64Media
};
