import { strict as assert } from 'node:assert';
import fs from 'node:fs/promises';

const target = Number(process.argv[2] || 39229);
const pages = await (await fetch('http://127.0.0.1:' + target + '/json/list')).json();
const page = pages.find((item) => item.url.endsWith('/index.html'));
assert.ok(page, 'La aplicación se abrió con su interfaz.');
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});
let nonce = 0;
const pending = new Map();
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (!message.id) return;
  const request = pending.get(message.id);
  pending.delete(message.id);
  if (message.error) request.reject(new Error(message.error.message));
  else request.resolve(message.result);
});

function send(method, params = {}) {
  const id = ++nonce;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function query(expression) {
  const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
  return response.result.value;
}

try {
  assert.equal(await query('document.querySelector("h1").textContent'), 'Importar fotos y vídeos');
  assert.equal(await query('Array.from(document.querySelectorAll("h1, h2, .camera, nav")).some((element) => element.textContent.includes("Fotiva"))'), false);
  assert.ok(await query('window.studio.initial().then((x) => typeof x.destination === "string")'));
  assert.equal(await query('document.querySelector("[data-tab=recetas]")'), null);
  assert.match(await query('document.querySelector("#source option[value=usb]").textContent'), /RAW/);
  const image = await send('Page.captureScreenshot', { format: 'png' });
  await fs.writeFile('.build/ui-' + target + '.png', Buffer.from(image.data, 'base64'));
  await query('document.querySelector("[data-tab=biblioteca]").click()');
  assert.equal(await query('document.title'), 'Biblioteca');
  assert.equal(await query('window.studio.library().then((items) => items.length)'), 0);
  await query('document.querySelector("[data-tab=importar]").click()');
  console.log('Interfaz, fuente RAW por USB, navegación y biblioteca comprobadas.');
} finally {
  socket.close();
}
