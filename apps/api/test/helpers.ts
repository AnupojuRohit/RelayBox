import type { PrismaClient } from '@prisma/client';

export async function resetDomainTables(prisma: PrismaClient): Promise<void> {
  await prisma.apiKey.deleteMany();
  await prisma.deliveryAttempt.deleteMany();
  await prisma.delivery.deleteMany();
  await prisma.event.deleteMany();
  await prisma.destination.deleteMany();
  await prisma.workerHeartbeat.deleteMany();
}

export const testAppOptions = { testAuthBypass: true } as const;
