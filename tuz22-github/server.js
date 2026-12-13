const express = require('express'), fs = require('fs'), crypto = require('crypto');
const app = express(), http = require('http').createServer(app);
const io = require('socket.io')(http, { maxHttpBufferSize: 3e5 });
app.get('/', (q, res) => res.sendFile(__dirname + '/index.html'));

const ADMIN = 'yusufxonpro', DB = __dirname + '/data.json';
const BETS = [100,250,500,1000,2000,2500,3500,4000,5000,6500,7500,10000,25000,50000,100000,500000,1000000];
const AVS = ['🦁','🐯','🦊','🐼','🦅','🐺'];
const GIFTS = { '🌹':25, '☕':50, '🍫':100, '🚗':5000, '🚘 Nexia 2':1000000 };
const users = fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB)) : {};
const save = () => fs.writeFileSync(DB, JSON.stringify(users));
const hash = (p, s) => crypto.scryptSync(p, s, 32).toString('hex');
const has = n => Object.prototype.hasOwnProperty.call(users, n);
function create(n, p) {
  const s = crypto.randomBytes(8).toString('hex');
  users[n] = { s, h: hash(p, s), coins: 1000, pts: 0, wins: 0, loss: 0, av: '🦁', ban: false, day: '' };
}
// Admin paroli kodda yozilmaydi, faqat serverda ADMIN_PAROL orqali beriladi
const AP = process.env.ADMIN_PAROL;
if (AP) { if (!has(ADMIN)) create(ADMIN, AP); else users[ADMIN].h = hash(AP, users[ADMIN].s); save(); }

const rooms = {}, online = {};
let nextId = 1;
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const deckNew = () => shuffle([...'♠♥♦♣'].flatMap(s => ['6','7','8','9','10','J','Q','K','A'].map(r => ({ r, s }))));
const me = n => { const { s, h, day, ...u } = users[n]; return { name: n, admin: n === ADMIN, ...u }; };
const push = n => online[n] && online[n].emit('me', me(n));
const lobby = () => io.emit('lobby', Object.values(rooms).map(r => ({ id: r.id, name: r.name, lock: !!r.pass, bet: r.bet, max: r.max, n: r.players.length, on: r.on })));
const say = (r, t) => io.to('r' + r.id).emit('chat', t);

function sync(r) {
  r.players.forEach(p => !p.bot && online[p.name]?.emit('game', {
    id: r.id, key: r.key, name: r.name, on: r.on, host: r.host, bet: r.bet, top: r.top, suit: r.suit, pen: r.pen, turn: r.players[r.turn]?.name, hand: p.hand,
    players: r.players.map(q => ({ name: q.name, n: q.hand.length, av: q.bot ? '🤖' : users[q.name].av }))
  }));
}
const can = (r, c) => r.pen ? c.r === '7' : c.r === 'Q' || c.r === r.top.r || c.s === r.suit;
function take(r, p, n) {
  while (n--) {
    if (!r.deck.length) r.deck = shuffle(r.pile.splice(0));
    if (r.deck.length) p.hand.push(r.deck.pop());
  }
}
function next(r, step = 1) {
  r.turn = (r.turn + step) % r.players.length;
  sync(r);
  const p = r.players[r.turn];
  if (p.bot) setTimeout(() => {
    if (!rooms[r.id] || !r.on || r.players[r.turn] !== p) return;
    const i = p.hand.findIndex(c => can(r, c));
    i < 0 ? draw(r, p) : play(r, p, i, p.hand.find((c, j) => j !== i)?.s);
  }, 900);
}
function draw(r, p) { take(r, p, r.pen || 1); r.pen = 0; next(r); }
function play(r, p, i, suit) {
  const c = p.hand[i];
  if (!c || !can(r, c)) return;
  p.hand.splice(i, 1);
  r.pile.push(r.top);
  r.top = c;
  r.suit = c.r === 'Q' && '♠♥♦♣'.includes(suit || '-') ? suit : c.s;
  if (c.r === '7') r.pen += 2;
  if (!p.hand.length) return finish(r, p);
  next(r, c.r === 'A' ? 2 : 1);
}
function finish(r, w) {
  r.on = false;
  r.players.forEach(p => {
    if (p.bot) return;
    const u = users[p.name];
    if (p === w) { u.coins += r.bet * r.players.length; u.wins++; u.pts += 200; } else { u.loss++; u.pts += 18; }
    push(p.name);
  });
  save(); say(r, '🏆 G‘olib: ' + w.name);
  r.players = r.players.filter(p => !p.bot);
  r.players.forEach(p => p.hand = []);
  sync(r); lobby();
}
function leave(n) {
  for (const r of Object.values(rooms)) {
    const i = r.players.findIndex(p => p.name === n);
    if (i < 0) continue;
    online[n]?.leave('r' + r.id);
    if (r.on) { // o'yin davomida chiqsa o'rniga bot o'tadi
      const p = r.players[i];
      users[n].loss++; save();
      p.name = 'Bot ' + (i + 1); p.bot = true;
      if (r.turn === i) { r.turn = (i + r.players.length - 1) % r.players.length; next(r); }
    } else r.players.splice(i, 1);
    const human = r.players.find(p => !p.bot);
    if (!human) delete rooms[r.id];
    else { if (r.host === n) r.host = human.name; sync(r); }
  }
  lobby();
}

io.on('connection', sock => {
  let name = null, last = 0;
  const on = (ev, fn) => sock.on(ev, d => { try { if (ev === 'auth' || (name && online[name] === sock)) fn(d || {}); } catch (e) { console.error(e); } });
  const err = t => sock.emit('err', t);
  const room = () => Object.values(rooms).find(r => r.players.some(p => p.name === name));

  on('auth', ({ u, p, reg }) => {
    if (Date.now() - last < 1000) return err('Biroz kuting');
    last = Date.now();
    u = String(u); p = String(p);
    if (!/^[a-z]\w{2,15}$/i.test(u) || p.length < 6 || p.length > 50) return err('Username 3–16 belgi, parol kamida 6 belgi');
    if (reg) {
      if (u.toLowerCase() === ADMIN.toLowerCase() || Object.keys(users).some(k => k.toLowerCase() === u.toLowerCase())) return err('Bu username band');
      create(u, p); save();
    } else if (!has(u) || hash(p, users[u].s) !== users[u].h) return err('Username yoki parol xato');
    if (users[u].ban) return err('Akkaunt bloklangan');
    if (name && name !== u) { leave(name); delete online[name]; }
    if (online[u] && online[u] !== sock) { leave(u); online[u].disconnect(); }
    name = u; online[u] = sock;
    push(u); lobby();
  });
  on('daily', () => {
    const u = users[name], d = new Date().toDateString();
    if (u.day === d) return err('Bugungi bonus olingan');
    u.day = d; u.coins += 1000; save(); push(name);
  });
  on('avatar', ({ av }) => {
    if (AVS.includes(av) || (typeof av === 'string' && av.length < 2e5 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(av))) { users[name].av = av; save(); push(name); }
  });
  function join(r, pass, key) {
    if (r.on || r.players.length >= r.max) return err('Xona band');
    if (r.pass && r.pass !== pass && r.key !== key) return err('Parol xato');
    if (users[name].coins < r.bet) return err('Tanga yetarli emas');
    r.players.push({ name, hand: [] }); sock.join('r' + r.id); sync(r); lobby();
  }
  on('create', d => {
    const bet = +d.bet, max = +d.max;
    if (room() || !BETS.includes(bet) || ![2,3,4,5,6].includes(max)) return;
    if (users[name].coins < bet) return err('Tanga yetarli emas');
    const r = { key: crypto.randomBytes(8).toString('hex'), id: nextId++, name: String(d.name || name).slice(0, 24), pass: String(d.pass || '').slice(0, 20), bet, max, host: name, players: [], on: false };
    rooms[r.id] = r; join(r, r.pass);
  });
  on('join', ({ id, pass, key }) => {
    if (room()) return err('Avval hozirgi xonadan chiqing');
    const r = rooms[id];
    if (!r || (key && r.key !== key)) return err('Taklif eskirgan yoki xona yopilgan');
    join(r, pass, key);
  });
  on('online', () => sock.emit('online', Object.keys(online).filter(n => n !== name && !Object.values(rooms).some(r => r.players.some(p => p.name === n)))));
  on('invite', ({ to }) => {
    const r = room();
    if (!r || r.on || !has(to) || !online[to]) return;
    online[to].emit('invite', { from: name, id: r.id, key: r.key });
    err('Taklif yuborildi ✔');
  });
  on('leave', () => leave(name));
  on('start', () => {
    const r = room();
    if (!r || r.on || r.host !== name) return;
    if (r.players.some(p => users[p.name].coins < r.bet)) return err('Kimdadir tanga yetmaydi');
    r.players.forEach(p => { users[p.name].coins -= r.bet; push(p.name); });
    save();
    while (r.players.length < r.max) r.players.push({ name: 'Bot ' + (r.players.length + 1), bot: true });
    r.deck = deckNew(); r.pile = []; r.pen = 0; r.on = true;
    r.players.forEach(p => { p.hand = []; take(r, p, 5); });
    r.top = r.deck.pop(); r.suit = r.top.s; r.turn = -1;
    lobby(); next(r);
  });
  const turn = () => { const r = room(); return r?.on && r.players[r.turn].name === name ? [r, r.players[r.turn]] : null; };
  on('play', ({ i, suit }) => { const t = turn(); if (t) play(...t, i, suit); });
  on('draw', () => { const t = turn(); if (t) draw(...t); });
  on('chat', ({ t }) => { const r = room(); if (r && t) say(r, name + ': ' + String(t).slice(0, 200)); });
  on('gift', ({ g }) => {
    const r = room(), u = users[name];
    if (!r || !Object.keys(GIFTS).includes(g)) return;
    if (name !== ADMIN) { if (u.coins < GIFTS[g]) return err('Tanga yetarli emas'); u.coins -= GIFTS[g]; save(); push(name); }
    say(r, name + ' sovg‘a yubordi: ' + g);
  });
  on('admin', ({ target, act, val }) => {
    if (name !== ADMIN) return;
    if (!has(target)) return err('Bunday foydalanuvchi yo‘q');
    const u = users[target], v = Math.trunc(+val) || 0;
    if (['coins', 'wins', 'loss'].includes(act)) u[act] = Math.max(0, u[act] + v);
    if (act === 'ban' && target !== ADMIN) { u.ban = true; leave(target); online[target]?.disconnect(); }
    if (act === 'unban') u.ban = false;
    save(); push(target); err('Bajarildi ✔');
  });
  sock.on('disconnect', () => { if (name && online[name] === sock) { leave(name); delete online[name]; } });
});
http.listen(process.env.PORT || 3000, () => console.log('Tuz 22 ishga tushdi: http://localhost:' + (process.env.PORT || 3000)));
