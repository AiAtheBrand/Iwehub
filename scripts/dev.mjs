import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

function runWorkspace(label, colorCode, scriptName) {
  const child = spawn(npmCmd, ['run', scriptName], {
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: isWin,
    env: process.env,
  });

  const prefix = `\x1b[${colorCode}m[${label}]\x1b[0m `;
  child.stdout.on('data', (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line.trim()) process.stdout.write(`${prefix}${line}\n`);
    }
  });
  child.stderr.on('data', (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line.trim()) process.stderr.write(`${prefix}${line}\n`);
    }
  });

  return child;
}

const api = runWorkspace('api', '36', 'dev:api');
const web = runWorkspace('web', '35', 'dev:web');

function shutdown() {
  api.kill('SIGTERM');
  web.kill('SIGTERM');
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
