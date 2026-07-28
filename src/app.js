import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";

const app = express();

// Middleware
app.use(
  cors({
    origin: process.env.CORS_ORIGIN || "http://localhost:3000",
    credentials: true,
  }),
);
app.use(cookieParser());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static("public"));

//import routes
import testRedisRoute from "./routes/test-redis.route.js";
import authRoute from "./routes/auth.routes.js";
import productRoute from "./routes/product.routes.js";

//routes declaration
app.use("/api/v1", testRedisRoute);

app.use("/api/v1", authRoute);
app.use("/api/v1/products", productRoute);

export default app;
