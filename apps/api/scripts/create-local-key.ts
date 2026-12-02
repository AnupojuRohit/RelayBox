import { prisma } from '../src/db.js';
import { env } from '../src/env.js';
import { API_SCOPES, makeApiKey } from '../src/modules/auth/auth.js';

async function main() {
  const pepper = env.API_KEY_PEPPER ?? 'relaybox-local-development-pepper-change-before-production';
  const generated = makeApiKey(pepper);

  const row = await prisma.apiKey.create({
    data: {
      name: 'Local dashboard recovery',
      prefix: generated.prefix,
      secretHash: generated.secretHash,
      scopes: [...API_SCOPES],
    },
  });

  console.log(JSON.stringify({
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: row.scopes,
    secret: generated.token,
  }));
}

main()
  .catch((error) => {
    console.error('API key creation failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
