const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const { localList } = require('./sources.cjs');

const run = promisify(execFile);
const filesystems = new Set(['exfat', 'vfat', 'fat', 'fat32', 'msdos']);

async function readAttribute(directory, name) {
  return fs.readFile(path.join(directory, name), 'utf8').then((value) => value.trim(), () => '');
}

async function isSonyDisk(basename) {
  let directory = await fs.realpath('/sys/class/block/' + basename + '/device').catch(() => null);
  while (directory && directory !== path.dirname(directory)) {
    const vendor = await readAttribute(directory, 'idVendor');
    if (vendor) {
      return vendor === '054c' && await readAttribute(directory,'idProduct') === '07c4';
    }
    directory = path.dirname(directory);
  }
  return false;
}

function mountPoint(volume) {
  return volume?.mountpoints?.find((point) => typeof point === 'string' && point.startsWith('/')) || '';
}

async function linuxFileSystem(volume, signal) {
  if (volume.fstype) return volume.fstype;
  try {
    const { stdout } = await run('udevadm', ['info', '--query=property', '--name', volume.path],
      { signal, timeout: 3000 });
    return /^ID_FS_TYPE=(\w+)$/m.exec(stdout)?.[1];
  } catch {
    signal?.throwIfAborted();
    return undefined;
  }
}

async function linuxVolumes(signal) {
  const { stdout } = await run('lsblk', ['--tree', '--json', '--paths', '--output', 'PATH,TYPE,FSTYPE,MOUNTPOINTS'],
    { signal, timeout: 5000 });
  const disks = JSON.parse(stdout).blockdevices;
  const available = await Promise.all(disks.map(async (disk) => {
    if (disk.type !== 'disk' || !await isSonyDisk(path.basename(disk.path))) return [];
    const volumes = await Promise.all([disk, ...(disk.children || [])].map(async (volume) => {
      const filesystem = await linuxFileSystem(volume, signal);
      return filesystems.has(filesystem) ? { device: volume.path, root: mountPoint(volume) } : null;
    }));
    return volumes.filter(Boolean);
  }));
  return available.flat();
}

async function windowsVolumes(signal) {
  const script = [
    '$disks = Get-CimInstance Win32_DiskDrive | Where-Object {',
    '  $_.PNPDeviceID -like "USBSTOR*" -and $_.Model -match "Sony.*(DSC|ILCE|Alpha)"',
    '}',
    'foreach ($disk in $disks) {',
    '  foreach ($partition in (Get-CimAssociatedInstance -InputObject $disk -ResultClassName Win32_DiskPartition)) {',
    '    (Get-CimAssociatedInstance -InputObject $partition -ResultClassName Win32_LogicalDisk).DeviceID',
    '  }',
    '}'
  ].join('\n');
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { signal, timeout: 9000, windowsHide: true });
  return stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^[A-Z]:$/i.test(line))
    .map((letter) => ({ root: letter + '\\' }));
}

async function cameraUSB(signal, ownedMounts) {
  const getVolumes = process.platform === 'linux' ? linuxVolumes : process.platform === 'win32' ? windowsVolumes : null;
  if (!getVolumes) throw new Error('Abre DCIM desde la opción Tarjeta o carpeta.');
  let volumes;
  try {
    volumes = await getVolumes(signal);
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error('No pude detectar la cámara por USB. Abre DCIM desde la opción Tarjeta o carpeta.');
  }

  for (const volume of volumes) {
    signal?.throwIfAborted();
    let { root } = volume;
    if (!root && process.platform === 'linux') {
      try {
        await run('udisksctl', ['mount', '--no-user-interaction', '--block-device', volume.device, '--options', 'ro'],
          { signal, timeout: 10000 });
        ownedMounts.add(volume.device);
        root = (await getVolumes(signal)).find((item) => item.device === volume.device)?.root;
      } catch {
        signal?.throwIfAborted();
        continue;
      }
    }
    if (!root) continue;
    const list = await scanCard(root, signal);
    if (list.entries.length) return { ...list, camera: 'Sony · USB' };
  }
  throw new Error('La tarjeta no está disponible. Enciende la Sony, revisa que tenga tarjeta y elige Almacenam. masivo en Conexión USB.');
}

async function scanCard(root, signal) {
  const entries = [];
  for (const folder of await fs.readdir(root, { withFileTypes: true })) {
    if (!folder.isDirectory() || !/^(DCIM|PRIVATE|AVCHD|MP_ROOT|VIDEO|MOVIE|M4ROOT|CLIPS001|CONTENTS)$/i.test(folder.name)) continue;
    const list = await localList(path.join(root, folder.name), signal);
    for (const entry of list.entries) entries.push({ ...entry, group: folder.name + '/' + entry.group });
  }
  return { entries, camera: 'USB · ' + path.basename(root), readOnlyRoot: await fs.realpath(root) };
}

async function unmountSony(device) {
  const volumes = await linuxVolumes().catch(() => []);
  if (!volumes.some((item) => item.device === device && item.root)) return;
  await run('udisksctl', ['unmount', '--no-user-interaction', '--block-device', device],
    { timeout: 7000 }).catch(() => {});
}

async function resolveMissing(location) {
  const absolute = path.resolve(location);
  try {
    return await fs.realpath(absolute);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const parent = path.dirname(absolute);
    if (parent === absolute) throw error;
    return path.join(await resolveMissing(parent), path.basename(absolute));
  }
}

async function assertOutsideCard(destination, root) {
  if (!root) return;
  const relative = path.relative(root, await resolveMissing(destination));
  if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))) {
    throw new Error('Elige una carpeta de destino fuera de la tarjeta de la cámara.');
  }
}

module.exports = { scanCard, assertOutsideCard, cameraUSB, unmountSony };
