// The app must never write to the controller or use the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const files = ['index.html', 'style.css', ...fs.readdirSync(new URL('js/', root)).map(f => 'js/' + f)].map(f => [f, fs.readFileSync(new URL(f, root), 'utf8')]);

test('no writes to the controller', () => { for (const [f, s] of files) assert.doesNotMatch(s, /sendReport|sendFeatureReport|receiveFeatureReport/, f); });
test('no network calls', () => {
  for (const [f, s] of files) assert.doesNotMatch(s.replace("xmlns='http://www.w3.org/2000/svg'", ''), /fetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|https?:\/\//, f);
  assert.match(files[0][1], /connect-src 'none'/);
});
