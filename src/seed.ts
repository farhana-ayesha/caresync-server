import { connectDB, disconnectDB } from "./config/db.js";
import { env } from "./config/env.js";
import { seedDemoData } from "./services/demo-seed.service.js";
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

    const demo = await seedDemoData({
      patientEmail: env.SEED_PATIENT_EMAIL,
      patientPassword: env.SEED_PATIENT_PASSWORD,
      operatorEmail: env.SEED_OPERATOR_EMAIL,
      operatorPassword: env.SEED_OPERATOR_PASSWORD,
    });

    console.log(`Demo patient account ${demo.patientEmail}: ${demo.patientStatus}`);
    console.log(`Demo operator account ${demo.operatorEmail}: ${demo.operatorStatus}`);
    console.log(
      `Demo doctor profiles: ${demo.doctorProfiles.created} created, ${demo.doctorProfiles.updated} updated`
    );
    console.log(
      `Demo slots: ${demo.slots.created} created, ${demo.slots.existing} already present`
    );
  } finally {
    await disconnectDB();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
