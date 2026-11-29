const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createTrialManager, TRIAL_DURATION_MS } = require('./trialManager');

function createFixture() {
  const userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'gestorlocal-trial-'));
  let currentTime = Date.UTC(2026, 0, 1);
  const options = {
    userDataPath,
    machineId: 'TEST-MACHINE-ID',
    secret: 'test-only-signing-key',
    now: () => currentTime,
    getTrustedTime: async () => null
  };
  return {
    userDataPath,
    options,
    manager: createTrialManager(options),
    setTime: (timestamp) => { currentTime = timestamp; },
    cleanup: () => fs.rmSync(userDataPath, { recursive: true, force: true })
  };
}

test('starts a 14-day trial and expires it at the exact boundary', async (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);

  const initial = await fixture.manager.initialize();
  assert.equal(initial.estado, 'active');
  assert.equal(initial.diasRestantes, 14);

  fixture.setTime(Date.UTC(2026, 0, 1) + TRIAL_DURATION_MS - 1);
  assert.equal((await fixture.manager.check()).estado, 'active');
  fixture.setTime(Date.UTC(2026, 0, 1) + TRIAL_DURATION_MS);
  assert.equal((await fixture.manager.check()).estado, 'expired');
  assert.equal(fixture.manager.isAccessAllowed(), false);
});

test('locks when a saved trial state has been modified', async (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);
  await fixture.manager.initialize();

  const statePath = path.join(fixture.userDataPath, '.gestorlocal-license', '.trial-state.json');
  const record = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  record.payload.status = 'unlocked';
  fs.writeFileSync(statePath, JSON.stringify(record));

  const restartedManager = createTrialManager(fixture.options);
  assert.equal((await restartedManager.initialize()).estado, 'tampered');
  assert.equal(restartedManager.isAccessAllowed(), false);
});

test('detects trial-state modification during the current app session', async (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);
  await fixture.manager.initialize();

  const statePath = path.join(fixture.userDataPath, '.gestorlocal-license', '.trial-state.json');
  const record = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  record.payload.status = 'unlocked';
  fs.writeFileSync(statePath, JSON.stringify(record));

  assert.equal((await fixture.manager.check()).estado, 'tampered');
  assert.equal(fixture.manager.isAccessAllowed(), false);
});

test('locks if the system clock moves back beyond the tolerance', async (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);
  await fixture.manager.initialize();

  fixture.setTime(Date.UTC(2026, 0, 1) - 60 * 1000 - 1);
  assert.equal((await fixture.manager.check()).estado, 'tampered');
  assert.equal(fixture.manager.isAccessAllowed(), false);
});

test('detects local clock rollback even when trusted external time is available', async (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);
  const trustedTime = Date.UTC(2026, 0, 1);
  const manager = createTrialManager({
    ...fixture.options,
    getTrustedTime: async () => trustedTime
  });
  await manager.initialize();

  fixture.setTime(trustedTime - 60 * 1000 - 1);
  assert.equal((await manager.check()).estado, 'tampered');
});

test('locks if the trial state file was removed after initialization', async (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);
  await fixture.manager.initialize();

  fs.unlinkSync(path.join(fixture.userDataPath, '.gestorlocal-license', '.trial-state.json'));
  const restartedManager = createTrialManager(fixture.options);
  assert.equal((await restartedManager.initialize()).estado, 'tampered');
});

test('only unlocks after a backend activation verifier succeeds', async (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);
  await fixture.manager.initialize();

  await assert.rejects(fixture.manager.unlock(async () => false), /valid activation/i);
  assert.equal((await fixture.manager.unlock(async () => true)).estado, 'unlocked');

  fixture.setTime(Date.UTC(2026, 0, 1) - 24 * 60 * 60 * 1000);
  const restartedManager = createTrialManager(fixture.options);
  assert.equal((await restartedManager.initialize()).estado, 'unlocked');
  assert.equal(restartedManager.isAccessAllowed(), true);
});

test('locks if the OS-protected signing key is removed', async (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(`encrypted:${value}`),
    decryptString: (value) => {
      const encrypted = value.toString();
      if (!encrypted.startsWith('encrypted:')) throw new Error('Invalid encrypted value');
      return encrypted.slice('encrypted:'.length);
    }
  };
  const options = { ...fixture.options, secret: undefined, safeStorage };
  const manager = createTrialManager(options);
  await manager.initialize();

  fs.unlinkSync(path.join(fixture.userDataPath, '.gestorlocal-trial-key'));
  const restartedManager = createTrialManager(options);
  assert.equal((await restartedManager.initialize()).estado, 'tampered');
});
