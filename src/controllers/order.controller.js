import prisma from "../config/prisma.js";
import redis from "../config/redis.js";

import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";

//redis cache helper
const clearOrderCache = async (userId, orderId = null) => {
  const keys = [`orders:user:${userId}`, "orders:all"];

  if (orderId) {
    keys.push(`order:${orderId}`);
  }

  await Promise.all(keys.map((key) => redis.del(key)));
};

const clearOrderCache = async (userId, orderId = null) => {
  const keys = [`orders:user:${userId}`, "orders:all"];

  if (orderId) {
    keys.push(`order:${orderId}`);
  }

  await Promise.all(keys.map((key) => redis.del(key)));
};

/**
 * ==========================================
 * Create Order
 * POST /api/v1/orders
 * User
 * ==========================================
 */

const createOrder = asyncHandler(async (req, res) => {
  const { items } = req.body;

  const userId = req.user.id;

  //validated before transaction start
  //validate => tranasaction => database work
  //validate items

  // ------------------------------------------
  // Validate Request
  // ------------------------------------------

  if (!items || !Array.isArray(items) || items.length === 0) {
    throw new ApiError(400, "Order items are required");
  }

  // Merge duplicate products
  const mergedItemsMap = new Map();

  for (const item of items) {
    if (!item.productId) {
      throw new ApiError(400, "Product ID is required");
    }

    if (!item.quantity || item.quantity <= 0) {
      throw new ApiError(400, "Quantity must be greater than zero");
    }

    if (mergedItemsMap.has(item.productId)) {
      mergedItemsMap.get(item.productId).quantity += item.quantity;
    } else {
      mergedItemsMap.set(item.productId, {
        productId: item.productId,
        quantity: item.quantity,
      });
    }
  }

  const mergedItems = [...mergedItemsMap.values()];

  // ------------------------------------------
  // Transaction
  // ------------------------------------------

  const createdOrder = await prisma.$transaction(async (tx) => {
    // Fetch products
    const productIds = mergedItems.map((item) => item.productId);

    const products = await tx.product.findMany({
      where: {
        id: {
          in: productIds,
        },
        status: "ACTIVE",
      },
    });

    // Validate products
    if (products.length !== productIds.length) {
      throw new ApiError(
        404,
        "One or more products were not found or are inactive",
      );
    }

    // Product lookup map
    const productMap = new Map();

    products.forEach((product) => {
      productMap.set(product.id, product);
    });

    let totalAmount = 0;

    const orderItems = [];

    // ------------------------------------------
    // Validate stock & calculate total
    // ------------------------------------------

    for (const item of mergedItems) {
      const product = productMap.get(item.productId);

      if (product.stock < item.quantity) {
        throw new ApiError(
          400,
          `${product.name} has only ${product.stock} item(s) left in stock`,
        );
      }

      totalAmount += Number(product.price) * item.quantity;

      orderItems.push({
        productId: product.id,
        quantity: item.quantity,
        price: product.price,
      });
    }

    // ------------------------------------------
    // Create Order
    // ------------------------------------------

    const order = await tx.order.create({
      data: {
        userId,
        totalAmount,
        status: "PENDING",
      },
    });

    // ------------------------------------------
    // Create Order Items
    // ------------------------------------------

    await tx.orderItem.createMany({
      data: orderItems.map((item) => ({
        orderId: order.id,
        productId: item.productId,
        quantity: item.quantity,
        price: item.price,
      })),
    });

    // ------------------------------------------
    // Update Stock (Concurrency Safe)
    // ------------------------------------------

    await Promise.all(
      mergedItems.map(async (item) => {
        const result = await tx.product.updateMany({
          where: {
            id: item.productId,
            stock: {
              gte: item.quantity,
            },
          },
          data: {
            stock: {
              decrement: item.quantity,
            },
          },
        });

        if (result.count === 0) {
          throw new ApiError(
            400,
            "Product stock changed while placing the order. Please try again.",
          );
        }
      }),
    );

    // ------------------------------------------
    // Return complete order
    // ------------------------------------------

    return await tx.order.findUnique({
      where: {
        id: order.id,
      },
      include: {
        items: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                sku: true,
                price: true,
              },
            },
          },
        },
      },
    });
  });

  // ------------------------------------------
  // Clear Redis Cache
  // ------------------------------------------

  await clearOrderCache(userId, createdOrder.id);

  // ------------------------------------------
  // Response
  // ------------------------------------------

  return res
    .status(201)
    .json(new ApiResponse(201, createdOrder, "Order placed successfully"));
});

/**
 * ==========================================
 * Create Order
 * GET /api/v1/orders/my-orders
 * Private (USER)
 * ==========================================
 */

const getMyOrders = asyncHandler(async (req, res) => {
  const userId = req.user.id;

  const page = Number(req.query.page) || 1;
  const limit = Number(req.query.limit) || 10;
  const skip = (page - 1) * limit;

  const cacheKey = `orders:user:${userId}:page:${page}:limit:${limit}`;

  const cachedOrders = await redis.get(cacheKey);

  if (cachedOrders) {
    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          JSON.parse(cachedOrders),
          "Orders fetched successfully (cache)",
        ),
      );
  }

  const totalOrders = await prisma.order.count({
    where: {
      userId,
    },
  });

  const orders = await prisma.order.findMany({
    where: {
      userId,
    },

    skip,

    take: limit,

    orderBy: {
      createdAt: "desc",
    },

    include: {
      items: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              sku: true,
              price: true,
            },
          },
        },
      },

      payment: true,
    },
  });

  const responseData = {
    orders,

    pagination: {
      page,

      limit,

      totalOrders,

      totalPages: Math.ceil(totalOrders / limit),
    },
  };

  await redis.setEx(cacheKey, 300, JSON.stringify(responseData));

  return res
    .status(200)
    .json(new ApiResponse(200, responseData, "Orders fetched successfully"));
});

/**
 * ==========================================
 * Get Order By Id
 * GET /api/v1/orders/:orderId
 * Private (User(Owner), Admin)
 * ==========================================
 */

const getOrderById = asyncHandler(async (req, res) => {
  const { orderId } = req.params;

  const user = req.user;

  if (!orderId) {
    throw new ApiError(400, "Order ID is required");
  }

  const cacheKey = `order:${orderId}`;

  const cachedOrder = await redis.get(cacheKey);

  if (cachedOrder) {
    const order = JSON.parse(cachedOrder);

    if (user.role !== "ADMIN" && order.userId !== user.id) {
      throw new ApiError(403, "You are not authorized to access this order");
    }

    //Admin and User can access
    return res
      .status(200)
      .json(new ApiResponse(200, order, "Order fetched successfully (cache)"));
  }

  const order = await prisma.order.findUnique({
    where: {
      id: orderId,
    },

    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },

      items: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              sku: true,
              price: true,
              description: true,
            },
          },
        },
      },

      payment: true,
    },
  });

  if (!order) {
    throw new ApiError(404, "Order not found");
  }

  if (user.role !== "ADMIN" && order.userId !== user.id) {
    throw new ApiError(403, "You are not authorized to access this order");
  }

  await redis.setEx(cacheKey, 300, JSON.stringify(order));

  return res
    .status(200)
    .json(new ApiResponse(200, order, "Order fetched successfully"));
});

/**
 * ==========================================
 * Get All Orders
 * GET /api/v1/orders
 * Private (Admin Only)
 * ==========================================
 */

const getAllOrders = asyncHandler(async (req, res) => {
  if (req.user.role !== "ADMIN") {
    throw new ApiError(403, "Only administrators can access all orders.");
  }

  const page = Number(req.query.page) || 1;
  const limit = Number(req.query.limit) || 10;
  const skip = (page - 1) * limit;

  const { status } = req.query;

  const where = {};

  if (status) {
    where.status = status;
  }

  const cacheKey = `orders:all:page:${page}:limit:${limit}:status:${status || "ALL"}`;

  const cachedOrders = await redis.get(cacheKey);

  if (cachedOrders) {
    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          JSON.parse(cachedOrders),
          "Orders fetched successfully (cache)",
        ),
      );
  }

  const totalOrders = await prisma.order.count({
    where,
  });

  const orders = await prisma.order.findMany({
    where,

    skip,

    take: limit,

    orderBy: {
      createdAt: "desc",
    },

    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },

      items: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              sku: true,
              price: true,
            },
          },
        },
      },

      payment: true,
    },
  });

  const responseData = {
    orders,

    pagination: {
      page,

      limit,

      totalOrders,

      totalPages: Math.ceil(totalOrders / limit),
    },
  };

  await redis.setEx(cacheKey, 300, JSON.stringify(responseData));

  return res
    .status(200)
    .json(new ApiResponse(200, responseData, "Orders fetched successfully"));
});

/**
 * ==========================================
 * Get Order By Id
 * PATCH /api/v1/orders/:orderId/status
 * Private (Admin Only)
 * ==========================================
 */

const updateOrderStatus = asyncHandler(async (req, res) => {
  if (req.user.role !== "ADMIN") {
    throw new ApiError(403, "Only administrators can update order status.");
  }

  const { orderId } = req.params;
  const { status } = req.body;

  if (!orderId) {
    throw new ApiError(400, "Order ID is required");
  }

  if (!status) {
    throw new ApiError(400, "Order status is required");
  }

  const allowedStatuses = Object.keys(validStatusTransitions);

  if (!allowedStatuses.includes(status)) {
    throw new ApiError(400, "Invalid order status.");
  }

  const order = await prisma.order.findUnique({
    where: {
      id: orderId,
    },
  });

  if (!order) {
    throw new ApiError(404, "Order not found");
  }

  const allowedNextStatuses = validStatusTransitions[order.status];

  if (!allowedNextStatuses.includes(status)) {
    throw new ApiError(
      400,
      `Cannot change order status from ${order.status} to ${status}`,
    );
  }

  const updatedOrder = await prisma.order.update({
    where: {
      id: orderId,
    },

    data: {
      status,
    },

    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },

      items: {
        include: {
          product: true,
        },
      },

      payment: true,
    },
  });

  await clearOrderCache(updatedOrder.userId, updatedOrder.id);

  return res
    .status(200)
    .json(
      new ApiResponse(200, updatedOrder, "Order status updated successfully"),
    );
});

export {
  createOrder,
  getMyOrders,
  getOrderById,
  getAllOrders,
  updateOrderStatus,
};
