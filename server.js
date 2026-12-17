const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http, { maxHttpBufferSize: 4096 });

const UNIS = ['Daffodil International University','University of Dhaka','BUET','North South University','BRAC University','Jahangirnagar University','Rajshahi University','Chittagong University','SUST','Khulna University','AIUB','East West University','IUB','United International University','National University','Other'];
const users = new Map(); // socket.id -> profile

app.use(express.static('public'));
app.get('/unis', (req, res) => res.json(UNIS));

const room = u => 'uni:' + u.uni;
// visible to each other: same university, or both in "All universities"
const canSee = (a, b) => a.uni === b.uni || (a.global && b.global);
const clean = (v, n) => String(v || '').trim().slice(0, n);
const card = (id, u) => ({ id, name: u.name, dept: u.dept, uni: u.uni });

function pushOnline() {
  for (const [id, me] of users) {
    const list = [...users].filter(([o, u]) => o !== id && canSee(me, u) && !me.blocked.has(u.ip) && !u.blocked.has(me.ip)).map(([o, u]) => card(o, u));
    io.to(id).emit('online', list);
  }
}

const reports = new Map(); // ip -> Set of reporter ips
const banned = new Set();

io.on('connection', socket => {
  const ip = (socket.handshake.headers['x-forwarded-for'] || socket.handshake.address).split(',')[0].trim();
  let last = 0;

  socket.on('join', (d, done) => {
    if (typeof done !== 'function') return;
    if (banned.has(ip)) return done({ error: 'You cannot join because your connection has received multiple reports.' });
    const name = clean(d?.name, 20);
    if (!name || !UNIS.includes(d?.uni)) return done({ error: 'Please enter a nickname and select your university.' });
    const u = { name, dept: clean(d.dept, 20), uni: d.uni, global: false, ip, blocked: new Set() };
    users.set(socket.id, u);
    socket.join(room(u));
    done({ ok: true });
    pushOnline();
  });

  socket.on('scope', global => {
    const u = users.get(socket.id);
    if (!u) return;
    u.global = !!global;
    u.global ? socket.join('all') : socket.leave('all');
    pushOnline();
  });

  socket.on('msg', d => {
    const me = users.get(socket.id);
    const text = clean(d?.text, 500);
    if (!me || !text || Date.now() - last < 700) return;
    last = Date.now();
    const msg = { from: card(socket.id, me), text, to: d.to };
    if (d.to === 'campus' || (d.to === 'all' && me.global)) {
      const target = d.to === 'all' ? 'all' : room(me);
      for (const id of io.sockets.adapter.rooms.get(target) || []) {
        const u = users.get(id);
        if (u && !u.blocked.has(ip) && !me.blocked.has(u.ip)) io.to(id).emit('msg', msg);
      }
    } else {
      const u = users.get(d.to);
      if (!u || !canSee(me, u) || u.blocked.has(ip) || me.blocked.has(u.ip)) return;
      io.to(d.to).to(socket.id).emit('msg', msg);
    }
  });

  socket.on('report', id => {
    const me = users.get(socket.id), u = users.get(id);
    if (!me || !u) return;
    me.blocked.add(u.ip);
    const set = reports.get(u.ip) || new Set();
    reports.set(u.ip, set.add(ip));
    if (set.size >= 5) { banned.add(u.ip); io.sockets.sockets.get(id)?.disconnect(); }
    pushOnline();
  });

  socket.on('disconnect', () => { users.delete(socket.id); pushOnline(); });
});

http.listen(process.env.PORT || 3000, () => console.log('Campus Adda running'));
