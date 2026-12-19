// Dawn Courier — rings over Larkspur Vale
//
// Play it locally:   node serve.ts        (then open the address it prints)
// Build the dossier: MAKEFUN_OUTPUT_DIR=out node main.ts
//
// The build copies game/ (and screenshots/, when present) into the output
// directory and writes dossier.json there for submission.

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const ENTRY_NAME = 'Dawn Courier — rings over Larkspur Vale';

const CAPS: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

const repoDir = dirname(fileURLToPath(import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR
  ? resolve(process.env.MAKEFUN_OUTPUT_DIR)
  : '/output';

mkdirSync(outputDir, { recursive: true });

cpSync(join(repoDir, 'game'), join(outputDir, 'game'), { recursive: true });

const screenshotsDir = join(repoDir, 'screenshots');
if (existsSync(screenshotsDir)) {
  cpSync(screenshotsDir, join(outputDir, 'screenshots'), { recursive: true });
}

try {
  const dossier = buildDossier(repoDir, CAPS);
  const dossierPath = join(outputDir, 'dossier.json');
  writeFileSync(dossierPath, dossier);
  console.log(`${ENTRY_NAME}: dossier.json written to ${dossierPath}`);
} catch (error) {
  if (error instanceof DossierError) {
    console.error(
      `Refusing to build the dossier for ${ENTRY_NAME}: ${error.message}\n` +
        'Check the screenshot count and size (at most 4 screenshots, each at most 262144 bytes) ' +
        'and the game file caps (at most 993 files, 50331648 bytes total, paths at most 1000 bytes).',
    );
    process.exitCode = 1;
  } else {
    throw error;
  }
}
