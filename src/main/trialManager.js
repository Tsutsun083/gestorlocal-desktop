const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');

const TRIAL_DURATION_MS = 14 * 24 * 60 * 60 * 1000;
const CLOCK_TOLERANCE_MS = 60 * 1000;
const VALID_STATUSES = new Set(['active', 'expired', 'tampered', 'unlocked']);

function deriveMachineId(userDataPath) {
  const fingerprint = [os.hostname(), os.platform(), os.arch(), userDataPath].join('|');
  return crypto.createHash('sha256').update(fingerprint).digest('hex').slice(0, 24).toUpperCase();
}

function fetchTrustedTime(timeoutMs = 2500) {
  return new Promise((resolve) => {
    let settled = false;
    let timeout;
    const finish = (timestamp) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(Number.isFinite(timestamp) ? timestamp : null);
    };

    const request = https.request('https://www.google.com/generate_204', { method: 'HEAD' }, (response) => {
      const timestamp = Date.parse(response.headers.date);
      response.resume();
      finish(timestamp);
    });

    request.setTimeout(timeoutMs, () => request.destroy(new Error('Trusted time request timed out')));
    request.on('error', () => finish(null));
    timeout = setTimeout(() => {
      finish(null);
      request.destroy(new Error('Trusted time request timed out'));
    }, timeoutMs);
    request.end();
  });
}

function createTrialManager(options) {
  if (!options || typeof options.userDataPath !== 'string' || typeof options.machineId !== 'string') {
    throw new TypeError('userDataPath and machineId are required to initialize trial management.');
  }

  const durationMs = options.durationMs || TRIAL_DURATION_MS;
  const toleranceMs = options.toleranceMs ?? CLOCK_TOLERANCE_MS;
  const now = options.now || Date.now;
  const getTrustedTime = options.getTrustedTime || fetchTrustedTime;
  const statePath = path.join(options.userDataPath, '.gestorlocal-license', '.trial-state.json');
  const anchorPath = path.join(options.userDataPath, '.gestorlocal-trial-anchor.json');
  const keyPath = path.join(options.userDataPath, '.gestorlocal-trial-key');
  let secret = options.secret || null;
  let state = null;

  function readSigningSecret() {
    if (secret) return false;
    if (!options.safeStorage?.isEncryptionAvailable()) {
      throw new Error('El almacenamiento cifrado del sistema no está disponible.');
    }

    let encryptedSecret;
    try {
      encryptedSecret = fs.readFileSync(keyPath);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }

    let keyAlreadyExisted = Boolean(encryptedSecret);
    if (encryptedSecret) {
      try {
        secret = options.safeStorage.decryptString(encryptedSecret);
        if (typeof secret === 'string' && secret.length >= 32) return keyAlreadyExisted;
      } catch {
        secret = null;
      }
    }

    secret = crypto.randomBytes(32).toString('hex');
    const temporaryPath = `${keyPath}.tmp`;
    fs.mkdirSync(path.dirname(keyPath), { recursive: true });
    try {
      fs.writeFileSync(temporaryPath, options.safeStorage.encryptString(secret), { mode: 0o600 });
      fs.renameSync(temporaryPath, keyPath);
    } catch (error) {
      try {
        fs.unlinkSync(temporaryPath);
      } catch (cleanupError) {
        if (cleanupError.code !== 'ENOENT') console.error('Could not remove temporary trial key:', cleanupError);
      }
      throw error;
    }
    return keyAlreadyExisted;
  }

  function sign(payload, type) {
    const canonicalPayload = type === 'state'
      ? {
          version: payload.version,
          machineId: payload.machineId,
          trialStart: payload.trialStart,
          lastSeen: payload.lastSeen,
          lastSystemSeen: payload.lastSystemSeen,
          status: payload.status
        }
      : {
          version: payload.version,
          machineId: payload.machineId,
          trialStart: payload.trialStart
        };
    return crypto.createHmac('sha256', secret).update(JSON.stringify(canonicalPayload)).digest('hex');
  }

  function isValidPayload(payload, type) {
    if (!payload || payload.version !== 1 || payload.machineId !== options.machineId) return false;
    if (!Number.isSafeInteger(payload.trialStart) || payload.trialStart <= 0) return false;
    if (type === 'anchor') return true;
    return Number.isSafeInteger(payload.lastSeen)
      && payload.lastSeen > 0
      && Number.isSafeInteger(payload.lastSystemSeen)
      && payload.lastSystemSeen > 0
      && VALID_STATUSES.has(payload.status);
  }

  function readSignedFile(filePath, type) {
    let contents;
    try {
      contents = fs.readFileSync(filePath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }

    let record;
    try {
      record = JSON.parse(contents);
    } catch {
      return { valid: false };
    }

    if (!record || !isValidPayload(record.payload, type) || typeof record.signature !== 'string') {
      return { valid: false };
    }

    const expected = Buffer.from(sign(record.payload, type), 'hex');
    const received = Buffer.from(record.signature, 'hex');
    if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
      return { valid: false };
    }
    return { valid: true, payload: record.payload };
  }

  function writeSignedFile(filePath, payload, type) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const temporaryPath = `${filePath}.tmp`;
    const record = { payload, signature: sign(payload, type) };
    try {
      fs.writeFileSync(temporaryPath, JSON.stringify(record), { mode: 0o600 });
      fs.renameSync(temporaryPath, filePath);
    } catch (error) {
      try {
        fs.unlinkSync(temporaryPath);
      } catch (cleanupError) {
        if (cleanupError.code !== 'ENOENT') console.error('Could not remove temporary trial state:', cleanupError);
      }
      throw error;
    }
  }

  function createAnchor(trialStart) {
    return { version: 1, machineId: options.machineId, trialStart };
  }

  function persistState(nextState) {
    writeSignedFile(statePath, nextState, 'state');
    state = nextState;
  }

  function persistInitial(nextState) {
    const anchor = createAnchor(nextState.trialStart);
    writeSignedFile(anchorPath, anchor, 'anchor');
    persistState(nextState);
  }

  function sameState(first, second) {
    return first.version === second.version
      && first.machineId === second.machineId
      && first.trialStart === second.trialStart
      && first.lastSeen === second.lastSeen
      && first.lastSystemSeen === second.lastSystemSeen
      && first.status === second.status;
  }

  function persistedStateIsValid() {
    try {
      const storedState = readSignedFile(statePath, 'state');
      const storedAnchor = readSignedFile(anchorPath, 'anchor');
      return Boolean(storedState?.valid
        && storedAnchor?.valid
        && storedAnchor.payload.trialStart === state.trialStart
        && sameState(storedState.payload, state));
    } catch (error) {
      state = { ...state, status: 'tampered' };
      throw error;
    }
  }

  function transitionToTampered(timestamp) {
    const tamperedState = {
      version: 1,
      machineId: options.machineId,
      trialStart: timestamp,
      lastSeen: timestamp,
      lastSystemSeen: Number(now()),
      status: 'tampered'
    };
    state = tamperedState;
    persistInitial(tamperedState);
    return getStatus();
  }

  async function getReferenceTime() {
    const systemTime = Number(now());
    const trustedTime = await getTrustedTime(2500);
    return {
      referenceTime: Number.isFinite(trustedTime) ? trustedTime : systemTime,
      systemTime
    };
  }

  function getStatus() {
    if (!state) throw new Error('Trial manager has not been initialized.');

    const expiresAt = state.trialStart + durationMs;
    const referenceTime = state.lastSeen;
    return {
      estado: state.status,
      diasRestantes: state.status === 'active'
        ? Math.max(0, Math.ceil((expiresAt - referenceTime) / (24 * 60 * 60 * 1000)))
        : 0,
      machineId: options.machineId,
      venceEn: new Date(expiresAt).toISOString()
    };
  }

  async function initialize() {
    const keyAlreadyExisted = readSigningSecret();
    const { referenceTime, systemTime } = await getReferenceTime();
    const storedState = readSignedFile(statePath, 'state');
    const storedAnchor = readSignedFile(anchorPath, 'anchor');

    if (!storedState && !storedAnchor) {
      if (keyAlreadyExisted) return transitionToTampered(referenceTime);
      const firstState = {
        version: 1,
        machineId: options.machineId,
        trialStart: referenceTime,
        lastSeen: referenceTime,
        lastSystemSeen: systemTime,
        status: 'active'
      };
      persistInitial(firstState);
      return getStatus();
    }

    if (!storedState || !storedAnchor || !storedState.valid || !storedAnchor.valid
      || storedState.payload.trialStart !== storedAnchor.payload.trialStart) {
      return transitionToTampered(referenceTime);
    }

    state = storedState.payload;
    if (state.status === 'unlocked') return getStatus();
    if (referenceTime + toleranceMs < state.lastSeen || systemTime + toleranceMs < state.lastSystemSeen) {
      return transitionToTampered(referenceTime);
    }
    if (state.status === 'active' && referenceTime - state.trialStart >= durationMs) {
      state = { ...state, status: 'expired', lastSeen: Math.max(state.lastSeen, referenceTime) };
    } else if (state.status === 'active') {
      state = {
        ...state,
        lastSeen: Math.max(state.lastSeen, referenceTime),
        lastSystemSeen: Math.max(state.lastSystemSeen, systemTime)
      };
    }
    persistState(state);
    return getStatus();
  }

  async function check() {
    if (!state) throw new Error('Trial manager has not been initialized.');
    if (state.status === 'tampered') {
      return getStatus();
    }
    if (!persistedStateIsValid()) return transitionToTampered(Number(now()));
    if (state.status === 'unlocked' || state.status === 'expired') return getStatus();

    const { referenceTime, systemTime } = await getReferenceTime();
    if (referenceTime + toleranceMs < state.lastSeen || systemTime + toleranceMs < state.lastSystemSeen) {
      return transitionToTampered(referenceTime);
    }

    const nextState = {
      ...state,
      lastSeen: Math.max(state.lastSeen, referenceTime),
      lastSystemSeen: Math.max(state.lastSystemSeen, systemTime),
      status: referenceTime - state.trialStart >= durationMs ? 'expired' : 'active'
    };
    try {
      persistState(nextState);
    } catch (error) {
      state = { ...state, status: 'tampered' };
      throw error;
    }
    return getStatus();
  }

  function isAccessAllowed() {
    return Boolean(state && (state.status === 'active' || state.status === 'unlocked'));
  }

  async function unlock(verifyActivation) {
    if (typeof verifyActivation !== 'function' || await verifyActivation() !== true) {
      throw new Error('A valid activation must be verified before unlocking the trial manager.');
    }
    if (!state) throw new Error('Trial manager has not been initialized.');
    const unlockedState = {
      ...state,
      status: 'unlocked',
      lastSystemSeen: Math.max(state.lastSystemSeen, Number(now()))
    };
    persistState(unlockedState);
    return getStatus();
  }

  return { initialize, check, getStatus, isAccessAllowed, unlock };
}

module.exports = {
  CLOCK_TOLERANCE_MS,
  TRIAL_DURATION_MS,
  createTrialManager,
  deriveMachineId,
  fetchTrustedTime
};
