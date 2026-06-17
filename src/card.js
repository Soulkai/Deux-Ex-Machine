const path = require('path');
const fs = require('fs');
const sharp = require('sharp');
const { ensureDir, safeFileName } = require('./utils');

function escapeXml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildSkillSvg(fields, width, height) {
  const name = escapeXml(fields.nome || 'Card');
  const attr = escapeXml(fields.atributo || fields.tipo || '');
  const gasto = escapeXml(fields.gasto || '');
  const level = escapeXml(fields.level || '1');
  return Buffer.from(`
  <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${width}" height="${height}" fill="rgba(0,0,0,0.18)" />
    <text x="55" y="85" font-size="54" font-weight="900" font-family="Arial, sans-serif" fill="#e8fbff" stroke="#0a1b23" stroke-width="2">${name}</text>
    <text x="${width - 260}" y="80" font-size="48" font-weight="900" font-family="Arial, sans-serif" fill="#ffd75a" stroke="#241700" stroke-width="2">LEVEL ${level}</text>
    <text x="${width - 420}" y="${height - 150}" font-size="48" font-weight="900" font-family="Arial, sans-serif" fill="#e8fbff" stroke="#0a1b23" stroke-width="2">${attr}</text>
    <text x="${width - 560}" y="${height - 72}" font-size="44" font-weight="900" font-family="Arial, sans-serif" fill="#e8fbff" stroke="#0a1b23" stroke-width="2">${gasto}</text>
  </svg>`);
}

function buildPlayerSvg(fields, width, height) {
  const rows = [
    ['Nome', fields.nome],
    ['Classe', fields.classe],
    ['Raça', fields.raça || fields.raca],
    ['Level', fields.level],
    ['ATK', fields.atk],
    ['DEF', fields.def],
    ['HP', fields.hp],
    ['AG', fields.ag],
    ['MG', fields.mg]
  ].filter(([, v]) => v !== undefined && v !== '');
  const title = escapeXml(fields.nome || 'Personagem');
  const rowSvg = rows.map((r, i) => {
    const y = 190 + i * 70;
    return `<text x="80" y="${y}" font-size="42" font-weight="800" font-family="Arial, sans-serif" fill="#ffffff" stroke="#111" stroke-width="1.5">${escapeXml(r[0])}: ${escapeXml(r[1])}</text>`;
  }).join('\n');
  return Buffer.from(`
  <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${width}" height="${height}" fill="rgba(0,0,0,0.35)" />
    <rect x="45" y="45" width="${width-90}" height="${height-90}" rx="32" fill="rgba(0,0,0,0.30)" stroke="#e8d17a" stroke-width="6" />
    <text x="80" y="120" font-size="58" font-weight="900" font-family="Arial, sans-serif" fill="#ffd75a" stroke="#201500" stroke-width="2">${title}</text>
    ${rowSvg}
  </svg>`);
}

async function createCard({ inputPath, fields, type }) {
  ensureDir(path.resolve(process.cwd(), 'data/cards'));
  const landscape = type === 'skill';
  const width = landscape ? 1536 : 1080;
  const height = landscape ? 864 : 1080;
  const outPath = path.resolve(process.cwd(), 'data/cards', `${Date.now()}_${safeFileName(fields.nome || type)}.png`);
  const overlay = landscape ? buildSkillSvg(fields, width, height) : buildPlayerSvg(fields, width, height);

  await sharp(inputPath)
    .resize(width, height, { fit: 'cover', position: 'center' })
    .composite([{ input: overlay, top: 0, left: 0 }])
    .png()
    .toFile(outPath);

  return outPath;
}

module.exports = { createCard };
