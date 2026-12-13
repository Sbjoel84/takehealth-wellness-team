import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { setUpAdmin } from "../src/lib/accounts.js";

const prisma = new PrismaClient();

async function main() {
  console.log("Seeding database...");

  // Uses ADMIN_EMAIL and ADMIN_PASSWORD. The server does the same when it starts.
  await setUpAdmin();

  const providers = [
    { name: "Lagos Fitness Centre", type: "GYM", specialty: "Fitness & Strength", location: "Victoria Island, Lagos", status: "ACTIVE" },
    { name: "Radiance Spa & Wellness", type: "SPA", specialty: "Massage & Relaxation", location: "Lekki, Lagos", status: "ACTIVE" },
    { name: "DentaCare Clinic", type: "DENTAL", specialty: "General & Cosmetic Dentistry", location: "Ikeja, Lagos", status: "ACTIVE" },
    { name: "NutriLife Consulting", type: "NUTRITION", specialty: "Diet & Nutrition Planning", location: "Yaba, Lagos", status: "ACTIVE" },
  ];

  for (const p of providers) {
    const exists = await prisma.healthServiceProvider.findFirst({ where: { name: p.name } });
    if (!exists) {
      await prisma.healthServiceProvider.create({ data: p });
      console.log(`Provider created: ${p.name}`);
    }
  }

  console.log("Seed complete.");
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
