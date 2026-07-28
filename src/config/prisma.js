import dotenv from "dotenv";
import prismaPkg from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

dotenv.config();

const { PrismaClient } = prismaPkg;

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
});

const prisma = new PrismaClient({
  adapter,
  log: ["query", "info", "warn", "error"],
});

export default prisma;
