import prisma from "../config/prisma.js";
import redis from "../config/redis.js";

import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";

/**
 * ==========================================
 * Dreate Payment Intent
 * POST /api/v1/payments/create-intent
 * Private (User Only)
 * ==========================================
 */

const createPaymentIntent = asyncHandler(async (req, res) => {
  const { orderId, provider } = req.body;

  const user = req.user;

  if (!orderId) {
    throw new ApiError(400, "Order ID is required");
  }

  if (!provider) {
    throw new ApiError(400, "Payment provider is required");
  }

  const allowedProviders = ["STRIPE", "BKASH"];

  if (!allowedProviders.includes(provider)) {
    throw new ApiError(400, "Invalid payment provider.");
  }

  const order = await prisma.order.findUnique({
    where: {
      id: orderId,
    },

    include: {
      payment: true,
    },
  });

  if (!order) {
    throw new ApiError(404, "Order not found");
  }

  if (user.role !== "ADMIN" && order.userId !== user.id) {
    throw new ApiError(403, "You are not authorized to pay for this order.");
  }

  if (order.payment && order.payment.status === "SUCCESS") {
    throw new ApiError(400, "Order has already been paid.");
  }

  if (order.status === "CANCELLED") {
    throw new ApiError(400, "Cancelled orders cannot be paid.");
  }

  const paymentIntent = await createStripePaymentIntent(order);

  const payment = await prisma.payment.upsert({
    where: {
      orderId,
    },

    update: {
      provider,

      transactionId: paymentIntent.id,

      amount: order.totalAmount,

      status: "PENDING",

      rawResponse: paymentIntent.rawResponse,
    },

    create: {
      orderId,

      provider,

      transactionId: paymentIntent.id,

      amount: order.totalAmount,

      status: "PENDING",

      rawResponse: paymentIntent.rawResponse,
    },
  });

  await clearOrderCache(order.userId, order.id);

  return res.status(200).json(
    new ApiResponse(
      200,

      {
        paymentId: payment.id,

        clientSecret: paymentIntent.clientSecret,
      },

      "Payment intent created successfully",
    ),
  );
});
