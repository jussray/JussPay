import { copyFileSync, lstatSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
export const payoutAssets = ['payout-check-screen.data', 'payout-check.mjs'];

export function packagePayoutAssets(source, directory) {
  mkdirSync(directory,{recursive:true});
  if (!lstatSync(directory).isDirectory()) throw Error('invalid_asset_directory');
  for (const entry of readdirSync(directory,{withFileTypes:true})) {
    if (!entry.isFile() || !payoutAssets.includes(entry.name)) throw Error('unexpected_asset');
  }
  for (const file of payoutAssets) {
    if (!lstatSync(join(source,file)).isFile()) throw Error('invalid_source_asset');
    copyFileSync(join(source,file), join(directory,file));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  packagePayoutAssets(fileURLToPath(new URL('../site/public',import.meta.url)),
    fileURLToPath(new URL('../site/.payout-assets',import.meta.url)));
  console.log('Packaged only the two calculator assets.');
}
