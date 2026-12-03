const fs = require('node:fs');
const root = 'android/app/build/generated/webAssets';
const publicOrigin = 'android/server-origin.txt';
const supplied = process.env.SHASHKI_API_URL ||
  (fs.existsSync(publicOrigin) ? fs.readFileSync(publicOrigin, 'utf8').trim() : '');
const api = supplied ? new URL(supplied) : null;
if (api && (api.protocol !== 'https:' || api.username || api.password || api.pathname !== '/' || api.search || api.hash)) {
  throw new Error('SHASHKI_API_URL must be an HTTPS origin');
}
fs.mkdirSync(root + '/socket.io', { recursive: true });
for (const file of ['rules.js', 'bot.js']) fs.copyFileSync('public/' + file, root + '/' + file);
fs.writeFileSync(root + '/index.html', fs.readFileSync('public/index.html', 'utf8')
  .replace('__SHASHKI_API_URL__', api?.origin || ''));
fs.copyFileSync('node_modules/socket.io-client/dist/socket.io.min.js', root + '/socket.io/socket.io.js');
