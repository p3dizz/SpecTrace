import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const distDir = path.resolve('dist');
if (!fs.existsSync(distDir)) {
  throw new Error('dist/ not found. Run npm run build first.');
}

const remoteUrl = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
const gitDir = path.join(distDir, '.git');
if (fs.existsSync(gitDir)) {
  fs.rmSync(gitDir, { recursive: true, force: true });
}

try {
  execFileSync('git', ['init', '-b', 'gh-pages'], { cwd: distDir, stdio: 'inherit' });
  execFileSync('git', ['config', 'user.name', 'p3dizz'], { cwd: distDir, stdio: 'inherit' });
  execFileSync('git', ['config', 'user.email', 'p3dizz@users.noreply.github.com'], { cwd: distDir, stdio: 'inherit' });
  execFileSync('git', ['add', '-A'], { cwd: distDir, stdio: 'inherit' });
  execFileSync('git', ['commit', '-m', 'Deploy dist to gh-pages'], { cwd: distDir, stdio: 'inherit' });
  execFileSync('git', ['push', '--force', remoteUrl, 'gh-pages:gh-pages'], { cwd: distDir, stdio: 'inherit' });
} finally {
  if (fs.existsSync(gitDir)) {
    fs.rmSync(gitDir, { recursive: true, force: true });
  }
}
console.log('Deployed dist/ to gh-pages branch.');
