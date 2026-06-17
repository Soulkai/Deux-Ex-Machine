require('dotenv').config();
const fs = require('fs');
const path = require('path');
const qrcode = require('qrcode-terminal');
const cron = require('node-cron');
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const { db, initDb, getMeta, setMeta, ensureCargo, addTransaction, addPib } = require('./db');
const { createCard } = require('./card');
const {
  normalizeId, isGroupId, parseMoney, moneyToString, addMoney, subMoney, gteMoney,
  progressBar, xpRequired, quoteTokenizer, parseMultiLineFields, cleanCommandBody,
  ensureDir, safeFileName, cycleKeys, mentionedUserId, firstMentionAndRest, saveBase64Media
} = require('./utils');

const PREFIX = process.env.PREFIX || '$';
const ADMINS = new Set((process.env.ADMINS || '').split(',').map(s => s.trim()).filter(Boolean));
const PLAYER_INITIAL_GOLD = process.env.PLAYER_INITIAL_GOLD || '3000';
const ATTRIBUTES_PER_LEVEL = process.env.ATTRIBUTES_PER_LEVEL || '20000';
const CITY_CREATION_COST = process.env.CITY_CREATION_COST || '500000000';
const TZ = process.env.TIMEZONE || 'America/Sao_Paulo';

initDb();

const client = new Client({
  authStrategy: new LocalAuth({ dataPath: './data/.wwebjs_auth' }),
  puppeteer: { args: ['--no-sandbox', '--disable-setuid-sandbox'] }
});

client.on('qr', qr => qrcode.generate(qr, { small: true }));
client.on('ready', () => console.log('Bot D&C RPG pronto.'));
client.on('auth_failure', msg => console.error('Falha de autenticação:', msg));

client.on('group_join', async notification => {
  try {
    const group = db.prepare('SELECT * FROM groups WHERE id=? AND bot_active=1 AND welcome_active=1').get(notification.chatId);
    if (!group || !group.welcome_message) return;
    const chat = await notification.getChat();
    const recipients = notification.recipientIds || [];
    const mentions = recipients;
    const mentionText = recipients.map(id => '@' + id.split('@')[0]).join(' ');
    await chat.sendMessage(`${mentionText}\n\n${group.welcome_message}`, { mentions });
  } catch (err) { console.error('Erro boas-vindas:', err); }
});

client.on('message', async msg => {
  try {
    const body = String(msg.body || '').trim();
    if (!body.startsWith(PREFIX)) return;
    const chat = await msg.getChat();
    const chatId = normalizeId(chat.id);
    const senderId = normalizeId(msg.author || msg.from);

    if (isGroupId(chatId) && !(await isGroupActive(chatId)) && !body.toLowerCase().startsWith(`${PREFIX}ativarbot`)) return;

    const player = getPlayer(senderId);
    if (player && isBusy(player.id) && !body.toLowerCase().startsWith(`${PREFIX}status`)) {
      const busy = db.prepare('SELECT * FROM player_busy WHERE player_id=?').get(player.id);
      const secs = Math.max(0, Math.ceil((busy.ends_at - Date.now()) / 1000));
      await msg.reply(`⏳ Você está ocupado com: ${busy.action}.\nTempo restante: ${secs}s.`);
      return;
    }

    if (await handleRegistrationSession(msg, senderId, body)) return;

    const raw = cleanCommandBody(body, PREFIX);
    const [commandRaw, ...args] = quoteTokenizer(raw);
    const commandText = commandRaw || '';
    const command = commandText.toLowerCase();
    const afterCommand = raw.slice(commandText.length).trim();

    const ctx = { msg, chat, chatId, senderId, command, args, afterCommand, player };

    const adminCommands = new Set([
      'ativarbot','ativarboasvindas','registrararea','caminho','addclass','addraca','addcity','definircity',
      'criarsubclasse','addsubclasse','criarcargo','addcargo','addxp','additem','addgold','removegold','setgold',
      'setlevel','addlevel','addatributos','setatributos','additemloja','setspawn','pagarsalarios','extrato',
      'setinflacao','lojacity'
    ]);
    if (adminCommands.has(command) && !isAdmin(senderId)) {
      // alguns comandos também podem ser usados por líder; tratados dentro do switch
      if (!['extrato', 'lojacity'].includes(command)) {
        await msg.reply('❌ Você não tem permissão para usar este comando.');
        return;
      }
    }

    switch (command) {
      case 'meuid': return reply(msg, `Seu ID é:\n${senderId}\n\nUse no .env:\nADMINS=${senderId}`);
      case 'ativarbot': return cmdAtivarBot(ctx);
      case 'ativarboasvindas': return cmdAtivarBoasVindas(ctx);
      case 'menu': return cmdMenu(ctx);
      case 'registrararea': return cmdRegistrarArea(ctx);
      case 'caminho': return cmdCaminho(ctx);
      case 'addclass': return addNamed('classes', afterCommand, msg, 'Classe');
      case 'addraca': return addNamed('races', afterCommand, msg, 'Raça');
      case 'criarsubclasse': return addNamed('subclasses', afterCommand, msg, 'Subclasse');
      case 'addcity': return cmdAddCity(ctx);
      case 'definircity': return cmdDefinirCity(ctx);
      case 'registrar':
      case 'registro': return cmdRegistrar(ctx);
      case 'perfil': return cmdPerfil(ctx);
      case 'inventario': return cmdInventario(ctx);
      case 'gold': return playerRequired(ctx, () => reply(msg, `💰 Carteira de @${senderId.split('@')[0]}: ${moneyToString(player.gold)} Gold`, { mentions: [senderId] }));
      case 'loja': return cmdLoja(ctx);
      case 'comprar': return cmdComprar(ctx);
      case 'additemloja': return cmdAddItemLoja(ctx);
      case 'setspawn': return cmdSetSpawn(ctx);
      case 'infoarea': return cmdInfoArea(ctx);
      case 'caca': return cmdCaca(ctx);
      case 'coleta': return cmdColeta(ctx);
      case 'status': return cmdStatus(ctx);
      case 'viajar': return cmdViajar(ctx);
      case 'pix': return cmdPix(ctx);
      case 'transferir': return cmdTransferir(ctx);
      case 'criarcargo': return cmdCriarCargo(ctx);
      case 'addcargo': return cmdAddCargo(ctx);
      case 'addsubclasse': return cmdAddSubclasse(ctx);
      case 'addxp': return cmdAddXp(ctx);
      case 'additem': return cmdAddItem(ctx);
      case 'addgold': return cmdGoldAdmin(ctx, 'add');
      case 'removegold': return cmdGoldAdmin(ctx, 'remove');
      case 'setgold': return cmdGoldAdmin(ctx, 'set');
      case 'setlevel': return cmdLevelAdmin(ctx, 'set');
      case 'addlevel': return cmdLevelAdmin(ctx, 'add');
      case 'addatributos': return cmdAttrAdmin(ctx, 'add');
      case 'setatributos': return cmdAttrAdmin(ctx, 'set');
      case 'pagarsalarios': return cmdPagarSalarios(ctx);
      case 'ajustarsalario': return cmdAjustarSalario(ctx);
      case 'lojacity': return cmdLojaCity(ctx);
      case 'citycomprar': return cmdCityComprar(ctx);
      case 'citysaldo': return cmdCitySaldo(ctx);
      case 'extrato': return cmdExtrato(ctx);
      case 'pib': return cmdPib(ctx);
      case 'setinflacao': return cmdSetInflacao(ctx);
      case 'fotoperfil': return cmdFotoPerfil(ctx);
      case 'criarcard': return cmdCriarCard(ctx, 'skill');
      case 'criarcardpp': return cmdCriarCard(ctx, 'player');
      default: return reply(msg, `Comando não reconhecido. Use ${PREFIX}menu.`);
    }
  } catch (err) {
    console.error(err);
    await msg.reply(`❌ Erro: ${err.message || err}`);
  }
});

function isAdmin(id) { return ADMINS.has(id); }
async function isGroupActive(groupId) {
  const row = db.prepare('SELECT bot_active FROM groups WHERE id=?').get(groupId);
  return !!(row && row.bot_active === 1);
}
function reply(msg, text, options = {}) { return msg.reply(text, undefined, options); }
function getPlayer(whatsappId) { return db.prepare('SELECT * FROM players WHERE whatsapp_id=?').get(whatsappId); }
function getPlayerByMention(msg) { const id = mentionedUserId(msg); return id ? getPlayer(id) : null; }
function playerRequired(ctx, fn) { if (!ctx.player) return reply(ctx.msg, `❌ Você precisa se registrar primeiro com ${PREFIX}registrar Nome.`); return fn(); }
function isBusy(playerId) {
  const row = db.prepare('SELECT * FROM player_busy WHERE player_id=?').get(playerId);
  if (!row) return false;
  if (row.ends_at <= Date.now()) { db.prepare('DELETE FROM player_busy WHERE player_id=?').run(playerId); return false; }
  return true;
}
function currentAreaByChat(chatId) { return db.prepare('SELECT a.* FROM areas a WHERE a.group_id=?').get(chatId); }
function findByName(table, name) { return db.prepare(`SELECT * FROM ${table} WHERE lower(name)=lower(?)`).get(name); }
function listActive(table) { return db.prepare(`SELECT * FROM ${table} WHERE active=1 ORDER BY id`).all(); }
function setPlayerBusy(playerId, action, seconds) { db.prepare('INSERT INTO player_busy(player_id, action, ends_at) VALUES(?,?,?) ON CONFLICT(player_id) DO UPDATE SET action=excluded.action, ends_at=excluded.ends_at').run(playerId, action, Date.now() + seconds * 1000); }

async function cmdAtivarBot({ msg, chat, chatId }) {
  if (!isGroupId(chatId)) return reply(msg, '❌ Use este comando dentro de um grupo.');
  db.prepare('INSERT INTO groups(id, name, bot_active) VALUES(?,?,1) ON CONFLICT(id) DO UPDATE SET name=excluded.name, bot_active=1').run(chatId, chat.name || '', 1);
  return reply(msg, '✅ Bot ativado neste grupo.');
}
async function cmdAtivarBoasVindas({ msg, chatId, afterCommand }) {
  if (!isGroupId(chatId)) return reply(msg, '❌ Use este comando dentro de um grupo.');
  if (!afterCommand) return reply(msg, `Use: ${PREFIX}ativarboasvindas sua mensagem`);
  db.prepare('INSERT INTO groups(id, bot_active, welcome_active, welcome_message) VALUES(?,1,1,?) ON CONFLICT(id) DO UPDATE SET bot_active=1, welcome_active=1, welcome_message=excluded.welcome_message').run(chatId, afterCommand);
  return reply(msg, '✅ Boas-vindas configuradas neste grupo.');
}
async function cmdMenu({ msg, args }) {
  const section = (args[0] || '').toLowerCase();
  const menus = {
    player: `👤 Menu Player\n${PREFIX}registrar Nome\n${PREFIX}perfil\n${PREFIX}inventario\n${PREFIX}gold\n${PREFIX}extrato\n${PREFIX}fotoperfil\n${PREFIX}pix @player valor\n${PREFIX}transferir item @player Nome qtd`,
    viagem: `🗺️ Menu Viagem\n${PREFIX}caminho\n${PREFIX}viajar número\n${PREFIX}infoarea\n${PREFIX}status`,
    loja: `🛒 Menu Loja\n${PREFIX}loja\n${PREFIX}comprar Nome do Item`,
    admin: `🛡️ Menu Admin\n${PREFIX}meuid\n${PREFIX}ativarbot\n${PREFIX}ativarboasvindas msg\n${PREFIX}registrararea Nome\n${PREFIX}caminho "Área A" "Área B" Block/Free\n${PREFIX}addclass Nome\n${PREFIX}addraca Nome\n${PREFIX}addcity Nome\n${PREFIX}definircity Nome\n${PREFIX}additemloja\n${PREFIX}setspawn\n${PREFIX}lojacity add Nome preço`,
    economia: `💰 Menu Economia\n${PREFIX}pib\n${PREFIX}extrato\n${PREFIX}extrato cidade\n${PREFIX}citysaldo\n${PREFIX}pagarsalarios\n${PREFIX}ajustarsalario Cargo Valor`
  };
  if (menus[section]) return reply(msg, menus[section]);
  return reply(msg, `📜 Menu Principal\n${PREFIX}menu player\n${PREFIX}menu viagem\n${PREFIX}menu loja\n${PREFIX}menu economia\n${PREFIX}menu admin`);
}
async function cmdRegistrarArea({ msg, chatId, afterCommand }) {
  if (!isGroupId(chatId)) return reply(msg, '❌ Use dentro do grupo da área.');
  const name = afterCommand.trim(); if (!name) return reply(msg, `Use: ${PREFIX}registrararea NomeDaÁrea`);
  db.prepare('INSERT INTO areas(name, group_id) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET group_id=excluded.group_id').run(name, chatId);
  const area = findByName('areas', name);
  db.prepare('INSERT INTO groups(id, bot_active, area_id) VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET bot_active=1, area_id=excluded.area_id').run(chatId, area.id);
  return reply(msg, `✅ Área registrada: ${name}`);
}
async function cmdCaminho({ msg, chatId, args }) {
  if (args.length === 0) {
    const area = currentAreaByChat(chatId); if (!area) return reply(msg, '❌ Este grupo não está registrado como área.');
    const rows = db.prepare(`SELECT p.status, a.name FROM paths p JOIN areas a ON a.id=p.dest_area_id WHERE p.origin_area_id=? ORDER BY a.name`).all(area.id);
    if (!rows.length) return reply(msg, '🗺️ Nenhum caminho cadastrado nesta área.');
    return reply(msg, '🗺️ Caminhos disponíveis:\n' + rows.map((r,i)=>`${i+1}. ${r.name} — ${r.status}`).join('\n'));
  }
  let status = 'Free';
  if (['block','free'].includes(String(args[args.length-1]).toLowerCase())) status = args.pop().toLowerCase() === 'block' ? 'Block' : 'Free';
  if (args.length < 2) return reply(msg, `Use: ${PREFIX}caminho "Área A" "Área B" Block/Free`);
  const a = findByName('areas', args[0]); const b = findByName('areas', args[1]);
  if (!a || !b) return reply(msg, '❌ Área origem ou destino não encontrada.');
  db.prepare('INSERT INTO paths(origin_area_id,dest_area_id,status) VALUES(?,?,?) ON CONFLICT(origin_area_id,dest_area_id) DO UPDATE SET status=excluded.status').run(a.id,b.id,status);
  return reply(msg, `✅ Caminho ${a.name} → ${b.name}: ${status}`);
}
async function addNamed(table, name, msg, label) {
  if (!name.trim()) return reply(msg, `Use: ${PREFIX}${table === 'classes' ? 'addclass' : table === 'races' ? 'addraca' : 'criarsubclasse'} Nome`);
  db.prepare(`INSERT INTO ${table}(name) VALUES(?) ON CONFLICT(name) DO UPDATE SET active=1`).run(name.trim());
  return reply(msg, `✅ ${label} cadastrada: ${name.trim()}`);
}
async function cmdAddCity({ msg, afterCommand }) {
  const name = afterCommand.trim(); if (!name) return reply(msg, `Use: ${PREFIX}addcity NomeDaCidade`);
  const central = getMeta('central_bank_gold');
  if (!gteMoney(central, CITY_CREATION_COST)) return reply(msg, '❌ Banco do RPG sem saldo para criar cidade.');
  db.prepare('INSERT INTO cities(name, bank_gold) VALUES(?,?)').run(name, CITY_CREATION_COST);
  setMeta('central_bank_gold', subMoney(central, CITY_CREATION_COST));
  addTransaction('city_create', 'bank', 'central', 'city', name, CITY_CREATION_COST, `Fundação da cidade ${name}`);
  return reply(msg, `✅ Cidade criada: ${name}\nBanco da cidade: ${moneyToString(CITY_CREATION_COST)} Gold`);
}
async function cmdDefinirCity({ msg, chatId, afterCommand }) {
  const name = afterCommand.trim(); const city = findByName('cities', name);
  if (!city) return reply(msg, '❌ Cidade não encontrada.');
  db.prepare('UPDATE cities SET group_id=? WHERE id=?').run(chatId, city.id);
  db.prepare('INSERT INTO groups(id, bot_active, city_id) VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET bot_active=1, city_id=excluded.city_id').run(chatId, city.id);
  let area = db.prepare('SELECT * FROM areas WHERE group_id=?').get(chatId);
  if (!area) { db.prepare('INSERT INTO areas(name, group_id, city_id) VALUES(?,?,?)').run(name, chatId, city.id); area = findByName('areas', name); }
  db.prepare('UPDATE cities SET group_id=? WHERE id=?').run(chatId, city.id);
  return reply(msg, `✅ Este grupo agora é a cidade principal: ${name}`);
}
async function cmdRegistrar({ msg, senderId, chatId, afterCommand }) {
  if (getPlayer(senderId)) return reply(msg, '❌ Você já possui personagem registrado.');
  const name = afterCommand.trim(); if (!name) return reply(msg, `Use: ${PREFIX}registrar Nome`);
  const races = listActive('races'); if (!races.length) return reply(msg, '❌ Nenhuma raça cadastrada.');
  db.prepare('INSERT OR REPLACE INTO registration_sessions(whatsapp_id,chat_id,step,name) VALUES(?,?,?,?)').run(senderId, chatId, 'race', name);
  return reply(msg, `Escolha sua raça:\n\n${races.map((r,i)=>`${i+1}. ${r.name}`).join('\n')}`);
}
async function handleRegistrationSession(msg, senderId, body) {
  const session = db.prepare('SELECT * FROM registration_sessions WHERE whatsapp_id=?').get(senderId);
  if (!session) return false;
  if (!body.startsWith(PREFIX)) {
    const choice = Number(body.trim());
    if (!Number.isInteger(choice) || choice < 1) return true;
    if (session.step === 'race') {
      const races = listActive('races'); const race = races[choice-1]; if (!race) { await msg.reply('❌ Opção inválida.'); return true; }
      db.prepare('UPDATE registration_sessions SET race_id=?, step=? WHERE whatsapp_id=?').run(race.id, 'class', senderId);
      const classes = listActive('classes'); await msg.reply(`Escolha sua classe:\n\n${classes.map((c,i)=>`${i+1}. ${c.name}`).join('\n')}`); return true;
    }
    if (session.step === 'class') {
      const classes = listActive('classes'); const cls = classes[choice-1]; if (!cls) { await msg.reply('❌ Opção inválida.'); return true; }
      db.prepare('UPDATE registration_sessions SET class_id=?, step=? WHERE whatsapp_id=?').run(cls.id, 'city', senderId);
      const cities = db.prepare('SELECT * FROM cities ORDER BY id').all(); await msg.reply(`Escolha sua cidade inicial:\n\n${cities.map((c,i)=>`${i+1}. ${c.name}`).join('\n')}`); return true;
    }
    if (session.step === 'city') {
      const cities = db.prepare('SELECT * FROM cities ORDER BY id').all(); const city = cities[choice-1]; if (!city) { await msg.reply('❌ Opção inválida.'); return true; }
      const cargo = ensureCargo('Explorador','0');
      const area = city.group_id ? db.prepare('SELECT * FROM areas WHERE group_id=?').get(city.group_id) : null;
      db.prepare(`INSERT INTO players(whatsapp_id,name,cargo_id,city_id,class_id,race_id,current_area_id,current_group_id,gold,level,xp,attributes_total,attributes_available)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(senderId, session.name, cargo.id, city.id, session.class_id, session.race_id, area?.id || null, city.group_id || null, PLAYER_INITIAL_GOLD, 1, '0', ATTRIBUTES_PER_LEVEL, ATTRIBUTES_PER_LEVEL);
      db.prepare('DELETE FROM registration_sessions WHERE whatsapp_id=?').run(senderId);
      await msg.reply(`✅ Personagem criado!\n\nNome: ${session.name}\nGold: ${moneyToString(PLAYER_INITIAL_GOLD)}\nNível: 1\nXP: ${progressBar('0', xpRequired(1))}\nAtributos Disponíveis: ${moneyToString(ATTRIBUTES_PER_LEVEL)}`);
      // Tenta mover para o grupo da cidade
      try {
        if (city.group_id && msg.from !== city.group_id) {
          const dest = await client.getChatById(city.group_id);
          await dest.addParticipants([senderId]);
          const current = await msg.getChat();
          if (current.isGroup) await current.removeParticipants([senderId]);
        }
      } catch (e) { await msg.reply('⚠️ Personagem criado, mas não consegui mover você para o grupo da cidade. Ajuste sua privacidade/adicone o bot e peça o link ao admin.'); }
      return true;
    }
  }
  return false;
}
async function cmdPerfil({ msg, player }) {
  if (!player) return reply(msg, `❌ Registre-se com ${PREFIX}registrar Nome.`);
  const row = db.prepare(`SELECT p.*, c.name class_name, r.name race_name, s.name subclass_name, ca.name cargo_name, ci.name city_name
    FROM players p
    LEFT JOIN classes c ON c.id=p.class_id
    LEFT JOIN races r ON r.id=p.race_id
    LEFT JOIN subclasses s ON s.id=p.subclass_id
    LEFT JOIN cargos ca ON ca.id=p.cargo_id
    LEFT JOIN cities ci ON ci.id=p.city_id
    WHERE p.id=?`).get(player.id);
  const required = xpRequired(row.level);
  return reply(msg, `👤 Perfil\n\nNome: ${row.name}\nTítulo: ${row.title}\nCargo: ${row.cargo_name || 'Explorador'}\nCidade: ${row.city_name || 'Nenhuma'}\nClasse: ${row.class_name || 'Nenhuma'}\nSubclasse: ${row.subclass_name || 'Nenhuma'}\nRaça: ${row.race_name || 'Nenhuma'}\n\n💰 Gold: ${moneyToString(row.gold)}\nAtributos Totais: ${moneyToString(row.attributes_total)}\nAtributos Disponíveis: ${moneyToString(row.attributes_available)}\n\nNível: ${row.level}\nXP: ${progressBar(row.xp, required)}\nXP atual: ${moneyToString(row.xp)} / ${moneyToString(required)}`);
}
async function cmdInventario({ msg, player }) {
  if (!player) return reply(msg, `❌ Registre-se com ${PREFIX}registrar Nome.`);
  const items = db.prepare('SELECT * FROM inventory WHERE player_id=? AND quantity>0 ORDER BY category, item_name').all(player.id);
  let text = `🎒 Inventário\n\n💰 Carteira: ${moneyToString(player.gold)} Gold\n`;
  if (!items.length) text += '\nVazio.';
  else text += '\n' + items.map(i => `- ${i.item_name} x${i.quantity}${i.durability_max ? ` (${i.durability_current}/${i.durability_max})` : ''}`).join('\n');
  return reply(msg, text);
}
async function cmdLoja({ msg }) {
  const rows = db.prepare('SELECT * FROM shop_items WHERE active=1 ORDER BY category, level_required, name').all();
  if (!rows.length) return reply(msg, '🛒 Loja vazia.');
  return reply(msg, '🛒 Loja\n\n' + rows.map(i => `[${i.category}] ${i.name}\nLevel: ${i.level_required} | Preço: ${moneyToString(i.price)} Gold`).join('\n\n'));
}
async function cmdAddItemLoja({ msg }) {
  const fields = parseMultiLineFields(msg.body);
  const name = fields.nome; const level = Number(fields.level || 1); const category = fields.categoria || 'Outro'; const price = fields['preço'] || fields.preco;
  if (!name || !price) return reply(msg, `Use:\n${PREFIX}additemloja\nNome: Espada Comum\nLevel: 1\nCategoria: Arma\nPreço: 300`);
  db.prepare('INSERT INTO shop_items(name,level_required,category,price) VALUES(?,?,?,?) ON CONFLICT(name) DO UPDATE SET level_required=excluded.level_required, category=excluded.category, price=excluded.price, active=1').run(name, level, category, parseMoney(price).toString());
  return reply(msg, `✅ Item adicionado à loja: ${name}`);
}
async function cmdComprar({ msg, player, afterCommand }) {
  if (!player) return reply(msg, `❌ Registre-se primeiro.`);
  const item = findByName('shop_items', afterCommand.trim()); if (!item) return reply(msg, '❌ Item não encontrado na loja.');
  const price = applyInflation(item.price);
  if (player.level < item.level_required) return reply(msg, `❌ Level necessário: ${item.level_required}.`);
  if (!gteMoney(player.gold, price)) return reply(msg, '❌ Gold insuficiente.');
  db.prepare('UPDATE players SET gold=? WHERE id=?').run(subMoney(player.gold, price), player.id);
  setMeta('central_bank_gold', addMoney(getMeta('central_bank_gold'), price));
  addInventory(player.id, item.name, 1, item.category, item.category.toLowerCase() === 'ferramenta' ? 10 : null);
  addTransaction('shop_buy', 'player', player.id, 'bank', 'central', price, `Compra: ${item.name}`);
  addPib('shop_buy', price, `Compra: ${item.name}`);
  return reply(msg, `✅ Compra realizada: ${item.name}\nPreço: ${moneyToString(price)} Gold`);
}
function applyInflation(price) { const mult = Number(getMeta('inflation_multiplier','1.00')); return (parseMoney(price) * BigInt(Math.round(mult * 100)) / 100n).toString(); }
function addInventory(playerId, itemName, qty, category=null, durabilityMax=null, durabilityCurrent=null) {
  if (durabilityMax) {
    const current = durabilityCurrent ?? durabilityMax;
    db.prepare('INSERT INTO inventory(player_id,item_name,quantity,category,durability_current,durability_max) VALUES(?,?,?,?,?,?)').run(playerId,itemName,qty,category,current,durabilityMax); return;
  }
  const row = db.prepare('SELECT * FROM inventory WHERE player_id=? AND item_name=? AND durability_max IS NULL AND equipped=0').get(playerId,itemName);
  if (row) db.prepare('UPDATE inventory SET quantity=quantity+? WHERE id=?').run(qty,row.id);
  else db.prepare('INSERT INTO inventory(player_id,item_name,quantity,category) VALUES(?,?,?,?)').run(playerId,itemName,qty,category);
}
async function cmdSetSpawn({ msg, chatId }) {
  const area = currentAreaByChat(chatId); if (!area) return reply(msg, '❌ Este grupo não é uma área.');
  const f = parseMultiLineFields(msg.body); const name=f.nome; const type=f.tipo; const quantity=Number(f.quantidade); const tool=f.ferramenta || 'Nenhuma'; const drops=f.drops || f.drop;
  if (!name || !type || !quantity || !drops) return reply(msg, `Use:\n${PREFIX}setspawn\nNome: Falcões Do Vento\nTipo: Caça\nQuantidade: 1000\nFerramenta: Nenhuma\nDrops: 10 Gold 100%, 200 XP 100%`);
  db.prepare('INSERT INTO spawns(area_id,name,type,quantity_max,quantity_current,tool_required,drops_text) VALUES(?,?,?,?,?,?,?) ON CONFLICT(area_id,name) DO UPDATE SET type=excluded.type, quantity_max=excluded.quantity_max, quantity_current=excluded.quantity_max, tool_required=excluded.tool_required, drops_text=excluded.drops_text, active=1').run(area.id,name,type,quantity,quantity,tool,drops);
  return reply(msg, `✅ Spawn configurado: ${name}`);
}
async function cmdInfoArea({ msg, chatId }) {
  const area = currentAreaByChat(chatId); if (!area) return reply(msg, '❌ Este grupo não está registrado como área.');
  const spawns = db.prepare('SELECT * FROM spawns WHERE area_id=? AND active=1 ORDER BY type,name').all(area.id);
  const paths = db.prepare('SELECT p.status, a.name FROM paths p JOIN areas a ON a.id=p.dest_area_id WHERE p.origin_area_id=?').all(area.id);
  let text = `📍 Área Atual: ${area.name}\n`;
  if (spawns.length) text += '\nRecursos:\n' + spawns.map(s => `- ${s.name} [${s.type}] ${s.quantity_current}/${s.quantity_max}${s.tool_required && s.tool_required !== 'Nenhuma' ? ` | Ferramenta: ${s.tool_required}` : ''}`).join('\n');
  if (paths.length) text += '\n\nCaminhos:\n' + paths.map((p,i)=>`${i+1}. ${p.name} — ${p.status}`).join('\n');
  return reply(msg, text);
}
async function cmdCaca(ctx) { return doFarm(ctx, 'Caça'); }
async function cmdColeta(ctx) { return doFarm(ctx, 'Coleta'); }
async function doFarm({ msg, chatId, player, args, command }) {
  if (!player) return reply(msg, '❌ Registre-se primeiro.');
  const area = currentAreaByChat(chatId); if (!area) return reply(msg, '❌ Este grupo não é uma área.');
  const qty = command === 'caca' ? Number(args[args.length-1] || 1) : 1;
  const nameParts = command === 'caca' ? args.slice(0,-1) : args;
  const name = nameParts.join(' '); if (!name) return reply(msg, `Use: ${PREFIX}${command} Nome ${command === 'caca' ? 'quantidade' : ''}`);
  const spawn = db.prepare('SELECT * FROM spawns WHERE area_id=? AND lower(name)=lower(?) AND lower(type)=lower(?)').get(area.id, name, command === 'caca' ? 'caça' : 'coleta');
  if (!spawn) return reply(msg, '❌ Spawn não encontrado nesta área.');
  if (spawn.quantity_current <= 0) return reply(msg, '❌ Este spawn está esgotado até o próximo ciclo.');
  const amount = Math.min(qty || 1, spawn.quantity_current);
  if (command === 'caca') {
    const { dateKey, cycleKey } = cycleKeys();
    const limit = db.prepare('SELECT count FROM hunt_limits WHERE player_id=? AND date_key=? AND cycle_key=?').get(player.id,dateKey,cycleKey)?.count || 0;
    if (limit + amount > 75) return reply(msg, `❌ Limite do ciclo: 75 caças. Você já usou ${limit}.`);
    const dayRows = db.prepare('SELECT sum(count) total FROM hunt_limits WHERE player_id=? AND date_key=?').get(player.id,dateKey);
    if ((dayRows.total || 0) + amount > 150) return reply(msg, '❌ Limite diário de 150 caças atingido.');
    db.prepare('INSERT INTO hunt_limits(player_id,date_key,cycle_key,count) VALUES(?,?,?,?) ON CONFLICT(player_id,date_key,cycle_key) DO UPDATE SET count=count+excluded.count').run(player.id,dateKey,cycleKey,amount);
  }
  if (spawn.tool_required && spawn.tool_required !== 'Nenhuma') {
    const tool = db.prepare('SELECT * FROM inventory WHERE player_id=? AND lower(item_name)=lower(?) AND durability_current>0 ORDER BY durability_current ASC').get(player.id, spawn.tool_required);
    if (!tool) return reply(msg, `❌ Ferramenta necessária: ${spawn.tool_required}`);
    consumeTool(tool.id, amount);
  }
  db.prepare('UPDATE spawns SET quantity_current=quantity_current-? WHERE id=?').run(amount, spawn.id);
  const rewards = rollDrops(spawn.drops_text, amount);
  applyRewards(player, rewards, area.city_id);
  const seconds = Math.max(15, Math.ceil(amount * Math.max(3, 12 - player.level)));
  setPlayerBusy(player.id, command === 'caca' ? `Caçando ${spawn.name}` : `Coletando ${spawn.name}`, seconds);
  return reply(msg, `✅ Ação iniciada: ${spawn.name} x${amount}\nTempo ocupado: ${seconds}s\n\nRecompensas já calculadas:\n${formatRewards(rewards)}`);
}
function consumeTool(toolId, uses) {
  const tool = db.prepare('SELECT * FROM inventory WHERE id=?').get(toolId);
  let left = tool.durability_current - uses;
  if (left <= 0) db.prepare('DELETE FROM inventory WHERE id=?').run(toolId);
  else db.prepare('UPDATE inventory SET durability_current=? WHERE id=?').run(left, toolId);
}
function rollDrops(text, times) {
  const rewards = { gold: 0n, xp: 0n, items: new Map() };
  const parts = text.split(',').map(p=>p.trim()).filter(Boolean);
  for (let i=0;i<times;i++) for (const part of parts) {
    const m = part.match(/(.+?)\s+(\d+)%$/); if (!m) continue;
    const reward = m[1].trim(); const chance = Number(m[2]); if (Math.random()*100 > chance) continue;
    const rm = reward.match(/^(\d+)\s+(Gold|XP|Xp)$/i);
    if (rm) { if (/gold/i.test(rm[2])) rewards.gold += BigInt(rm[1]); else rewards.xp += BigInt(rm[1]); }
    else rewards.items.set(reward, (rewards.items.get(reward)||0)+1);
  }
  return rewards;
}
function applyRewards(player, rewards, cityId) {
  let newGold = addMoney(player.gold, rewards.gold.toString());
  let newXp = addMoney(player.xp, rewards.xp.toString());
  const levelData = applyXpLevel(player.level, newXp, player.attributes_total, player.attributes_available);
  db.prepare('UPDATE players SET gold=?, xp=?, level=?, attributes_total=?, attributes_available=? WHERE id=?').run(newGold, levelData.xp, levelData.level, levelData.totalAttr, levelData.availAttr, player.id);
  if (rewards.gold > 0n) { addTransaction('farm_gold', 'system', 'farm', 'player', player.id, rewards.gold.toString(), 'Gold de Farm/Dungeon'); addPib('farm_gold', rewards.gold.toString(), 'Gold gerado por Farm'); }
  if (cityId && rewards.gold > 0n) {
    const bonus = rewards.gold / 2n; const city = db.prepare('SELECT * FROM cities WHERE id=?').get(cityId);
    if (city) { db.prepare('UPDATE cities SET bank_gold=? WHERE id=?').run(addMoney(city.bank_gold, bonus.toString()), city.id); addTransaction('city_farm_bonus','system','farm','city',city.id,bonus.toString(),'Bônus 50% de Farm/Dungeon'); addPib('city_farm_bonus', bonus.toString(), 'Bônus de cidade'); }
  }
  for (const [name, qty] of rewards.items.entries()) addInventory(player.id, name, qty, 'Material');
}
function applyXpLevel(level, xp, totalAttr, availAttr) {
  let lvl = level; let x = parseMoney(xp); let total = parseMoney(totalAttr); let avail = parseMoney(availAttr);
  while (x >= parseMoney(xpRequired(lvl))) { x -= parseMoney(xpRequired(lvl)); lvl++; total += parseMoney(ATTRIBUTES_PER_LEVEL); avail += parseMoney(ATTRIBUTES_PER_LEVEL); }
  return { level: lvl, xp: x.toString(), totalAttr: total.toString(), availAttr: avail.toString() };
}
function formatRewards(rewards) {
  const arr=[]; if (rewards.gold>0n) arr.push(`+${moneyToString(rewards.gold)} Gold`); if (rewards.xp>0n) arr.push(`+${moneyToString(rewards.xp)} XP`); for (const [k,v] of rewards.items) arr.push(`${k} x${v}`); return arr.length?arr.join('\n'):'Nenhum drop.';
}
async function cmdStatus({ msg, player }) { if (!player) return reply(msg,'Sem personagem.'); const b=db.prepare('SELECT * FROM player_busy WHERE player_id=?').get(player.id); if (!b||b.ends_at<=Date.now()) return reply(msg,'✅ Você está livre.'); return reply(msg,`⏳ Ocupado: ${b.action}\nTermina em: ${Math.ceil((b.ends_at-Date.now())/1000)}s`); }
async function cmdViajar({ msg, chatId, player, args }) {
  if (!player) return reply(msg,'❌ Registre-se primeiro.');
  const area = currentAreaByChat(chatId); if (!area) return reply(msg,'❌ Este grupo não é uma área.');
  const paths = db.prepare('SELECT p.*, a.name, a.group_id, a.id dest_id FROM paths p JOIN areas a ON a.id=p.dest_area_id WHERE p.origin_area_id=? ORDER BY a.name').all(area.id);
  const idx = Number(args[0])-1; const chosen = paths[idx]; if (!chosen) return reply(msg, '❌ Caminho inválido. Use $caminho para listar.');
  if (chosen.status !== 'Free') return reply(msg,'❌ Caminho bloqueado.');
  if (!chosen.group_id) return reply(msg,'❌ Área destino não possui grupo definido.');
  try { const dest=await client.getChatById(chosen.group_id); await dest.addParticipants([player.whatsapp_id]); const curr=await msg.getChat(); if(curr.isGroup) await curr.removeParticipants([player.whatsapp_id]); } catch(e) { return reply(msg,'⚠️ Não consegui mover você. Verifique privacidade e se o bot é admin nos dois grupos.'); }
  db.prepare('UPDATE players SET current_area_id=?, current_group_id=? WHERE id=?').run(chosen.dest_id, chosen.group_id, player.id);
}
async function cmdPix({ msg, player, afterCommand }) {
  if (!player) return reply(msg,'❌ Registre-se primeiro.'); const target = getPlayerByMention(msg); if (!target) return reply(msg,`Use: ${PREFIX}pix @player valor`);
  if (player.current_area_id !== target.current_area_id) return reply(msg,'❌ Ambos precisam estar na mesma área.');
  const amountText = afterCommand.replace(/@\d+/g,'').trim().split(/\s+/).pop(); const amount=parseMoney(amountText);
  if (amount<=0n) return reply(msg,'❌ Valor inválido.'); if (!gteMoney(player.gold, amount.toString())) return reply(msg,'❌ Gold insuficiente.');
  db.prepare('UPDATE players SET gold=? WHERE id=?').run(subMoney(player.gold, amount.toString()), player.id);
  db.prepare('UPDATE players SET gold=? WHERE id=?').run(addMoney(target.gold, amount.toString()), target.id);
  addTransaction('pix','player',player.id,'player',target.id,amount.toString(),'PIX entre players'); addPib('pix',amount.toString(),'PIX entre players');
  return reply(msg, `💰 PIX realizado!\n@${player.whatsapp_id.split('@')[0]} enviou ${moneyToString(amount)} Gold para @${target.whatsapp_id.split('@')[0]}.`, { mentions:[player.whatsapp_id,target.whatsapp_id] });
}
async function cmdTransferir({ msg, player, args }) {
  if (!player) return reply(msg,'❌ Registre-se primeiro.'); if ((args[0]||'').toLowerCase() !== 'item') return reply(msg,`Use: ${PREFIX}transferir item @player Nome quantidade`);
  const target = getPlayerByMention(msg); if (!target) return reply(msg,`Use: ${PREFIX}transferir item @player Nome quantidade`); if (player.current_area_id !== target.current_area_id) return reply(msg,'❌ Ambos precisam estar na mesma área.');
  const rest = msg.body.replace(/^\$transferir\s+item/i,'').replace(/@\d+/g,'').trim(); const parts=quoteTokenizer(rest); const qty=Number(parts.pop()); const itemName=parts.join(' '); if(!itemName||!qty) return reply(msg,`Use: ${PREFIX}transferir item @player Nome quantidade`);
  const inv=db.prepare('SELECT * FROM inventory WHERE player_id=? AND lower(item_name)=lower(?) AND quantity>=? AND equipped=0 LIMIT 1').get(player.id,itemName,qty); if(!inv) return reply(msg,'❌ Item insuficiente ou equipado.');
  db.prepare('UPDATE inventory SET quantity=quantity-? WHERE id=?').run(qty,inv.id); addInventory(target.id, inv.item_name, qty, inv.category, inv.durability_max || null, inv.durability_current || null);
  addTransaction('item_transfer','player',player.id,'player',target.id,'0',`${inv.item_name} x${qty}`);
  return reply(msg, `🎒 Item transferido: ${inv.item_name} x${qty}`);
}
async function cmdCriarCargo({ msg, args }) { const salary=args.pop(); const name=args.join(' '); if(!name||!salary) return reply(msg,`Use: ${PREFIX}criarcargo Nome Salário`); db.prepare('INSERT INTO cargos(name,salary) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET salary=excluded.salary').run(name, parseMoney(salary).toString()); return reply(msg,`✅ Cargo salvo: ${name} | Salário: ${moneyToString(salary)} Gold/semana`); }
async function cmdAddCargo({ msg }) { const target=getPlayerByMention(msg); if(!target) return reply(msg,`Use: ${PREFIX}addcargo @player Cargo`); const rest=msg.body.replace(/^\$addcargo/i,'').replace(/@\d+/g,'').trim(); const cargo=ensureCargo(rest,'0'); db.prepare('UPDATE players SET cargo_id=? WHERE id=?').run(cargo.id,target.id); return reply(msg,`✅ Cargo aplicado: ${rest}`); }
async function cmdAddSubclasse({ msg }) { const target=getPlayerByMention(msg); if(!target) return reply(msg,`Use: ${PREFIX}addsubclasse @player Nome`); const rest=msg.body.replace(/^\$addsubclasse/i,'').replace(/@\d+/g,'').trim(); const sub=findByName('subclasses',rest); if(!sub) return reply(msg,'❌ Subclasse não encontrada.'); db.prepare('UPDATE players SET subclass_id=? WHERE id=?').run(sub.id,target.id); return reply(msg,`✅ Subclasse aplicada: ${rest}`); }
async function cmdAddXp({ msg, args }) { const target=getPlayerByMention(msg); if(!target) return reply(msg,`Use: ${PREFIX}addxp @player qtd`); const amount=parseMoney(args[args.length-1]); const data=applyXpLevel(target.level, addMoney(target.xp, amount.toString()), target.attributes_total, target.attributes_available); db.prepare('UPDATE players SET xp=?,level=?,attributes_total=?,attributes_available=? WHERE id=?').run(data.xp,data.level,data.totalAttr,data.availAttr,target.id); addPib('admin_xp', amount.toString(), 'XP admin/evento'); return reply(msg,`✅ XP adicionado. Level atual: ${data.level}`); }
async function cmdAddItem({ msg, args }) { const target=getPlayerByMention(msg); if(!target) return reply(msg,`Use: ${PREFIX}additem @player Nome qtd`); const rest=msg.body.replace(/^\$additem/i,'').replace(/@\d+/g,'').trim(); const parts=quoteTokenizer(rest); const qty=Number(parts.pop()); const name=parts.join(' '); addInventory(target.id,name,qty||1,'Admin'); return reply(msg,`✅ Item adicionado: ${name} x${qty||1}`); }
async function cmdGoldAdmin({ msg, args }, mode) { const target=getPlayerByMention(msg); if(!target) return reply(msg,`Use: ${PREFIX}${mode}gold @player qtd`); const amount=parseMoney(args[args.length-1]).toString(); let gold=target.gold; if(mode==='add') gold=addMoney(gold,amount); if(mode==='remove') gold=subMoney(gold,amount); if(mode==='set') gold=amount; db.prepare('UPDATE players SET gold=? WHERE id=?').run(gold,target.id); if(mode==='add') { addPib('dungeon_addgold',amount,'Gold gerado por Dungeon/Admin'); addTransaction('addgold','system','dungeon','player',target.id,amount,'Gold gerado por Dungeon/Admin'); } return reply(msg,`✅ Gold atualizado: ${moneyToString(gold)}`); }
async function cmdLevelAdmin({ msg, args }, mode) { const t=getPlayerByMention(msg); if(!t) return reply(msg,`Use: ${PREFIX}${mode}level @player qtd`); const n=Number(args[args.length-1]); const lvl=mode==='set'?n:t.level+n; const total=(BigInt(ATTRIBUTES_PER_LEVEL)*BigInt(lvl)).toString(); db.prepare('UPDATE players SET level=?,attributes_total=?,attributes_available=? WHERE id=?').run(lvl,total,total,t.id); return reply(msg,`✅ Level atualizado: ${lvl}`); }
async function cmdAttrAdmin({ msg,args },mode){ const t=getPlayerByMention(msg); if(!t)return reply(msg,`Use: ${PREFIX}${mode}atributos @player qtd`); const a=parseMoney(args[args.length-1]).toString(); const total=mode==='set'?a:addMoney(t.attributes_total,a); const avail=mode==='set'?a:addMoney(t.attributes_available,a); db.prepare('UPDATE players SET attributes_total=?,attributes_available=? WHERE id=?').run(total,avail,t.id); return reply(msg,`✅ Atributos atualizados: ${moneyToString(total)}`);}
async function cmdPagarSalarios({ msg }) { const players=db.prepare(`SELECT p.*, ca.name cargo_name, ca.salary cargo_salary, ci.bank_gold city_gold, ci.id city_id FROM players p LEFT JOIN cargos ca ON ca.id=p.cargo_id LEFT JOIN cities ci ON ci.id=p.city_id`).all(); let paid=0n; for(const p of players){ let salary=p.cargo_salary||'0'; const override=db.prepare('SELECT salary FROM city_cargo_salaries WHERE city_id=? AND cargo_id=?').get(p.city_id,p.cargo_id); if(override) salary=override.salary; const s=parseMoney(salary); if(s<=0n) continue; if((p.cargo_name||'').toLowerCase()==='líder de cidade'){ const bank=getMeta('central_bank_gold'); if(gteMoney(bank,s.toString())){ setMeta('central_bank_gold',subMoney(bank,s.toString())); db.prepare('UPDATE players SET gold=? WHERE id=?').run(addMoney(p.gold,s.toString()),p.id); paid+=s; }} else if(p.city_id){ const city=db.prepare('SELECT * FROM cities WHERE id=?').get(p.city_id); if(city&&gteMoney(city.bank_gold,s.toString())){ db.prepare('UPDATE cities SET bank_gold=? WHERE id=?').run(subMoney(city.bank_gold,s.toString()),city.id); db.prepare('UPDATE players SET gold=? WHERE id=?').run(addMoney(p.gold,s.toString()),p.id); paid+=s; }} } addTransaction('weekly_salary','system','salary','players','all',paid.toString(),'Pagamento semanal'); addPib('weekly_salary',paid.toString(),'Salários semanais'); return reply(msg,`✅ Salários pagos: ${moneyToString(paid)} Gold`); }
async function cmdAjustarSalario({ msg, player, args }) { const salary=args.pop(); const cargoName=args.join(' '); const cargo=findByName('cargos',cargoName); if(!cargo) return reply(msg,'❌ Cargo não encontrado.'); if(cargo.name.toLowerCase()==='líder de cidade') return reply(msg,'❌ O salário de Líder de Cidade não pode ser ajustado pela cidade.'); const caller=player; if(!isAdmin(normalizeId(msg.author||msg.from))){ if(!caller) return reply(msg,'❌ Sem permissão.'); const c=db.prepare('SELECT ca.name FROM cargos ca WHERE ca.id=?').get(caller.cargo_id); if(!c || c.name.toLowerCase()!=='líder de cidade') return reply(msg,'❌ Apenas líder de cidade ou admin.'); db.prepare('INSERT INTO city_cargo_salaries(city_id,cargo_id,salary) VALUES(?,?,?) ON CONFLICT(city_id,cargo_id) DO UPDATE SET salary=excluded.salary').run(caller.city_id,cargo.id,parseMoney(salary).toString()); } else { db.prepare('UPDATE cargos SET salary=? WHERE id=?').run(parseMoney(salary).toString(),cargo.id); } return reply(msg,`✅ Salário ajustado: ${cargo.name} = ${moneyToString(salary)} Gold/semana`); }
async function cmdLojaCity({ msg, command, afterCommand, args }) { if(args[0] && args[0].toLowerCase()==='add') { if(!isAdmin(normalizeId(msg.author||msg.from))) return reply(msg,'❌ Apenas admin.'); const price=args[args.length-1]; const name=args.slice(1,-1).join(' '); if(!name||!price) return reply(msg,`Use: ${PREFIX}lojacity add NomeItem preço`); db.prepare('INSERT INTO city_shop_items(name,price) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET price=excluded.price, active=1').run(name,parseMoney(price).toString()); return reply(msg,`✅ Item de melhoria cadastrado: ${name}`); } const rows=db.prepare('SELECT * FROM city_shop_items WHERE active=1 ORDER BY name').all(); if(!rows.length)return reply(msg,'🏰 Loja de cidade vazia.'); return reply(msg,'🏰 Loja de Cidade\n\n'+rows.map(r=>`${r.name} — ${moneyToString(applyInflation(r.price))} Gold`).join('\n')); }
async function cmdCityComprar({ msg, player, afterCommand }) { if(!player)return reply(msg,'❌ Registre-se.'); const cargo=db.prepare('SELECT name FROM cargos WHERE id=?').get(player.cargo_id); if(!isAdmin(normalizeId(msg.author||msg.from)) && (!cargo||cargo.name.toLowerCase()!=='líder de cidade')) return reply(msg,'❌ Apenas Líder de Cidade ou Admin.'); const item=findByName('city_shop_items',afterCommand.trim()); if(!item)return reply(msg,'❌ Melhoria não encontrada.'); const city=db.prepare('SELECT * FROM cities WHERE id=?').get(player.city_id); const price=applyInflation(item.price); if(!city||!gteMoney(city.bank_gold,price))return reply(msg,'❌ Banco da cidade sem saldo.'); db.prepare('UPDATE cities SET bank_gold=? WHERE id=?').run(subMoney(city.bank_gold,price),city.id); setMeta('central_bank_gold',addMoney(getMeta('central_bank_gold'),price)); db.prepare('INSERT INTO city_purchases(city_id,item_name,price,purchased_by_player_id) VALUES(?,?,?,?)').run(city.id,item.name,price,player.id); addTransaction('city_buy','city',city.id,'bank','central',price,`Compra de melhoria: ${item.name}`); addPib('city_buy',price,`Compra de cidade: ${item.name}`); return reply(msg,`✅ Cidade comprou: ${item.name}\nValor: ${moneyToString(price)} Gold`); }
async function cmdCitySaldo({ msg, player }) { if(!player)return reply(msg,'❌ Registre-se.'); const city=db.prepare('SELECT * FROM cities WHERE id=?').get(player.city_id); if(!city)return reply(msg,'❌ Cidade não encontrada.'); return reply(msg,`🏦 Banco de ${city.name}: ${moneyToString(city.bank_gold)} Gold`); }
async function cmdExtrato({ msg,args,player }) { const sub=(args[0]||'').toLowerCase(); let rows=[]; if(sub==='banco'){ if(!isAdmin(normalizeId(msg.author||msg.from)))return reply(msg,'❌ Apenas admin.'); rows=db.prepare("SELECT * FROM transactions WHERE from_type='bank' OR to_type='bank' ORDER BY id DESC LIMIT 20").all(); } else if(sub==='cidade'){ const cityName=args.slice(1).join(' '); const city=cityName?findByName('cities',cityName):db.prepare('SELECT * FROM cities WHERE id=?').get(player?.city_id); if(!city)return reply(msg,'❌ Cidade não encontrada.'); rows=db.prepare("SELECT * FROM transactions WHERE (from_type='city' AND from_id=?) OR (to_type='city' AND to_id=?) ORDER BY id DESC LIMIT 20").all(String(city.id),String(city.id)); } else { const mentioned=getPlayerByMention(msg); if(mentioned && !isAdmin(normalizeId(msg.author||msg.from))) return reply(msg,'❌ Apenas admin pode ver extrato de outro player.'); const target=mentioned||player; if(!target)return reply(msg,'❌ Sem player.'); rows=db.prepare("SELECT * FROM transactions WHERE (from_type='player' AND from_id=?) OR (to_type='player' AND to_id=?) ORDER BY id DESC LIMIT 20").all(String(target.id),String(target.id)); } if(!rows.length)return reply(msg,'📄 Sem movimentações.'); return reply(msg,'📄 Extrato\n\n'+rows.map(r=>`${r.created_at} | ${r.type} | ${moneyToString(r.amount)} Gold | ${r.description||''}`).join('\n')); }
async function cmdPib({ msg }) { const pib=db.prepare('SELECT type, amount FROM pib_logs').all().reduce((a,r)=>a+parseMoney(r.amount),0n); const playerGold=db.prepare('SELECT gold FROM players').all().reduce((a,r)=>a+parseMoney(r.gold),0n); const cityGold=db.prepare('SELECT bank_gold FROM cities').all().reduce((a,r)=>a+parseMoney(r.bank_gold),0n); const bank=parseMoney(getMeta('central_bank_gold')); return reply(msg,`📊 PIB do RPG\n\nPIB Total: ${moneyToString(pib)} Gold\n\nGold em circulação:\nPlayers: ${moneyToString(playerGold)}\nCidades: ${moneyToString(cityGold)}\nBanco do RPG: ${moneyToString(bank)}\n\nInflação atual: ${getMeta('inflation_multiplier','1.00')}x`); }
async function cmdSetInflacao({ msg,args }) { const v=Number(args[0]); if(!v||v<1)return reply(msg,`Use: ${PREFIX}setinflacao 1.05`); setMeta('inflation_multiplier',v.toFixed(2)); return reply(msg,`✅ Inflação atual: ${v.toFixed(2)}x`); }
async function cmdFotoPerfil({ msg, player }) { if(!player)return reply(msg,'❌ Registre-se.'); let mediaMsg=msg; if(!msg.hasMedia && msg.hasQuotedMsg) mediaMsg=await msg.getQuotedMessage(); if(!mediaMsg.hasMedia)return reply(msg,'Envie uma imagem com a legenda $fotoperfil ou responda uma imagem com $fotoperfil.'); const media=await mediaMsg.downloadMedia(); const out=path.resolve(process.cwd(),'data/profile_photos',`${player.id}_${Date.now()}.png`); saveBase64Media(media,out); db.prepare('UPDATE players SET profile_photo_path=? WHERE id=?').run(out,player.id); return reply(msg,'✅ Foto de personagem definida.'); }
async function cmdCriarCard({ msg }, type) { let mediaMsg=msg; if(!msg.hasMedia && msg.hasQuotedMsg) mediaMsg=await msg.getQuotedMessage(); if(!mediaMsg.hasMedia)return reply(msg,`Envie uma imagem com a legenda ${PREFIX}${type==='skill'?'criarcard':'criarcardpp'} ou responda uma imagem com o comando.`); const fields=parseMultiLineFields(msg.body); const media=await mediaMsg.downloadMedia(); const input=path.resolve(process.cwd(),'data/cards',`${Date.now()}_base.png`); saveBase64Media(media,input); const out=await createCard({inputPath:input,fields,type}); const outMedia=MessageMedia.fromFilePath(out); return msg.reply(outMedia); }

cron.schedule('0 0,12 * * *', () => {
  try { db.prepare('UPDATE spawns SET quantity_current=quantity_max WHERE active=1').run(); console.log('Respawn executado.'); }
  catch(e){ console.error('Erro no respawn:', e); }
}, { timezone: TZ });

client.initialize();
