import net from 'node:net';

export async function canBind(port) {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen({host: '127.0.0.1', port, exclusive: true}, () => server.close(() => resolve(true)));
  });
}

export function relocateLocalDatabase(value, previousPort, nextPort) {
  const url = new URL(value);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || Number(url.port || 5432) !== previousPort)
    throw new Error('La base configuree ne correspond pas au PostgreSQL local; aucune modification automatique.');
  url.port = String(nextPort);
  return url.href;
}
