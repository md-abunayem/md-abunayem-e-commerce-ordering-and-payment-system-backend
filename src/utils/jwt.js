import jwt from "jsonwebtoken";
import { ApiError } from "./ApiError.js";

export const generateAccessToken = (payload) => {
  try {
    return jwt.sign(payload, process.env.ACCESS_TOKEN_SECRET, {
      expiresIn: process.env.ACCESS_TOKEN_EXPIRY,
    });
  } catch (error) {
    throw new ApiError(500, "Could not generate access token");
  }
};

export const generateRefreshToken = (payload) => {
  try {
    return jwt.sign(payload, process.env.REFRESH_TOKEN_SECRET, {
      expiresIn: process.env.REFRESH_TOKEN_EXPIRY,
    });
  } catch (error) {
    throw new ApiError(500, "Could not generate refresh token");
  }
};
