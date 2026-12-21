import { execFileSync } from 'node:child_process';

// Only these regular Markdown files are treated as narrative documentation.
// Do not add generated content, application docs or machine-read inputs here.
const isProse = path =>
  path === 'docs/README.md' || (path.endsWith('.md') && /^docs\/plans\/[A-Za-z0-9][A-Za-z0-9 ._-]*\.md$/.test(path));
const sha = /^[a-f0-9]{40}$/;
const git = (...args) => execFileSync('git', args, {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
});

function classify(event, base, head) {
  if (event !== 'pull_request' || !sha.test(base ?? '') || !sha.test(head ?? '')) return 'full';

  // Check the exact synthetic merge that CI will test. An unexpected checkout,
  // stale event, or unavailable parent must not shorten verification.
  if (git('show', '-s', '--format=%P', 'HEAD').trim() !== base + ' ' + head) return 'full';

  const records = git('diff', '--raw', '-z', '--no-renames', '--no-ext-diff', base, 'HEAD', '--').split('\0');
  if (records.pop() !== '' || !records.length || records.length % 2) return 'full';

  for (let i = 0; i < records.length; i += 2) {
    const match = /^:(000000|100644) 100644 [a-f0-9]+ [a-f0-9]+ (A|M)$/.exec(records[i]);
    if (!match || !isProse(records[i + 1])) return 'full';
    if ((match[1] === '000000') !== (match[2] === 'A')) return 'full';
  }
  return 'docs';
}

let mode = 'full';
try {
  mode = classify(...process.argv.slice(2));
} catch {
  console.error('Unable to establish the PR diff; running full CI.');
}
console.log(mode);
