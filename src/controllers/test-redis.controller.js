import redis from "../config/redis.js";

export const pingRedis = async (req, res) => {
  try {
    const reply = await redis.ping();

    res.status(200).json({
      success: true,
      reply,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};