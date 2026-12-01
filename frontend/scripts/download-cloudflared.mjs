import { writeFileSync, existsSync, readFileSync, mkdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
const response = await fetch('https://api.github.com/repos/cloudflare/cloudflared/releases/latest', {
  headers: { 'User-Agent': 'QuanTriKPI-deployment' }, signal: AbortSignal.timeout(30000),
});
if (!response.ok) throw new Error(`GitHub release: ${response.status}`);
const release = await response.json();
const asset = release.assets.find(a => a.name === 'cloudflared-windows-amd64.exe');
if (!asset?.digest?.startsWith('sha256:')) throw new Error('Missing official SHA256 digest');
console.log(JSON.stringify({ version: release.tag_name, bytes: asset.size, digest: asset.digest }));
if (existsSync('.data/cloudflared-verified.exe')) {
  const existing = readFileSync('.data/cloudflared-verified.exe');
  if (`sha256:${createHash('sha256').update(existing).digest('hex')}` === asset.digest) {
    console.log('Existing binary matches official SHA256.');
    process.exit(0);
  }
  throw new Error('Existing binary differs; preserve it and inspect before replacing.');
}
const count = 32;
const chunkSize = Math.ceil(asset.size / count);
const cacheDir = `.data/cloudflared-download-${release.tag_name}`;
mkdirSync(cacheDir, { recursive: true });
const chunks = new Array(count);
let nextIndex = 0;
async function downloadChunk(index) {
  const start = index * chunkSize;
  const end = Math.min(asset.size - 1, start + chunkSize - 1);
  const chunkPath = `${cacheDir}/${index}.part`;
  if (existsSync(chunkPath) && statSync(chunkPath).size === end - start + 1) return readFileSync(chunkPath);
  const res = await fetch(asset.browser_download_url, {
    headers: { Range: `bytes=${start}-${end}` }, signal: AbortSignal.timeout(900000),
  });
  if (res.status !== 206 || !res.headers.get('content-range')?.startsWith(`bytes ${start}-${end}/`)) {
    throw new Error(`Invalid range response ${index}: ${res.status}`);
  }
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length !== end - start + 1) throw new Error('Incomplete download');
  writeFileSync(chunkPath, data);
  console.log(`Downloaded chunk ${index + 1}/${count}`);
  return data;
}
await Promise.all(Array.from({ length: 6 }, async () => {
  while (nextIndex < count) {
    const index = nextIndex++;
    for (let attempt = 1; ; attempt++) {
      try { chunks[index] = await downloadChunk(index); break; }
      catch (error) {
        if (attempt >= 5) throw error;
        console.log(`Retry chunk ${index + 1}, attempt ${attempt + 1}`);
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
    }
  }
}));
const binary = Buffer.concat(chunks);
const digest = `sha256:${createHash('sha256').update(binary).digest('hex')}`;
if (digest !== asset.digest) throw new Error('SHA256 mismatch');
writeFileSync('.data/cloudflared-verified.exe', binary, { flag: 'wx' });
console.log('Official SHA256 verified; saved .data/cloudflared-verified.exe');
