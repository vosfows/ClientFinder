import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateBrandIco, generateBrandPng } from '../src/utils/ico-generator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

const assetsDir = path.join(root, 'assets');
const publicDir = path.join(root, 'public');
fs.mkdirSync(assetsDir, { recursive: true });
fs.mkdirSync(publicDir, { recursive: true });

const icoBuf = generateBrandIco([32, 64, 256]);
fs.writeFileSync(path.join(assetsDir, 'ph-client-finder.ico'), icoBuf);
fs.writeFileSync(path.join(assetsDir, 'ph-client-finder-radar.ico'), icoBuf);
fs.writeFileSync(path.join(publicDir, 'icon-192.png'), generateBrandPng(192));
console.log('Generated assets/ph-client-finder.ico, assets/ph-client-finder-radar.ico, and public/icon-192.png');
