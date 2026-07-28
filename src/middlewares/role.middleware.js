import { ApiError } from "../utils/ApiError.js";

const authorizeRoles = (...roles) => {
  return (req, res, next) => {
    // Check if user exists
    if (!req.user) {
      throw new ApiError(401, "Authentication required");
    }

    // Check if user has a role
    if (!req.user.role) {
      throw new ApiError(403, "User role not assigned");
    }

    // Check if role is allowed
    if (!roles.includes(req.user.role)) {
      throw new ApiError(
        403,
        `Access denied. Required roles: ${roles.join(', ')}. Your role: ${req.user.role}`
      );
    }

    // 4. Role is authorized
    next();
  };
};

export { authorizeRoles };