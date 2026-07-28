import { Router } from "express";
import { pingRedis } from "../controllers/test-redis.controller.js";

const router = Router();

router.get("/redis", pingRedis);

export default router;