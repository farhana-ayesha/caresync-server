import { connectDB, disconnectDB } from "./config/db.js";
import { env } from "./config/env.js";
import {
  seedAdmins,
  seedDepartments,
} from "./services/seed.service.js";

async function main(): Promise<void> {
  const connected = await connectDB();
  if (!connected) {
    throw new Error("Could not connect to MongoDB. Check MONGODB_URI and try again.");
  }

  try {
    const departments = await seedDepartments();
    console.log(
      `Departments seeded: ${departments.created} created, ${departments.updated} updated (${departments.total} total)`
    );

    const result = await seedAdmins({
      adminName: env.ADMIN_NAME,
      adminEmail: env.ADMIN_EMAIL,
      adminPassword: env.ADMIN_PASSWORD,
      complianceAdminEmail: env.SEED_COMPLIANCE_ADMIN_EMAIL,
      complianceAdminPassword: env.SEED_COMPLIANCE_ADMIN_PASSWORD,
    });

    console.log(`Admin account ${result.adminEmail}: ${result.adminStatus}`);
    console.log(
      `Compliance admin account ${result.complianceAdminEmail}: ${result.complianceAdminStatus}`
    );
  } finally {
    await disconnectDB();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
