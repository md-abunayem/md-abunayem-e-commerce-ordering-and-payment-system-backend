import { Router } from "express";

import {
  createProduct,
  getAllProducts,
  getSingleProduct,
  updateProduct,
  deleteProduct,
} from "../controllers/product.controller.js";

import { verifyJWT } from "../middlewares/auth.middleware.js";
import { authorizeRoles } from "../middlewares/role.middleware.js";

const router = Router();

router.route("/").get(getAllProducts);
router.route("/:id").get(getSingleProduct);

//protected routes
//create product
router.route("/").post(verifyJWT, authorizeRoles("ADMIN"), createProduct);

//update product
router.route("/:id").patch(verifyJWT, authorizeRoles("ADMIN"), updateProduct);

//delete product
router.route("/:id").delete(verifyJWT, authorizeRoles("ADMIN"), deleteProduct);

export default router;
