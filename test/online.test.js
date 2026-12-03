const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const { once } = require('node:events');
const { io } = require('socket.io-client');

test('accounts, room code, Socket.IO update, server rules, resume, stats and refresh', async t => {
  const temporary = createServer();
  temporary.listen(0, '127.0.0.1');
  await once(temporary, 'listening');
  const { port } = temporary.address();
  await new Promise(resolve => temporary.close(resolve));
  const base = 'http://127.0.0.1:' + port;
  const processUnderTest = spawn(process.execPath, ['--import','tsx','server.ts'], {
    env: { ...process.env, PORT: String(port), NODE_ENV: 'test', JWT_SECRET: 'integration-test-only-not-a-production-secret' },
    stdio: 'inherit'
  });
  t.after(() => processUnderTest.kill());
  for (let attempt = 0; ; attempt++) {
    try {
      const health = await fetch(base + '/health');
      if (health.ok) break;
    } catch {}
    if (attempt === 100) throw Error('Server failed to start');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const call = async (route, data, token, expected = 200) => {
    const r = await fetch(base + '/api/' + route, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: token ? 'Bearer ' + token : '' },
      body: data === undefined ? undefined : JSON.stringify(data)
    });
    const result = await r.json();
    assert.equal(r.status, expected, route + ' ' + JSON.stringify(result));
    return result;
  };
  const password = 'long-test-password';
  const white = await call('register', { email: 'white@example.test', password, name: 'White' });
  const black = await call('register', { email: 'black@example.test', password, name: 'Black' });
  assert.match(white.user.id, /^\d{9}$/);
  assert.notEqual(white.user.id, black.user.id);
  const login = await call('login', { email: 'white@example.test', password });
  assert.equal(login.user.id, white.user.id);
  await call('friend', { id: black.user.id }, white.token);
  assert.deepEqual((await call('me', undefined, black.token)).requests, [{ id: white.user.id, name: 'White' }]);
  await call('friend-response', { id: white.user.id, accept: true }, black.token);
  assert.equal((await call('me', undefined, white.token)).friends[0].id, black.user.id);
  const game = await call('create', {}, white.token);
  assert.match(game.code, /^\d{6}$/);
  await call('state?code=' + game.code, undefined, black.token, 403);
  const socket = io(base, { auth: { token: white.token }, transports: ['websocket'] });
  t.after(() => socket.disconnect());
  await once(socket, 'connect', { signal: AbortSignal.timeout(3000) });
  const event = new Promise(resolve => socket.once('game-changed', resolve));
  const joined = await call('join', { code: game.code }, black.token);
  assert.deepEqual(await Promise.race([event, new Promise(resolve => setTimeout(resolve, 500))]), game.code);
  const move = { code: game.code, from: 40, to: 33, version: joined.version };
  await call('move', move, black.token, 409);
  await call('move', { ...move, to: 0 }, white.token, 400);
  const played = await call('move', move, white.token);
  assert.equal(played.board[33], 1);
  assert.equal(played.turn, -1);
  assert.equal((await call('me', undefined, black.token)).activeCode, game.code);
  await call('move', move, white.token, 409);
  await call('resign', { code: game.code }, black.token);
  await call('resign', { code: game.code }, black.token, 409);
  assert.equal((await call('me', undefined, white.token)).wins, 1);
  assert.equal((await call('me', undefined, black.token)).losses, 1);
  const newSession = await call('refresh', { refresh: white.refresh });
  assert.notEqual(newSession.refresh, white.refresh);
  await call('refresh', { refresh: white.refresh }, undefined, 401);
});
