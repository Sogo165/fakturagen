import { cpSync, mkdirSync } from 'node:fs';

mkdirSync('dist', { recursive: true });
cpSync('deploy/legacy-reset.html', 'dist/legacy-reset.html');
cpSync('deploy/legacy-reset.js', 'dist/legacy-reset.js');
