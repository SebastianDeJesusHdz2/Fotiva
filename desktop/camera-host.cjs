const { execFile } = require('node:child_process');
const { isIPv4 } = require('node:net');
const { networkInterfaces } = require('node:os');
const { promisify } = require('node:util');
const { cameraUrl, recipeLabList, sonyList } = require('./sources.cjs');

const run = promisify(execFile);
const knownAddresses = ['192.168.122.1', '10.0.0.1'];

async function command(program, args, signal) {
  try {
    const result = await run(program, args, { signal, timeout: 3000, windowsHide: true });
    return result.stdout;
  } catch (error) {
    if (signal?.aborted) throw error;
    return '';
  }
}

async function linuxCandidates(signal) {
  const list = await command('nmcli', ['-t', '-f', 'DEVICE,TYPE,STATE,CONNECTION', 'device', 'status'], signal);
  const devices = list.split(/\r?\n/).flatMap((line) => {
    const match = /^([^:]+):wifi:connected:DIRECT-/i.exec(line);
    return match ? [match[1]] : [];
  });
  const settings = await Promise.all(devices.map((device) => {
    return command('nmcli', ['-g', 'IP4.GATEWAY,DHCP4.OPTION', 'device', 'show', device], signal);
  }));
  return settings.flatMap((output) => {
    const nextHop = output.split(/\r?\n/)[0]?.trim();
    const addresses = Array.from(output.matchAll(/\b(?:routers|dhcp_server_identifier)\s*=\s*((?:\d{1,3}\.){3}\d{1,3})/g),
      ([, ip]) => ip);
    return [nextHop, ...addresses].filter(isIPv4);
  });
}

async function windowsCandidates(signal) {
  const script = [
    '$profiles = Get-NetConnectionProfile | Where-Object { $_.Name -like "DIRECT-*" }',
    'foreach ($profile in $profiles) {',
    '  $index = $profile.InterfaceIndex',
    '  (Get-NetIPConfiguration -InterfaceIndex $index).IPv4DefaultGateway.NextHop',
    '  (Get-CimInstance Win32_NetworkAdapterConfiguration -Filter "InterfaceIndex=$index").DHCPServer',
    '}'
  ].join('\n');
  const output = await command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], signal);
  return output.split(/\r?\n/).map((line) => line.trim()).filter(isIPv4);
}

function ipv4Number(ip) {
  return ip.split('.').reduce((value, octet) => (value << 8) | Number(octet), 0);
}

function isOnLink(address, interfaces) {
  const target = ipv4Number(address);
  const local = Object.values(interfaces).flat().filter((info) => info.family === 'IPv4' && !info.internal && isIPv4(info.netmask));
  if (local.some((info) => info.address === address)) return false;
  return local.some((info) => {
    const mask = ipv4Number(info.netmask);
    return (ipv4Number(info.address) & mask) === (target & mask);
  });
}

async function automaticAddresses(signal, interfaces = networkInterfaces()) {
  let reported = [];
  if (process.platform === 'linux') reported = await linuxCandidates(signal);
  if (process.platform === 'win32') reported = await windowsCandidates(signal);
  const local = Object.values(interfaces).flat().map((info) => info.address);
  const neighbors = knownAddresses.filter((address) => isOnLink(address, interfaces));
  return [...new Set([...reported, ...neighbors])].filter((address) => {
    if (local.includes(address)) return false;
    try {
      cameraUrl(address, 64321);
      return true;
    } catch {
      return false;
    }
  });
}

async function connectCamera(kind, address, signal) {
  if (kind === 'dlna') {
    const endpoint = new URL(address);
    if (endpoint.protocol !== 'http:' || endpoint.username || endpoint.password) throw new Error('Usa una URL HTTP de la cámara local.');
    cameraUrl(endpoint.hostname, Number(endpoint.port) || 80);
    return sonyList(endpoint, signal, true);
  }
  const sony = kind === 'sony';
  const getCatalog = sony ? sonyList : recipeLabList;
  const port = sony ? 64321 : 8080;
  const explicit = String(address || '').trim();
  const addresses = explicit ? [explicit] : await automaticAddresses(signal);
  if (!addresses.length) {
    throw new Error('No detecté la red directa de la cámara. Conecta la computadora a su red DIRECT o escribe su IPv4 local.');
  }
  async function tryAddress(candidate, probeSignal) {
    const base = cameraUrl(candidate, port);
    let catalog;
    try { catalog = await getCatalog(base, probeSignal); }
    catch (error) {
      if (!['ECONNRESET','ETIMEDOUT','ECONNREFUSED'].includes(error.code)) throw error;
      await require('node:timers/promises').setTimeout(800, null, { signal: probeSignal });
      catalog = await getCatalog(base, probeSignal);
    }
    return { ...catalog, address: candidate };
  }
  if (addresses.length === 1) return tryAddress(addresses[0], signal);
  const controller = new AbortController();
  const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  try {
    return await Promise.any(addresses.map((candidate) => tryAddress(candidate, combined)));
  } catch (error) {
    signal?.throwIfAborted();
    throw error.errors?.find((cause) => cause.status) || error.errors?.[0] || error;
  } finally {
    controller.abort();
  }
}

module.exports = { automaticAddresses, connectCamera, isOnLink };
