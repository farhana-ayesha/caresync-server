import mongoose, { Schema, type HydratedDocument, type Model } from "mongoose";
import { ROLES, type PublicUser, type Role } from "../types/auth.js";

export interface IUser {
  name: string;
  email: string;
  passwordHash?: string;
  role: Role;
  provider: "credentials" | "google";
  googleId?: string;
  profileImage?: string;
  phone?: string;
  bio?: string;
  isSuspended: boolean;
  isComplianceAdmin: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type UserDocument = HydratedDocument<IUser>;

const userSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: { type: String, select: false },
    role: { type: String, enum: ROLES, default: "user", required: true },
    provider: {
      type: String,
      enum: ["credentials", "google"],
      default: "credentials",
    },
    googleId: { type: String, unique: true, sparse: true },
    profileImage: { type: String, trim: true },
    phone: { type: String, trim: true, maxlength: 30 },
    bio: { type: String, trim: true, maxlength: 600 },
    isSuspended: { type: Boolean, default: false },
    isComplianceAdmin: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export const User: Model<IUser> =
  (mongoose.models.User as Model<IUser> | undefined) ??
  mongoose.model<IUser>("User", userSchema);

export function toPublicUser(user: UserDocument): PublicUser {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    provider: user.provider,
    profileImage: user.profileImage ?? null,
    phone: user.phone ?? null,
    bio: user.bio ?? null,
    isComplianceAdmin: user.isComplianceAdmin,
    createdAt: user.createdAt.toISOString(),
  };
}
