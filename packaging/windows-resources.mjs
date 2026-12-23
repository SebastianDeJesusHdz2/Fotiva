import * as pe from 'pe-library';
import * as resedit from 'resedit';
import { readFile, writeFile } from 'node:fs/promises';

const [source, destination, iconPath] = process.argv.slice(2);
const exe = pe.NtExecutable.from(await readFile(source), { ignoreCert: true });
const resources = pe.NtExecutableResource.from(exe);
const icon = resedit.Data.IconFile.from(await readFile(iconPath));
const groups = resedit.Resource.IconGroupEntry.fromEntries(resources.entries);
for (const group of groups) {
  resedit.Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang,
    icon.icons.map((image) => image.data));
}
for (const version of resedit.Resource.VersionInfo.fromEntries(resources.entries)) {
  for (const lang of version.getAllLanguagesForStringValues()) {
    version.setFileVersion(1, 0, 0, 0, lang.lang);
    version.setProductVersion(1, 0, 0, 0, lang.lang);
    version.setStringValues(lang, { FileDescription: 'Fotiva', ProductName: 'Fotiva',
      InternalName: 'Fotiva', OriginalFilename: 'Fotiva.exe', CompanyName: '' });
  }
  version.outputToResourceEntries(resources.entries);
}
resources.outputResource(exe);
await writeFile(destination, Buffer.from(exe.generate()));
