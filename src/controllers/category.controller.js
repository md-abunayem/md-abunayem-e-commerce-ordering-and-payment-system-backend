import prisma from "../config/prisma.js";
import redis from "../config/redis.js";

import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { clearCategoryCache } from "../utils/clearCategoryCache.js";

//Helper functions
const isDescendant = (tree, categoryId, targetParentId) => {
  const findNode = (nodes, id) => {
    for (const node of nodes) {
      if (node.id === id) {
        return node;
      }

      const found = findNode(node.children, id);

      if (found) {
        return found;
      }
    }

    return null;
  };

  const targetNode = findNode(tree, categoryId);

  if (!targetNode) {
    return false;
  }

  let found = false;

  const dfs = (node) => {
    if (node.id === targetParentId) {
      found = true;
      return;
    }

    node.children.forEach((child) => dfs(child));
  };

  dfs(targetNode);

  return found;
};
const getDescendantCategoryIds = (nodes, targetId) => {
  let categoryIds = [];

  const dfs = (node) => {
    categoryIds.push(node.id);

    node.children.forEach((child) => dfs(child));
  };

  const findNode = (tree) => {
    for (const node of tree) {
      if (node.id === targetId) {
        dfs(node);
        return true;
      }

      if (findNode(node.children)) {
        return true;
      }
    }

    return false;
  };

  findNode(nodes);

  return categoryIds;
};

/**
 * ==========================================
 * Create Category
 * POST /api/v1/category
 * Admin Only
 * ==========================================
 */

const createCategory = asyncHandler(async (req, res) => {
  const { name, parentId } = req.body;

  // Validation
  if (!name || name.trim() === null) {
    throw new ApiError(400, "Category name is required");
  }

  // Check duplicate category name
  const existingCategory = await prisma.category.findFirst({
    where: {
      name: {
        equals: name,
        mode: "insensitive",
      },
    },
  });

  if (existingCategory) {
    throw new ApiError(409, "Category already exists");
  }

  // Validate parent category
  if (parentId) {
    const parentCategory = await prisma.category.findUnique({
      where: {
        id: parentId,
      },
    });

    if (!parentCategory) {
      throw new ApiError(404, "Parent category not found");
    }
  }

  // Create category
  const category = await prisma.category.create({
    data: {
      name,
      parentId: parentId || null,
    },

    include: {
      parent: true,
      children: true,
    },
  });

  // Invalidate cache
  await redis.del("category-tree");

  return res
    .status(201)
    .json(new ApiResponse(201, category, "Category created successfully"));
});

/**
 * ==========================================
 * Get All Categories
 * GET /api/v1/category
 * Public Route
 * ==========================================
 */

const getAllCategories = asyncHandler(async (req, res) => {
  const cacheKey = "categories";

  // Check Redis
  const cachedCategories = await redis.get(cacheKey);

  if (cachedCategories) {
    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          JSON.parse(cachedCategories),
          "Categories fetched from cache",
        ),
      );
  }

  // Fetch from Database
  const categories = await prisma.category.findMany({
    include: {
      parent: {
        select: {
          id: true,
          name: true,
        },
      },

      children: {
        select: {
          id: true,
          name: true,
        },
      },
    },

    orderBy: {
      name: "asc",
    },
  });

  // Store in Redis
  await redis.set(cacheKey, JSON.stringify(categories), "EX", 300);

  return res
    .status(200)
    .json(new ApiResponse(200, categories, "Categories fetched successfully"));
});

/**
 * ==========================================
 * Get Category Tree
 * GET /api/v1/category/tree
 * Public Route
 * ==========================================
 */

const getCategoryTree = asyncHandler(async (req, res) => {
  const cacheKey = "category:tree";

  // Check Redis
  const cachedTree = await redis.get(cacheKey);

  if (cachedTree) {
    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          JSON.parse(cachedTree),
          "Category tree fetched from cache",
        ),
      );
  }

  // Fetch all categories
  const categories = await prisma.category.findMany({
    orderBy: {
      name: "asc",
    },
  });

  // Create lookup map
  const categoryMap = {};

  categories.forEach((category) => {
    categoryMap[category.id] = {
      ...category,
      children: [],
    };
  });

  // Build tree
  const tree = [];

  categories.forEach((category) => {
    if (category.parentId) {
      categoryMap[category.parentId]?.children.push(categoryMap[category.id]);
    } else {
      tree.push(categoryMap[category.id]);
    }
  });

  // Save Redis Cache
  await redis.set(cacheKey, JSON.stringify(tree), "EX", 300);

  return res
    .status(200)
    .json(new ApiResponse(200, tree, "Category tree fetched successfully"));
});

/**
 * ==========================================
 * Get Products By Category
 * GET /api/v1/categories/:id/products
 * Public Route
 * ==========================================
 */

const getProductsByCategory = asyncHandler(async (req, res) => {
  const { id } = req.params;

  let tree;

  // Check Redis
  const cachedTree = await redis.get("category:tree");

  if (cachedTree) {
    tree = JSON.parse(cachedTree);
  } else {
    const categories = await prisma.category.findMany({
      orderBy: {
        name: "asc",
      },
    });

    const categoryMap = {};

    categories.forEach((category) => {
      categoryMap[category.id] = {
        ...category,
        children: [],
      };
    });

    tree = [];

    categories.forEach((category) => {
      if (category.parentId) {
        categoryMap[category.parentId]?.children.push(categoryMap[category.id]);
      } else {
        tree.push(categoryMap[category.id]);
      }
    });

    await redis.set("category:tree", JSON.stringify(tree), {
      EX: 600,
    });
  }

  // DFS Traversal
  const categoryIds = getDescendantCategoryIds(tree, id);

  if (categoryIds.length === 0) {
    throw new ApiError(404, "Category not found");
  }

  // Fetch Products
  const products = await prisma.product.findMany({
    where: {
      categoryId: {
        in: categoryIds,
      },

      status: "ACTIVE",
    },

    include: {
      category: true,
    },

    orderBy: {
      createdAt: "desc",
    },
  });

  return res.status(200).json(
    new ApiResponse(
      200,

      {
        totalProducts: products.length,
        categoryIds,
        products,
      },

      "Products fetched successfully",
    ),
  );
});

/**
 * ==========================================
 * Get Products of Single Category
 * GET /api/v1/categories/:id
 * Public Route
 * ==========================================
 */

const getSingleCategory = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const category = await prisma.category.findUnique({
    where: {
      id,
    },

    include: {
      parent: {
        select: {
          id: true,
          name: true,
        },
      },

      children: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  if (!category) {
    throw new ApiError(404, "Category not found");
  }

  return res
    .status(200)
    .json(new ApiResponse(200, category, "Category fetched successfully"));
});

/**
 * ==========================================
 * Update Category
 * PATCH /api/v1/categories/:id
 * Admin Only
 * ==========================================
 */

const updateCategory = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { name, parentId } = req.body;

  // Check if category exists
  const category = await prisma.category.findUnique({
    where: {
      id,
    },
  });

  if (!category) {
    throw new ApiError(404, "Category not found");
  }

  // Prevent category becoming its own parent
  if (parentId && parentId === id) {
    throw new ApiError(400, "A category cannot be its own parent");
  }

  // Validate parent category
  if (parentId) {
    const parentCategory = await prisma.category.findUnique({
      where: {
        id: parentId,
      },
    });

    if (!parentCategory) {
      throw new ApiError(404, "Parent category not found");
    }

    // Build category tree
    const categories = await prisma.category.findMany({
      orderBy: {
        name: "asc",
      },
    });

    const categoryMap = {};

    categories.forEach((category) => {
      categoryMap[category.id] = {
        ...category,
        children: [],
      };
    });

    const tree = [];

    categories.forEach((category) => {
      if (category.parentId) {
        categoryMap[category.parentId]?.children.push(categoryMap[category.id]);
      } else {
        tree.push(categoryMap[category.id]);
      }
    });

    // Prevent circular hierarchy
    if (isDescendant(tree, id, parentId)) {
      throw new ApiError(
        400,
        "Cannot move a category inside one of its descendants",
      );
    }
  }

  // Prevent duplicate category under same parent
  if (name) {
    const duplicateCategory = await prisma.category.findFirst({
      where: {
        id: {
          not: id,
        },
        name: {
          equals: name,
          mode: "insensitive",
        },
        parentId: parentId !== undefined ? parentId : category.parentId,
      },
    });

    if (duplicateCategory) {
      throw new ApiError(
        409,
        "Category with the same name already exists under this parent",
      );
    }
  }

  // Build update object dynamically
  const updateData = {};

  if (name !== undefined) {
    updateData.name = name;
  }

  if (parentId !== undefined) {
    updateData.parentId = parentId;
  }

  // Update category
  const updatedCategory = await prisma.category.update({
    where: {
      id,
    },

    data: updateData,

    include: {
      parent: {
        select: {
          id: true,
          name: true,
        },
      },
      children: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  // Clear category cache
  await clearCategoryCache();

  return res
    .status(200)
    .json(
      new ApiResponse(200, updatedCategory, "Category updated successfully"),
    );
});

/**
 * ==========================================
 * Delete Category
 * DELETE /api/v1/categories/:id
 * Admin Only
 * ==========================================
 */
const deleteCategory = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const category = await prisma.category.findUnique({
    where: {
      id,
    },

    include: {
      children: true,
      products: true,
    },
  });

  if (!category) {
    throw new ApiError(404, "Category not found");
  }

  if (category.children.length > 0) {
    throw new ApiError(
      400,

      "Cannot delete category with child categories",
    );
  }

  if (category.products.length > 0) {
    throw new ApiError(
      400,

      "Cannot delete category containing products",
    );
  }

  await prisma.category.delete({
    where: {
      id,
    },
  });

  await clearCategoryCache();

  return res
    .status(200)
    .json(new ApiResponse(200, {}, "Category deleted successfully"));
});
