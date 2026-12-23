import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

function dpapi(text, decrypt) {
  const input = decrypt ? '[Convert]::FromBase64String([Console]::In.ReadToEnd())'
    : '[Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd())';
  const operation = decrypt ? 'Unprotect' : 'Protect';
  const output = decrypt ? '[Text.Encoding]::UTF8.GetString($value)' : '[Convert]::ToBase64String($value)';
  const script = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; " +
    '[Console]::InputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); ' +
    '$value=[Security.Cryptography.ProtectedData]::' + operation +
    '(' + input + ',$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Write(' + output + ')';
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { input: text, encoding: 'utf8', windowsHide: true, timeout: 12000 });
  if (result.status !== 0 || !result.stdout) throw Error('credential_store_unavailable');
  return result.stdout;
}

export function credentialStore(root) {
  const dir = resolve(root, '.data');
  const file = resolve(dir, 'chatgpt-accounts.json');
  const hostFile = resolve(dir, 'chatgpt-host-id');
  const windows = process.platform === 'win32';
  let session, sessionOnly = false;

  function newSession() {
    let hostId;
    try { hostId = readFileSync(hostFile, 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    return { hostId: hostId ?? 'urn:uuid:' + randomUUID(), active: null, accounts: [] };
  }

  return {
    read() {
      if (sessionOnly) return session;
      let raw;
      try { raw = readFileSync(file, 'utf8'); }
      catch (error) {
        if (error.code === 'ENOENT') return newSession();
        throw error;
      }
      try { return JSON.parse(windows ? dpapi(raw, true) : raw); }
      catch (error) {
        if (!windows || error.message !== 'credential_store_unavailable') throw error;
        sessionOnly = true;
        return session = newSession();
      }
    },
    write(data) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      try { writeFileSync(hostFile, data.hostId, { mode: 0o600, flag: 'wx' }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
      let raw = JSON.stringify(data);
      if (windows && !sessionOnly) {
        try { raw = dpapi(raw, false); }
        catch { sessionOnly = true; }
      }
      if (sessionOnly) {
        session = data;
        return;
      }
      const temporary = file + '.' + randomUUID() + '.tmp';
      try {
        writeFileSync(temporary, raw, { mode: 0o600, flag: 'wx' });
        renameSync(temporary, file);
      } finally {
        rmSync(temporary, { force: true });
      }
    },
  };
}
