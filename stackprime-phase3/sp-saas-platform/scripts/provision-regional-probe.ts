import { prisma } from '../src/lib/db.js';
import { randomToken, sha256 } from '../src/lib/crypto.js';

const [regionCode, ...nameParts] = process.argv.slice(2);
const name = nameParts.join(' ').trim();
if (!regionCode || !name) {
  console.error('Usage: npx tsx scripts/provision-regional-probe.ts <region-code> <probe-name>');
  process.exitCode = 2;
} else {
  try {
    const region = await prisma.probeRegion.findUnique({ where: { code: regionCode } });
    if (!region || !region.isActive) throw new Error('The requested probe region does not exist or is inactive.');
    const secret = randomToken(32);
    const probe = await prisma.probeNode.create({
      data: { regionId: region.id, name, credentialHash: sha256(secret), status: 'ACTIVE' },
      select: { id: true, name: true, status: true, region: { select: { code: true } } },
    });
    console.log('Regional probe provisioned. Store this credential securely; it is shown only once.');
    console.log(`Probe ID: ${probe.id}`);
    console.log(`Region: ${probe.region.code}`);
    console.log(`Authorization: RegionalProbe ${probe.id}.${secret}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Regional probe provisioning failed.');
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
