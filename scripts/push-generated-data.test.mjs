import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const script = resolve('scripts/push-generated-data.sh');

// Fake `gh` for the gated publish path: answers the api calls
// publish-via-gate.sh makes and simulates the squash merge with a real
// `git push origin HEAD:main` inside the fixture remote.
const FAKE_GH = `#!/usr/bin/env bash
args="$*"
case "$args" in
  *check-runs*)
    if [ "\${FAKE_GH_GATE:-success}" = "fail" ]; then echo "completed/failure"; else echo "completed/success"; fi
    exit 0;;
  *update-branch*) echo "{}"; exit 0;;
  *".merged"*) git push origin HEAD:main >/dev/null 2>&1; echo "true"; exit 0;;
  *".mergeable_state"*) echo "clean"; exit 0;;
  *".head.sha"*) git rev-parse HEAD; exit 0;;
  *"pulls?head="*) exit 0;;
  *"-X POST"*) echo "1"; exit 0;;
esac
echo "fake gh: unhandled: $args" >&2
exit 1
`;

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'data-push-'));
  const remote = join(root, 'remote.git');
  const writer = join(root, 'writer');
  const peer = join(root, 'peer');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), FAKE_GH);
  execFileSync('chmod', ['+x', join(bin, 'gh')]);
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(root, 'init', '--bare', '--initial-branch=main', remote);
  git(root, 'clone', remote, writer);
  const identity = cwd => { git(cwd, 'config', 'user.name', 'Fixture'); git(cwd, 'config', 'user.email', 'fixture@example.com'); };
  identity(writer);
  const commit = (cwd, file, text) => { writeFileSync(join(cwd, file), text); git(cwd, 'add', file); git(cwd, 'commit', '-m', file); };
  commit(writer, 'data.json', 'baseline\n');
  git(writer, 'push', 'origin', 'HEAD:main');
  git(root, 'clone', remote, peer);
  identity(peer);
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    GITHUB_REPOSITORY: 'fixture/repo',
    GITHUB_REPOSITORY_OWNER: 'fixture',
    GH_TOKEN: 'fixture-token'
  };
  const run = (extraEnv = {}) => spawnSync('bash', [script, 'fixture publish', 'generated-data'], {
    cwd: writer, encoding: 'utf8', timeout: 30000, env: { ...env, ...extraEnv }
  });
  return { root, remote, writer, peer, git, commit, run };
}

test('rebases generated data over an unrelated concurrent merge and preserves both', () => {
  const f = fixture();
  f.commit(f.writer, 'data.json', 'generated\n');
  f.commit(f.peer, 'reviewed.txt', 'reviewed change\n');
  f.git(f.peer, 'push', 'origin', 'HEAD:main');
  assert.equal(f.run().status, 0);
  assert.equal(f.git(f.root, '--git-dir=' + f.remote, 'show', 'main:data.json'), 'generated');
  assert.equal(f.git(f.root, '--git-dir=' + f.remote, 'show', 'main:reviewed.txt'), 'reviewed change');
});
test('conflicting data fails without overwriting the remote', () => {
  const f = fixture();
  f.commit(f.writer, 'data.json', 'writer\n');
  f.commit(f.peer, 'data.json', 'peer\n');
  f.git(f.peer, 'push', 'origin', 'HEAD:main');
  const before = f.git(f.peer, 'rev-parse', 'HEAD');
  assert.notEqual(f.run().status, 0);
  assert.equal(f.git(f.root, '--git-dir=' + f.remote, 'rev-parse', 'main'), before);
  assert.equal(f.git(f.root, '--git-dir=' + f.remote, 'show', 'main:data.json'), 'peer');
});
test('dirty working trees fail without losing uncommitted output', () => {
  const f = fixture();
  writeFileSync(join(f.writer, 'data.json'), 'uncommitted\n');
  const result = f.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /uncommitted/);
  assert.equal(readFileSync(join(f.writer, 'data.json'), 'utf8'), 'uncommitted\n');
});
test('an unchanged refresh is a successful no-op', () => {
  const f = fixture();
  const before = f.git(f.writer, 'rev-parse', 'HEAD');
  assert.equal(f.run().status, 0);
  assert.equal(f.git(f.writer, 'rev-parse', 'HEAD'), before);
});
test('a failed release gate does not promote', () => {
  const f = fixture();
  f.commit(f.writer, 'data.json', 'generated\n');
  const before = f.git(f.root, '--git-dir=' + f.remote, 'rev-parse', 'main');
  const result = f.run({ FAKE_GH_GATE: 'fail' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr + result.stdout, /not promoting/);
  assert.equal(f.git(f.root, '--git-dir=' + f.remote, 'rev-parse', 'main'), before);
});
