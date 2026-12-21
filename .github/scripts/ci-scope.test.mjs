import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const classify = fileURLToPath(new URL('./ci-scope.mjs', import.meta.url));
const put = (cwd, path, text = 'content\n') => {
  const target = join(cwd, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
};

function fixture(t, change, mode = 'pull_request') {
  const cwd = mkdtempSync(join(tmpdir(), 'whalewatch-ci-scope-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'CI Fixture');
  git('config', 'user.email', 'ci@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  put(cwd, 'docs/README.md', 'original\n');
  put(cwd, 'docs/perf-budget.json', '{}\n');
  git('add', '.');
  git('commit', '-qm', 'root');
  git('switch', '-q', '-c', 'topic');
  change(cwd);
  git('add', '-A');
  git('commit', '--allow-empty', '-qm', 'topic changes');
  const head = git('rev-parse', 'HEAD');
  git('switch', '-q', 'main');
  put(cwd, 'shared-base.txt', 'main moved before the merge\n');
  git('add', '.');
  git('commit', '-qm', 'current base');
  const base = git('rev-parse', 'HEAD');
  git('merge', '-q', '--no-ff', '--no-edit', 'topic');
  const scope = (event = mode, expectedBase = base, expectedHead = head) =>
    execFileSync(process.execPath, [classify, event, expectedBase, expectedHead], {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  return { scope, cwd, git, base, head };
}

test('a real PR merge with only allowed narrative Markdown is light', t => {
  const { scope } = fixture(t, cwd => {
    put(cwd, 'docs/README.md', 'updated\n');
    put(cwd, 'docs/plans/example.md');
    put(cwd, 'docs/plans/another plan.md');
  });
  assert.equal(scope(), 'docs');
});

for (const [label, path] of [
  ['performance budget', 'docs/perf-budget.json'],
  ['application content, including Markdown', 'app/help/guide.md'],
  ['application code', 'app/help/page.tsx'],
  ['lockfile', 'package-lock.json'],
  ['workflow', '.github/workflows/ci.yml'],
  ['other docs', 'docs/generated/summary.md'],
]) {
  test(label + ' forces full CI even with prose changes', t => {
    const { scope } = fixture(t, cwd => {
      put(cwd, 'docs/plans/example.md');
      put(cwd, path);
    });
    assert.equal(scope(), 'full');
  });
}

test('docs renames and symlinks fall back to full CI', t => {
  const { scope } = fixture(t, cwd => {
    mkdirSync(join(cwd, 'docs/plans'));
    renameSync(join(cwd, 'docs/README.md'), join(cwd, 'docs/plans/moved.md'));
    symlinkSync('../perf-budget.json', join(cwd, 'docs/plans/link.md'));
  });
  assert.equal(scope(), 'full');
});

test('a symlink alone does not qualify as prose', t => {
  const { scope } = fixture(t, cwd => {
    mkdirSync(join(cwd, 'docs/plans'));
    symlinkSync('../perf-budget.json', join(cwd, 'docs/plans/link.md'));
  });
  assert.equal(scope(), 'full');
});

test('main push, manual runs and uncertain PR parents always run full CI', t => {
  const { scope, base, head, git } = fixture(t, cwd => put(cwd, 'docs/plans/example.md'));
  assert.equal(scope('push'), 'full');
  assert.equal(scope('workflow_dispatch'), 'full');
  assert.equal(scope('pull_request', head, base), 'full');
  assert.equal(scope('pull_request', '', head), 'full');
  git('checkout', '--detach', '-q', head);
  assert.equal(scope(), 'full');
});

test('an empty merge diff is not claimed as docs-only', t => {
  const { scope } = fixture(t, () => {});
  assert.equal(scope(), 'full');
});
