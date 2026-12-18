const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http, { maxHttpBufferSize: 4096 });
app.use(express.static('public'));

const GENDERS = ['Male', 'Female'], PREFS = ['Any', 'Male', 'Female'];
const DEPTS = ['CSE','SWE','EEE','ETE','CIS','BBA','MIS','English','LLB','Pharmacy','NFE','Textile Engineering','Architecture','JMC','THM','GED'];
const SPOTS = ['Bro Cafe', '8 No. Gate'];
const ADJ = ['Velvet','Sleepy','Curious','Sunny','Silent','Clever','Cosmic','Gentle','Swift','Lucky'];
const ANI = ['Koala','Falcon','Tiger','Panda','Doyel','Dolphin','Fox','Owl','Otter','Lynx'];
const alias = () => ADJ[Math.random() * ADJ.length | 0] + ' ' + ANI[Math.random() * ANI.length | 0];

const users = new Map(), reports = new Map(), banned = new Set();
let history = []; // Bro Cafe / 8 No. Gate messages, kept for 6 hours only
const RUDE = /\b(fuck\w*|shit|bitch|asshole|bastard|slut|madarchod|chudi\w*|khanki|magi|bokachoda|kuttar)\b/i;
const LINK = /(https?:|www\.|\.(com|net|org|me|xyz)\b|(\d[\s-]?){8,})/i;
const clean = (v, n) => String(v || '').trim().slice(0, n);
const send = (id, e, d) => io.to(id).emit(e, d);
const wants = (a, b) => a.pref === 'Any' || a.pref === b.gender;
const compatible = (a, b) => wants(a, b) && wants(b, a) && !a.blocked.has(b.ip) && !b.blocked.has(a.ip);

function stats() {
  const all = [...users.values()];
  io.emit('stats', {
    online: all.length,
    chats: all.filter(u => u.partner).length / 2,
    spots: Object.fromEntries(SPOTS.map(s => [s, all.filter(u => u.spot === s).length])),
  });
}
function leave(id) {
  const u = users.get(id);
  if (!u) return;
  u.waiting = null;
  const p = users.get(u.partner);
  if (p) { p.partner = null; send(u.partner, 'left'); }
  u.partner = null;
}
function pair(a, b) {
  const x = users.get(a), y = users.get(b);
  x.partner = b; y.partner = a; x.waiting = y.waiting = null;
  x.alias = alias(); y.alias = alias(); // fresh alias for every chat
  send(a, 'matched', { you: x.alias, name: y.alias, dept: y.dept });
  send(b, 'matched', { you: y.alias, name: x.alias, dept: x.dept });
}

io.on('connection', s => {
  const ip = (s.handshake.headers['x-forwarded-for'] || s.handshake.address).split(',')[0].trim();
  let last = 0;
  const on = (e, fn) => s.on(e, d => { const u = users.get(s.id); if (u) fn(u, d); });

  s.on('join', (d, done) => {
    if (typeof done !== 'function') return;
    if (banned.has(ip)) return done({ error: 'You cannot join because your connection has received multiple reports.' });
    if (!GENDERS.includes(d?.gender) || !PREFS.includes(d?.pref)) return done({ error: 'Please select your gender and match preference.' });
    const u = { alias: alias(), gender: d.gender, pref: d.pref, dept: DEPTS.includes(d.dept) ? d.dept : '', ip, blocked: new Set() };
    users.set(s.id, u);
    done({ alias: u.alias }); stats();
  });
  on('find', (u, d) => {
    leave(s.id); u.spot = null;
    u.waiting = { vibe: clean(d?.vibe, 12), topics: (Array.isArray(d?.topics) ? d.topics : []).slice(0, 12) };
    const match = [...users].filter(([o, p]) => o !== s.id && p.waiting && !p.partner && compatible(u, p)
      && (u.waiting.vibe === 'Anyone' || p.waiting.vibe === 'Anyone' || u.waiting.vibe === p.waiting.vibe))
      .map(([o, p]) => [o, p.waiting.topics.filter(t => u.waiting.topics.includes(t)).length])
      .sort((a, b) => b[1] - a[1])[0];
    if (match) pair(s.id, match[0]);
    stats();
  });
  on('end', () => { leave(s.id); stats(); });
  on('report', u => {
    const p = users.get(u.partner);
    if (!p) return;
    const id = u.partner;
    u.blocked.add(p.ip);
    reports.set(p.ip, (reports.get(p.ip) || new Set()).add(ip));
    leave(s.id);
    if (reports.get(p.ip).size >= 5) { banned.add(p.ip); io.sockets.sockets.get(id)?.disconnect(); }
    stats();
  });
  on('typing', u => u.partner && send(u.partner, 'typing'));
  on('enter', (u, spot) => {
    leave(s.id);
    u.spot = SPOTS.includes(spot) ? spot : null;
    if (u.spot) {
      history = history.filter(p => Date.now() - p.at < 6 * 3600e3);
      s.emit('history', history.filter(p => p.spot === u.spot));
    }
    stats();
  });
  on('msg', (u, d) => {
    const text = clean(d?.text, 500);
    if (!text || Date.now() - last < 700) return;
    if (RUDE.test(text) || LINK.test(text)) return s.emit('notice', 'Message not sent: rude words, numbers and links are not allowed.');
    last = Date.now();
    if (d.room === 'chat' && u.partner) {
      send(u.partner, 'msg', { text, name: u.alias });
      s.emit('msg', { text, mine: true });
    } else if (d.room === 'cafe' && u.spot) {
      const post = { spot: u.spot, text, name: u.alias, at: Date.now() };
      history = [...history, post].slice(-300);
      for (const [id, o] of users) if (o.spot === u.spot && !o.blocked.has(ip)) send(id, 'msg', { ...post, mine: id === s.id });
    }
  });
  s.on('disconnect', () => { leave(s.id); users.delete(s.id); stats(); });
});
http.listen(process.env.PORT || 3000, () => console.log('DIU Adda running on port ' + (process.env.PORT || 3000)));
