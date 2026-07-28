import dotenv from "dotenv";
dotenv.config();

import app from "./app.js";
import Redis from "ioredis";

// Importing initializes the Redis client
import prisma from "./config/prisma.js";

const PORT = process.env.PORT || 5000;

async function startServer() {
  try {
    await prisma.$connect();
    console.log("PostgreSQL Connected");

    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });

  } catch (err) {
    console.log(err);
    process.exit(1);
  }
}

// app.listen( PORT , () => {
//   console.log(`Server running on ${process.env.PORT || 5000}`);
// });

startServer();