import prisma from "../config/prisma.js";
import redis from "../config/redis.js";

import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";

/**
 * ==========================================
 * Create Product
 * POST /api/v1/products
 * Admin Only
 * ==========================================
 */

const createProduct = asyncHandler(async (req, res) => {
  const { name, sku, description, price, stock, categoryId, status } = req.body;

  const parsedPrice = Number(price);
  const parsedStock = Number(stock);

  //validation
  if (!name || !sku || !price || stock === null || !categoryId || !status) {
    throw new ApiError(400, "All required field are required");
  }

  // Validate price and stock are numbers
  if (isNaN(parsedPrice) || parsedPrice <= 0) {
    throw new ApiError(400, "Price must be a positive number");
  }

  if (isNaN(parsedStock) || parsedStock < 0) {
    throw new ApiError(400, "Stock must be a non-negative number");
  }

  //check category
  const category = await prisma.category.findUnique({
    where: {
      id: categoryId,
    },
  });

  if (!category) {
    throw new ApiError(404, "Category not found");
  }

  //check duplicate sku
  const existingProduct = await prisma.product.findUnique({
    where: {
      sku,
    },
  });

  if (existingProduct) {
    throw new ApiError(409, "SKU already exists");
  }

  //create product
  const product = await prisma.product.create({
    data: {
      name,
      sku,
      description,
      price: parsedPrice,
      stock: parsedStock,
      status,
      categoryId,
    },
    include: {
      category: true,
    },
  });

  //Invalid cache
  await redis.del("products");

  return res
    .status(201)
    .json(new ApiResponse(201, product, "Product created successfully"));
});

/**
 * ==========================================
 * Get All Products
 * GET /api/v1/products
 * Public
 * ==========================================
 */

const getAllProducts = asyncHandler(async (req, res) => {
  const { page = 1, limit = 10, search = "", status = "ACTIVE" } = req.query;

  const cacheKey = `products:${page}:${limit}:${search}:${status}`;

  //check cache
  const cacheProducts = await redis.get(cacheKey);

  if (cacheProducts) {
    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          JSON.parse(cacheProducts),
          "Products fetched from cache",
        ),
      );
  }

  const skip = (Number(page) - 1) * Number(limit);

  const where = {
    status,
    OR: [
      {
        name: {
          contains: search,
          mode: "insensitive",
        },
      },
      {
        sku: {
          contains: search,
          mode: "insensitive",
        },
      },
    ],
  };

  const products = await prisma.product.findMany({
    where: where,
    include: {
      category: true,
    },
    skip,
    take: Number(limit),
    orderBy: {
      createdAt: "desc",
    },
  });

  const totalProducts = await prisma.product.count({
    where,
  });

  const result = {
    totalProducts,
    currentPage: Number(page),
    totalPages: Math.ceil(totalProducts / Number(limit)),
    products,
  };

  //save cache
  await redis.set(
    cacheKey,
    JSON.stringify(result),
    "EX",
    300, //5 mins
  );

  return res
    .status(200)
    .json(new ApiResponse(200, result, "Products fetched successfully"));
});

/**
 * ==========================================
 * Get Single Product
 * GET /api/v1/products/:id
 * Public
 * ==========================================
 */

const getSingleProduct = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const cacheKey = `product:${id}`;

  const cachedProduct = await redis.get(cacheKey);

  if (cachedProduct) {
    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          JSON.parse(cachedProduct),
          "Product fetched from cache",
        ),
      );
  }

  const product = await prisma.product.findUnique({
    where: {
      id: id,
    },
    include: {
      category: true,
    },
  });

  if (!product) {
    throw new ApiError(404, "Product not found");
  }

  await redis.set(cacheKey, JSON.stringify(product), "EX", 300);

  return res
    .status(200)
    .json(new ApiResponse(200, product, "Product fetched successfully"));
});

/**
 * ==========================================
 * Update Product
 * PATCH /api/v1/products/:id
 * Admin Only
 * ==========================================
 */

const updateProduct = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const { name, sku, description, price, categoryId, status, stock } = req.body;

  const existingProduct = await prisma.product.findUnique({
    where: {
      id,
    },
  });

  if (!existingProduct) {
    throw new ApiError(404, "Product not Found");
  }

  if (sku && sku !== existingProduct.sku) {
    const duplicateSku = await prisma.product.findUnique({
      where: {
        sku,
      },
    });

    if (duplicateSku) {
      throw new ApiError(409, "SKU already exists");
    }
  }

  if (categoryId) {
    const category = await prisma.category.findUnique({
      where: {
        id: categoryId,
      },
    });

    if (!category) {
      throw new ApiError(404, "Category not found");
    }
  }

  const updateProdct = await prisma.product.update({
    where: {
      id,
    },
    data: {
      name,
      sku,
      description,
      price,
      status,
      stock,
      categoryId,
    },
    include: {
      category: true,
    },
  });

  await redis.del("products");
  await redis.del(`product:${id}`);

  return res
    .status(200)
    .json(new ApiResponse(200, updateProdct, "Product updated successfully"));
});

/**
 * ==========================================
 * Delete Product
 * DELETE /api/v1/products/:id
 * Admin Only
 * ==========================================
 */

const deleteProduct = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const product = await prisma.product.findUnique({
    where: {
      id,
    },
  });

  if (!product) {
    throw new ApiError(404, "Product not found");
  }

  await prisma.product.delete({
    where: {
      id,
    },
  });

  // Invalidate Cache
  await redis.del("products");
  await redis.del(`product:${id}`);

  return res
    .status(200)
    .json(new ApiResponse(200, {}, "Product deleted successfully"));
});

export {
  createProduct,
  getAllProducts,
  getSingleProduct,
  updateProduct,
  deleteProduct,
};
