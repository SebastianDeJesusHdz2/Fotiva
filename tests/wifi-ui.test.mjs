import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const [testIp, port = '39231'] = process.argv.slice(2);
if (!testIp) throw new Error('Proporciona la IPv4 privada de esta computadora de pruebas.');
const image = await fs.readFile('.build/test-card/DCIM/100MSDCF/DSC00001.JPG');
const server = createServer((request, response) => {
  if (request.socket.remoteAddress !== testIp) {
    response.writeHead(403).end();
    return;
  }
  if (request.method === 'POST' && request.url === '/upnp/control/ContentDirectory') {
    request.resume();
    const item = `&lt;DIDL-Lite&gt;&lt;item&gt;&lt;dc:title&gt;DSC00001.JPG&lt;/dc:title&gt;&lt;res size="${image.length}" protocolInfo="http-get:*:image/jpeg:DLNA.ORG_PN=JPEG_LRG" resolution="640x426"&gt;http://${testIp}:64321/jpeg&lt;/res&gt;&lt;/item&gt;&lt;/DIDL-Lite&gt;`;
    response.end(`<Envelope><Body><BrowseResponse><Result>${item}</Result><NumberReturned>1</NumberReturned><TotalMatches>1</TotalMatches></BrowseResponse></Body></Envelope>`);
    return;
  }
  if (request.url === '/jpeg') {
    response.writeHead(200, { 'Content-Length': image.length, 'Content-Type': 'image/jpeg' });
    response.end(image);
    return;
  }
  response.writeHead(404).end();
});
await new Promise((resolve) => server.listen(64321, testIp, resolve));

const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
const page = pages.find((item) => item.url.endsWith('/index.html'));
const chrome = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  chrome.addEventListener('open', resolve, { once: true });
  chrome.addEventListener('error', reject, { once: true });
});
let id = 0;

function call(expression) {
  const next = ++id;
  return new Promise((resolve, reject) => {
    const receive = (event) => {
      const result = JSON.parse(event.data);
      if (result.id !== next) return;
      chrome.removeEventListener('message', receive);
      const details = result.result?.exceptionDetails;
      if (details || result.error) reject(new Error(details?.exception?.description || result.error?.message));
      else resolve(result.result.result.value);
    };
    chrome.addEventListener('message', receive);
    chrome.send(JSON.stringify({ id: next, method: 'Runtime.evaluate',
      params: { expression, returnByValue: true, awaitPromise: true } }));
  });
}

async function waitFor(expression) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await call(expression)) return;
    await delay(75);
  }
  throw new Error('No se actualizó la interfaz: ' + await call('document.getElementById("status").textContent'));
}

try {
  await call(`document.getElementById("address").value = ${JSON.stringify(testIp)}; document.getElementById("connect").click()`);
  await waitFor('!!document.querySelector("#source-grid input:not(:disabled)")');
  await waitFor('!!document.querySelector("#source-grid img")');
  await call('document.querySelector("#source-grid input").click(); document.getElementById("import-start").click()');
  await waitFor('document.getElementById("status").textContent.includes("1 nuevos")');
  assert.equal(await call('window.studio.library().then((items) => items.length)'), 1);
  await call('document.querySelector("#source-grid input").click(); document.getElementById("import-start").click()');
  await waitFor('document.getElementById("status").textContent.includes("1 duplicados")');
  assert.equal(await call('window.studio.library().then((items) => items.length)'), 1);
  await call('document.querySelector("#source-grid .photo-preview").click()');
  await waitFor('!!document.querySelector("#viewer img")');
  await call('document.getElementById("viewer").close()');
  console.log('Flujo completo por HTTP local: conexión, miniatura, selección, importación, duplicado y vista grande.');
} finally {
  chrome.close();
  await new Promise((resolve) => server.close(resolve));
}
