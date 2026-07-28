export const clearCategoryCache = async () => {
  await redis.del("category-tree");
};