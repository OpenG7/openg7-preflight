import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { canBind, relocateLocalDatabase } from '../local-postgres-port.mjs';

test('port relocation preserves credentials, database and URL options', () => {
  const relocated = new URL(relocateLocalDatabase('postgresql://fixture:synthetic@127.0.0.1:55432/preflight_test?sslmode=disable', 55432, 15432));
  assert.equal(relocated.port, '15432');
  assert.equal(relocated.username, 'fixture');
  assert.equal(relocated.password, 'synthetic');
  assert.equal(relocated.pathname, '/preflight_test');
  assert.equal(relocated.search, '?sslmode=disable');
});
test('remote databases and unrelated local ports cannot be rewritten', () => {
  assert.throws(() => relocateLocalDatabase('postgresql://fixture@db.example.invalid:55432/business', 55432, 15432));
  assert.throws(() => relocateLocalDatabase('postgresql://fixture@localhost:5432/business', 55432, 15432));
});
test('occupied ports are rejected and released ports are available', async () => {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try { assert.equal(await canBind(port), false); }
  finally { await new Promise(resolve => server.close(resolve)); }
  assert.equal(await canBind(port), true);
});
