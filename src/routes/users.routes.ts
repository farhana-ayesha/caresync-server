import { Router } from "express";
import { z } from "zod";
import { AppError, sendSuccess } from "../lib/api-response.js";
import { requireAuth } from "../middleware/auth.js";
import { User, toPublicUser } from "../models/user.model.js";

export const usersRouter = Router();

const updateProfileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(80, "Name must be at most 80 characters")
    .optional(),
  phone: z
    .string()
    .trim()
    .max(30, "Phone number is too long")
    .regex(/^[0-9+\-\s()]*$/, "Phone number can only contain digits, spaces and + - ( )")
    .optional(),
  bio: z.string().trim().max(600, "Bio must be at most 600 characters").optional(),
  profileImage: z
    .union([
      z.string().trim().url("Profile image must be a valid URL"),
      z.literal(""),
    ])
    .optional(),
});

// PATCH /api/users/me — a logged-in user updates their own profile.
// Role, email, suspension and other sensitive fields are never accepted here.
usersRouter.patch("/me", requireAuth, async (req, res) => {
  if (!req.auth) {
    throw new AppError(401, "You must be logged in to continue", "UNAUTHORIZED");
  }

  const data = updateProfileSchema.parse(req.body);
  const setFields: Record<string, string> = {};
  const unsetFields: Record<string, 1> = {};

  if (data.name !== undefined) setFields.name = data.name;
  if (data.phone !== undefined) {
    if (data.phone) setFields.phone = data.phone;
    else unsetFields.phone = 1;
  }
  if (data.bio !== undefined) {
    if (data.bio) setFields.bio = data.bio;
    else unsetFields.bio = 1;
  }
  if (data.profileImage !== undefined) {
    if (data.profileImage) setFields.profileImage = data.profileImage;
    else unsetFields.profileImage = 1;
  }

  const update: Record<string, unknown> = {};
  if (Object.keys(setFields).length > 0) update.$set = setFields;
  if (Object.keys(unsetFields).length > 0) update.$unset = unsetFields;

  const user = await User.findByIdAndUpdate(req.auth.userId, update, {
    returnDocument: "after",
    runValidators: true,
  });

  if (!user) {
    throw new AppError(404, "User account not found", "NOT_FOUND");
  }

  return sendSuccess(res, {
    message: "Profile updated successfully",
    data: { user: toPublicUser(user) },
  });
});
