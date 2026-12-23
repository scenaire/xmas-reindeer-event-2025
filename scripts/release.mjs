// One-command release script for the Xmas Reindeer StreamElements widget.
// Bumps ASSET_CDN_TAG (patch), updates fields.json label, rebuilds & syntax-checks widget.js,
// then commits, tags, and pushes to origin main. Pass --dry-run to preview safely.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const configPath = path.join(root, 'streamelements', 'src', 'config.js');
const fieldsPath = path.join(root, 'streamelements', 'fields.json');
const widgetPath = path.join(root, 'streamelements', 'widget.js');

const dryRun = process.argv.includes('--dry-run');

function run(cmd, args, opts = {}) {
  const isWinNpm = process.platform === 'win32' && cmd === 'npm';
  const res = spawnSync(isWinNpm ? 'npm.cmd' : cmd, args, {
    cwd: root,
    stdio: opts.capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
    shell: isWinNpm
  });
  if (res.error) throw res.error;
  if (res.status !== 0 && !opts.allowFail) {
    process.exit(res.status || 1);
  }
  return res;
}

// 1. Read and bump ASSET_CDN_TAG (vX.Y.Z -> vX.Y.(Z+1))
const configText = readFileSync(configPath, 'utf8');
const tagRe = /(const ASSET_CDN_TAG = ')(v(\d+)\.(\d+)\.(\d+))(';)/;
const match = tagRe.exec(configText);
if (!match) {
  console.error('Could not find ASSET_CDN_TAG (vX.Y.Z) in streamelements/src/config.js');
  process.exit(1);
}

const oldTag = match[2];
const newTag = `v${match[3]}.${match[4]}.${Number(match[5]) + 1}`;
const cdnUrl = `https://cdn.jsdelivr.net/gh/scenaire/xmas-reindeer-event-2025@${newTag}/streamelements/assets/`;

// Guard against duplicate git tags
const tagCheck = run('git', ['rev-parse', '-q', '--verify', `refs/tags/${newTag}`], { capture: true, allowFail: true });
if (tagCheck.status === 0) {
  console.error(`Git tag ${newTag} already exists. Aborting.`);
  process.exit(1);
}

const fieldsText = readFileSync(fieldsPath, 'utf8');
const fieldsTagRe = /(xmas-reindeer-event-2025@)(v\d+\.\d+\.\d+)(\/streamelements\/assets\/)/g;
const fieldsHasTag = fieldsTagRe.test(fieldsText);

console.log(`${dryRun ? '[DRY RUN] ' : ''}Release: ${oldTag} -> ${newTag}`);

if (dryRun) {
  console.log('[DRY RUN] Would update ASSET_CDN_TAG in streamelements/src/config.js');
  if (fieldsHasTag) console.log('[DRY RUN] Would update CDN tag reference in streamelements/fields.json');
  console.log('[DRY RUN] Running build & syntax check...');
  run('npm', ['run', 'build:widget']);
  run('node', ['--check', widgetPath]);
  console.log('[DRY RUN] Would run:');
  console.log('  git add -A');
  console.log(`  git commit -m "release: ${newTag}"`);
  console.log(`  git tag ${newTag}`);
  console.log('  git push origin main --tags');
  console.log(`\nNew tag:      ${newTag}`);
  console.log(`jsDelivr URL: ${cdnUrl}`);
  process.exit(0);
}

// 2. Write updated tag to config.js and fields.json
writeFileSync(configPath, configText.replace(tagRe, `$1${newTag}$6`), 'utf8');
if (fieldsHasTag) {
  writeFileSync(fieldsPath, fieldsText.replace(fieldsTagRe, `$1${newTag}$3`), 'utf8');
}

// 3. Build and syntax-check (abort before any git operation if either fails)
run('npm', ['run', 'build:widget']);
run('node', ['--check', widgetPath]);

// 4. Stage, commit, tag, and push
run('git', ['add', '-A']);
run('git', ['commit', '-m', `release: ${newTag}`]);
run('git', ['tag', newTag]);
run('git', ['push', 'origin', 'main', '--tags']);

console.log(`\nReleased:     ${newTag}`);
console.log(`jsDelivr URL: ${cdnUrl}`);
