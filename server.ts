import { createServer, type IncomingMessage } from 'node:http';
import { randomInt, randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { SignJWT, jwtVerify } from 'jose';
import { Pool } from 'pg';
import { Server } from 'socket.io';

const { initial, play } = require('./public/rules.js');
const derive = promisify(scrypt);
const secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters');
const key = new TextEncoder().encode(secret);
const pool = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL }) : null;
if (!pool && process.env.NODE_ENV === 'production') throw new Error('DATABASE_URL is required');

type Player = {
  id: string; name: string; email: string; salt: string; password: string; joined: string;
  wins: number; losses: number; draws: number; friends: string[]; requests: string[];
};
type Match = {
  code: string; players: string[]; board: number[]; turn: number; forced: number | null;
  winner: number | null; quiet: number; captured: number[]; positions: Record<string, number>;
  updated: number; version: number; clocks?: number[]; clockStart?: number; drawBy?: string;
};
type State = {
  players: Record<string, Player>; games: Record<string, Match>;
  sessions: Record<string, { id: string; expires: number }>;
};
let memory: State = { players: {}, games: {}, sessions: {} };
let pending: Promise<unknown> = Promise.resolve();
async function transaction<T>(change: (state: State) => Promise<T> | T): Promise<T> {
  if (!pool) {
    const result = pending.then(async () => {
      const draft = structuredClone(memory);
      const value = await change(draft);
      memory = draft;
      return value;
    });
    pending = result.catch(() => {});
    return result;
  }
  const connection = await pool.connect();
  try {
    await connection.query('BEGIN');
    const { rows } = await connection.query('SELECT data FROM shashki_state WHERE id=1 FOR UPDATE');
    const state: State = rows[0].data;
    const value = await change(state);
    await connection.query('UPDATE shashki_state SET data=$1 WHERE id=1', [JSON.stringify(state)]);
    await connection.query('COMMIT');
    return value;
  } catch (error) {
    await connection.query('ROLLBACK');
    throw error;
  } finally {
    connection.release();
  }
}

class RequestError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
const fail = (message: string, status?: number): never => { throw new RequestError(message, status); };
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
async function identity(token: unknown) {
  if (typeof token !== 'string') return null;
  try {
    return (await jwtVerify(token, key, { issuer: 'shashki-kg', algorithms: ['HS256'] })).payload.sub ?? null;
  } catch { return null; }
}
async function issue(state: State, player: Player) {
  const now = Date.now();
  for (const [hash, session] of Object.entries(state.sessions)) {
    if (session.expires <= now) delete state.sessions[hash];
  }
  const refresh = randomBytes(32).toString('base64url');
  state.sessions[digest(refresh)] = { id: player.id, expires: now + 30 * 86400000 };
  const token = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' })
    .setIssuer('shashki-kg').setSubject(player.id).setIssuedAt().setExpirationTime('15m').sign(key);
  return { token, refresh, user: profile(state, player) };
}
function profile(state: State, p: Player) {
  const list = (ids: string[]) => ids.map(id => ({ id, name: state.players[id]?.name })).filter(x => x.name);
  return { id: p.id, name: p.name, joined: p.joined, wins: p.wins, losses: p.losses,
    draws: p.draws, played: p.wins + p.losses + p.draws, friends: list(p.friends), requests: list(p.requests),
    activeCode: Object.values(state.games).find(g => g.winner === null && g.players.includes(p.id))?.code };
}
function visible(state: State, match: Match) {
  const { positions, ...game } = match;
  return { ...game, serverNow: Date.now(), names: match.players.map(id => state.players[id].name) };
}
function finish(state: State, game: Match) {
  game.players.forEach((id, index) => {
    const player = state.players[id];
    if (game.winner === 0) player.draws++;
    else if (game.winner === (index === 0 ? 1 : -1)) player.wins++;
    else player.losses++;
  });
}
const limits = new Map<string, { count: number; until: number }>();
setInterval(() => {
  for (const [ip, limit] of limits) if (limit.until <= Date.now()) limits.delete(ip);
}, 60000).unref();
function limit(request: IncomingMessage, route: string) {
  const forwarded = process.env.TRUST_PROXY === '1' ? request.headers['x-forwarded-for'] : undefined;
  const ip = (typeof forwarded === 'string' ? forwarded.split(',').at(-1)?.trim() : null) || request.socket.remoteAddress;
  const account = ['register', 'login', 'refresh'].includes(route);
  const address = ip + (account ? ':auth' : ':game');
  let entry = limits.get(address);
  if (!entry || entry.until <= Date.now()) limits.set(address, entry = { count: 0, until: Date.now() + 60000 });
  if (++entry.count > (account ? 20 : 240)) fail('Өтө көп сурам. Бир аз күтө туруңуз.', 429);
}
async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 8192) return fail('Сурам өтө чоң', 413);
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  return fail('Маалымат жараксыз');
}
function field(b: Record<string, unknown>, name: string) {
  return typeof b[name] === 'string' ? b[name] as string : '';
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  const send = (status: number, data: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  };
  try {
    if (req.method === 'OPTIONS') return send(200, {});
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/health') {
      if (pool) await pool.query('SELECT 1');
      return send(200, { ok: true });
    }
    if (!url.pathname.startsWith('/api/')) {
      const assets: Record<string, string> = { '/': 'index.html', '/rules.js': 'rules.js', '/bot.js': 'bot.js' };
      const file = Object.hasOwn(assets, url.pathname) ? assets[url.pathname] : undefined;
      if (!file || req.method !== 'GET') return send(404, {});
      const content = await readFile('./public/' + file);
      res.writeHead(200, { 'Content-Type': file.endsWith('.js') ? 'application/javascript' : 'text/html; charset=utf-8' });
      return res.end(content);
    }
    const action = url.pathname.slice(5);
    const read = action === 'me' || action === 'state';
    if (req.method !== (read ? 'GET' : 'POST')) return send(405, {});
    limit(req, action);
    const b = read ? {} : await body(req);
    const authorization = req.headers.authorization?.replace(/^Bearer /, '');
    const id = await identity(authorization);
    let changed: Match | undefined;
    const response = await transaction(async state => {
      if (action === 'register' || action === 'login') {
        const email = field(b, 'email').trim().toLowerCase();
        const password = field(b, 'password');
        if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8 || password.length > 128) {
          return fail('Электрондук почтаны жана 8–128 белгиден турган сырсөздү жазыңыз');
        }
        const existing = Object.values(state.players).find(p => p.email === email);
        if (action === 'login') {
          const hash = await derive(password, existing?.salt ?? 'unused-login-salt', 64) as Buffer;
          if (!existing || !timingSafeEqual(hash, Buffer.from(existing.password, 'hex'))) return fail('Почта же сырсөз туура эмес', 401);
          return issue(state, existing);
        }
        const name = field(b, 'name').trim();
        if (name.length < 3 || name.length > 30) return fail('Ат 3–30 белгиден турсун');
        if (existing || Object.values(state.players).some(p => p.name.toLowerCase() === name.toLowerCase())) return fail('Почта же ат колдонулууда', 409);
        let playerId: string;
        do { playerId = String(randomInt(100000000, 1000000000)); } while (state.players[playerId]);
        const salt = randomBytes(16).toString('hex');
        const hash = await derive(password, salt, 64) as Buffer;
        const p: Player = { id: playerId, email, name, salt, password: hash.toString('hex'), joined: new Date().toISOString(),
          wins: 0, losses: 0, draws: 0, friends: [], requests: [] };
        state.players[playerId] = p;
        return issue(state, p);
      }
      if (action === 'refresh' || action === 'logout') {
        const hash = digest(field(b, 'refresh'));
        const session = state.sessions[hash];
        delete state.sessions[hash];
        if (action === 'logout') return {};
        if (!session || session.expires <= Date.now() || !state.players[session.id]) return fail('Кайра кириңиз', 401);
        return issue(state, state.players[session.id]);
      }
      const p = id && state.players[id];
      if (!p) return fail('Кайра кириңиз', 401);
      if (action === 'me') return profile(state, p);
      if (action === 'friend' || action === 'friend-response') {
        const otherId = field(b, 'id');
        const other = /^\d{9}$/.test(otherId) ? state.players[otherId] : undefined;
        if (!other || other.id === p.id) return fail('Оюнчу табылган жок', 404);
        if (action === 'friend') {
          if (!other.requests.includes(p.id) && !other.friends.includes(p.id)) other.requests.push(p.id);
        } else {
          if (!p.requests.includes(other.id)) return fail('Өтүнүч табылган жок', 404);
          p.requests = p.requests.filter(request => request !== other.id);
          if (b.accept === true && !p.friends.includes(other.id)) {
            p.friends.push(other.id);
            other.friends.push(p.id);
            other.requests = other.requests.filter(request => request !== p.id);
          }
        }
        return profile(state, p);
      }
      const active = Object.values(state.games).find(g => g.winner === null && g.players.includes(p.id));
      if (action === 'create') {
        if (active) return visible(state, active);
        let code: string;
        do { code = String(randomInt(100000, 1000000)); } while (state.games[code]);
        const minutes = b.minutes ?? 0;
        if (typeof minutes !== 'number' || ![0,1,3,5,10,15,30].includes(minutes)) return fail('Убакыт режими жараксыз');
        const board = initial();
        const match: Match = { code, players: [p.id], board, turn: 1, forced: null, winner: null, quiet: 0,
          captured: [], positions: { [board.join(',') + ':1']: 1 }, updated: Date.now(), version: 0, clocks: minutes ? [minutes * 60000, minutes * 60000] : undefined };
        state.games[code] = match;
        return visible(state, match);
      }
      const code = read ? url.searchParams.get('code') : b.code;
      if (typeof code !== 'string' || !/^\d{6}$/.test(code) || !state.games[code]) return fail('Оюн табылган жок', 404);
      const game = state.games[code];
      if (action === 'join' && !game.players.includes(p.id)) {
        if (active) return fail('Адегенде активдүү оюнуңузду бүтүрүңүз', 409);
        if (game.players.length !== 1 || game.winner !== null) return fail('Бөлмө жабык', 409);
        game.players.push(p.id);
        if (game.clocks) game.clockStart = Date.now();
        game.version++;
        changed = game;
      }
      if (!game.players.includes(p.id)) return fail('Бул оюнга кошулуңуз', 403);
      const now = Date.now();
      const clockIndex = game.turn === 1 ? 0 : 1;
      const elapsed = game.clockStart === undefined ? 0 : now - game.clockStart;
      if (game.winner === null && game.clocks && game.clockStart !== undefined && game.clocks[clockIndex] <= elapsed) {
        game.clocks[clockIndex] = 0;
        game.clockStart = undefined;
        game.winner = -game.turn;
        game.version++;
        game.updated = now;
        finish(state, game);
        changed = game;
        return visible(state, game);
      }
      if (action === 'draw') {
        if (game.winner !== null || game.players.length !== 2) return fail('Оюн активдүү эмес', 409);
        if (game.drawBy && game.drawBy !== p.id) {
          game.winner = 0;
          if (game.clocks) game.clocks[clockIndex] -= elapsed;
          game.clockStart = undefined;
          finish(state, game);
        } else game.drawBy = p.id;
        game.version++;
        changed = game;
      }
      if (action === 'move' || action === 'resign') {
        if (game.winner !== null || (action === 'move' && game.players.length !== 2)) return fail('Оюн активдүү эмес', 409);
        const side = game.players[0] === p.id ? 1 : -1;
        if (action === 'resign') game.winner = game.players.length === 1 ? 0 : -side;
        else {
          if (b.version !== game.version || game.turn !== side) return fail('Оюндун абалы өзгөрдү', 409);
          const next = play(game, b.from, b.to);
          if (!next) return fail('Мындай жүрүш болбойт');
          Object.assign(game, next);
        }
        if (game.clocks && game.clockStart !== undefined) {
          game.clocks[clockIndex] -= elapsed;
          game.clockStart = game.winner === null ? now : undefined;
        }
        delete game.drawBy;
        game.updated = now;
        game.version++;
        if (game.winner !== null && game.players.length === 2) finish(state, game);
        changed = game;
      }
      if (!['join', 'state', 'move', 'resign', 'draw'].includes(action)) return fail('Сурам табылган жок', 404);
      return visible(state, game);
    });
    if (changed) for (const player of changed.players) io.to(player).emit('game-changed', changed.code);
    return send(200, response);
  } catch (error) {
    if (error instanceof RequestError) return send(error.status, { error: error.message });
    console.error(error);
    if (!res.headersSent) send(503, { error: 'Сервер убактылуу жеткиликсиз' });
  }
});
const io = new Server(server, { cors: { origin: '*' } });
io.use(async (socket, next) => {
  const id = await identity(socket.handshake.auth.token);
  if (!id) return next(new Error('Unauthorized'));
  socket.data.id = id;
  next();
});
io.on('connection', socket => {
  void socket.join(socket.data.id);
  const expiry = setTimeout(() => socket.disconnect(true), 15 * 60000);
  socket.on('disconnect', () => clearTimeout(expiry));
});
async function start() {
  if (pool) {
    await pool.query('CREATE TABLE IF NOT EXISTS shashki_state (id integer PRIMARY KEY CHECK (id=1), data jsonb NOT NULL)');
    await pool.query('INSERT INTO shashki_state VALUES (1,$1) ON CONFLICT DO NOTHING', [JSON.stringify(memory)]);
  }
  server.listen(Number(process.env.PORT || 3000), '0.0.0.0');
}
void start().catch(error => { console.error(error); process.exit(1); });
