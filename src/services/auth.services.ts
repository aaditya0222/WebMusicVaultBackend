import { HttpStatus } from "../utils/HttpStatus";
import ApiError from "../utils/ApiError";
import { env } from "../config/env";
import type { StringValue } from "ms";
import User from "../models/user.model";
import type { UserI } from "../models/user.model";
import { Types } from "mongoose";
import {
  LoginRequest,
  RegisterRequest,
  SetPasswordRequest,
  VerifyEmailRequest,
  ChangePasswordRequest,
  ChangeEmailRequest,
  CheckPasswordRequest,
} from "../schemas/user.schema";
import jwt, { JwtPayload } from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { TokenPayload } from "../types/types";
const accessTokenExpiry = env.ACCESS_TOKEN_EXPIRY as StringValue;
const refreshTokenExpiry = env.REFRESH_TOKEN_EXPIRY as StringValue;
import { ErrorCode } from "../utils/ErrorCode";
import { redis } from "../config/config";

interface LoginAndRegisterData {
  username: string;
  displayName: string;
  email: string;
  role: "user" | "admin";
  avatar: string;
  isEmailVerified: boolean;
  /** True only for the site owner — unlocks owner-only limits in the client. */
  isOwner: boolean;
}

const verifyOtp = async (otp: string, hashedOtp: string): Promise<boolean> => {
  return await bcrypt.compare(otp, hashedOtp);
};

export const getUserDetailsToSend = (user: UserI): LoginAndRegisterData => {
  // Explicit allow-list: the client only renders these fields. Sending
  // the whole doc leaked _id, pinnedSongs, authProviders and timestamps.
  return {
    username: user.username,
    displayName: user.displayName,
    email: user.email,
    avatar: user.avatar,
    role: user.role,
    isEmailVerified: user.isEmailVerified,
    // Lets the client show the owner-only 25-song selection cap without
    // having to know the owner's Mongo id.
    isOwner: user._id.equals(env.OWNER_MONGOOSE_ID),
  };
};

const generateAccessToken = (payload: TokenPayload): string => {
  const accessToken = jwt.sign(payload, env.ACCESS_TOKEN_SECRET, {
    expiresIn: accessTokenExpiry,
  });

  if (!accessToken) {
    throw new ApiError(
      HttpStatus.InternalServerError,
      "Failed to generate access token",
    );
  }
  return accessToken;
};
const generateRefreshToken = (payload: TokenPayload): string => {
  const refreshToken = jwt.sign(payload, env.REFRESH_TOKEN_SECRET, {
    expiresIn: refreshTokenExpiry,
  });
  if (!refreshToken) {
    throw new ApiError(
      HttpStatus.InternalServerError,
      "Failed to generate refresh token",
    );
  }
  return refreshToken;
};

const registerService = async ({
  email,
  password,
  displayName,
  username,
}: RegisterRequest): Promise<{
  accessToken: string;
  refreshToken: string;
  user: LoginAndRegisterData;
}> => {
  const existingEmailUser = await User.findOne({ email });
  if (existingEmailUser) {
    if (existingEmailUser.googleId && !existingEmailUser.password) {
      throw new ApiError(
        HttpStatus.Forbidden,
        `User with email ${email} is already registered with oauth. Set password to use credentials login`,
        { code: ErrorCode.GOOGLE_ACCOUNT },
      );
    } else if (
      existingEmailUser.email === email &&
      !existingEmailUser.isEmailVerified
    ) {
      throw new ApiError(
        HttpStatus.Conflict,
        `User with email ${email} is already registered but not verified`,
        { code: ErrorCode.EMAIL_NOT_VERIFIED },
      );
    } else {
      throw new ApiError(
        HttpStatus.Conflict,
        `User with email ${email} is already registered`,
        { code: ErrorCode.EMAIL_EXISTS },
      );
    }
  }

  const existingUsernameUser = await User.findOne({ username });
  if (existingUsernameUser) {
    throw new ApiError(
      HttpStatus.Conflict,
      `Username ${username} is already taken`,
    );
  }
  const createdUser: UserI = await User.create({
    email,
    username,
    displayName,
    password,
  });

  if (!createdUser) {
    throw new ApiError(
      HttpStatus.InternalServerError,
      "Error while registering user",
    );
  }
  //*Method-1
  // const createdUser: User | null = await User.findById(user._id)
  //   .select("-password -refreshToken")
  //   .lean();
  // better approach
  //*Method-2
  // const createdUser = user.toObject();
  // delete createdUser.password;
  // delete createdUser.refreshToken;
  //*Method-3 -> Automated removal of these two fields inside the schema of user itself

  //*Real example of iife(immediately invoked function expression)
  const userDetailsToSend = getUserDetailsToSend(createdUser);

  const { accessToken, refreshToken } = await createdUser.generateAuthTokens();
  return {
    accessToken,
    refreshToken,
    user: userDetailsToSend,
  };
};
// "No such user" must cost the same bcrypt work as a wrong password, or
// response LATENCY is a user-existence oracle. This is a ONE-TIME static
// hash of an unreachable pseudo-password — compare() burns the full cost,
// always returns false, and can never match any real password.
const DUMMY_BCRYPT_HASH =
  "$2b$10$8xxVd70bdmqD6hE1Kv2FveUUuURYkcFuQqiUTpRijAMsd0Vnyd8bG";

const loginService = async ({
  identifier,
  password,
}: LoginRequest): Promise<{
  accessToken: string;
  refreshToken: string;
  user: LoginAndRegisterData;
}> => {
  const user: UserI | null = await User.findOne({
    $or: [{ email: identifier }, { username: identifier }],
  });

  if (!user) {
    // Timing equalizer (#21): a wrong password burns ~100ms of bcrypt work,
    // while "no such user" used to fail instantly — so response SPEED was a
    // user-existence oracle. Burn the same bcrypt cost against a dummy hash
    // no account will ever match, THEN answer with the identical error.
    await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
    throw new ApiError(
      HttpStatus.Unauthorized,
      "Invalid email/username or password",
    );
  }
  if (!user.authProviders.includes("local") && user.password == undefined) {
    throw new ApiError(
      HttpStatus.Forbidden,
      `This account was registered with google. Please log in using google or set a password to enable password login.`,
      { code: ErrorCode.GOOGLE_ACCOUNT },
    );
  }

  const isPasswordCorrect = await user.isPasswordCorrect(password);
  if (!isPasswordCorrect) {
    throw new ApiError(
      HttpStatus.Unauthorized,
      "Invalid email/username or password",
    );
  }
  //*Real example of iife(immediately invoked function expression)
  const userDetailsToSend = getUserDetailsToSend(user);

  const { accessToken, refreshToken } = await user.generateAuthTokens();
  return {
    accessToken,
    refreshToken,
    user: userDetailsToSend,
  };
};

const setPasswordService = async ({
  identifier,
  password,
  otp,
}: SetPasswordRequest): Promise<{
  accessToken: string;
  refreshToken: string;
  user: UserI;
}> => {
  const user = await User.findOne({
    $or: [{ email: identifier }, { username: identifier }],
  });
  if (!user) {
    throw new ApiError(
      HttpStatus.Unauthorized,
      "Invalid email/username or password",
    );
  }
  if (!user.otp || !user.otpExpiry) {
    throw new ApiError(
      HttpStatus.BadRequest,
      "No OTP found. Please request a new one.",
      { code: ErrorCode.OTP_NOT_FOUND },
    );
  }
  if (user.otpExpiry < new Date()) {
    throw new ApiError(
      HttpStatus.BadRequest,
      "OTP expired. Please try again.",
      { code: ErrorCode.OTP_EXPIRED },
    );
  }
  const otpPurpose = await redis.get(`otpPurpose:${user._id}`);
  if (otpPurpose !== "edit-password" && otpPurpose !== "set-password") {
    //edit password check is here cuz the forget password also uses this service
    throw new ApiError(
      HttpStatus.BadRequest,
      otpPurpose
        ? `This OTP was requested for "${otpPurpose}", not a password setup. Please request a new one.`
        : "No OTP found. Please request a new one.",
      { code: ErrorCode.OTP_NOT_FOUND },
    );
  }

  if (otpPurpose === "set-password" && user.password) {
    throw new ApiError(HttpStatus.Conflict, "Password already set");
  }

  if (user.password && (await user.isPasswordCorrect(password))) {
    throw new ApiError(
      HttpStatus.BadRequest,
      "New password must be different from the current password",
    );
  }
  const isVerified = await verifyOtp(otp, user.otp);
  if (!isVerified) {
    throw new ApiError(HttpStatus.BadRequest, "Invalid OTP. Please try again.");
  }
  user.password = password;
  user.otp = undefined;
  user.otpExpiry = undefined;
  // Only add "local" once — edit-password flows already have it, and an
  // unconditional push accumulates duplicates on every save. (Mirrors the
  // guarded `includes("google")` pattern in passport.ts.)
  if (!user.authProviders?.includes("local")) {
    user.authProviders?.push("local");
  }
  await user.save();
  await redis.del(`otpPurpose:${user._id}`);
  const { refreshToken, accessToken } = await user.generateAuthTokens();
  return { accessToken, refreshToken, user };
};

const verifyEmailService = async ({
  otp,
  email,
}: VerifyEmailRequest): Promise<void> => {
  const user = await User.findOne({ email });
  if (!user) {
    throw new ApiError(
      HttpStatus.Unauthorized,
      "Invalid email/username or password",
    );
  }

  if (user.isEmailVerified) {
    throw new ApiError(HttpStatus.Conflict, "Email already verified");
  }
  if (!user.otp || !user.otpExpiry) {
    throw new ApiError(
      HttpStatus.BadRequest,
      "No OTP found. Please request a new one.",
      { code: ErrorCode.OTP_NOT_FOUND },
    );
  }
  if (user.otpExpiry && user.otpExpiry < new Date()) {
    throw new ApiError(
      HttpStatus.BadRequest,
      "OTP expired. Please try again.",
      { code: ErrorCode.OTP_EXPIRED },
    );
  }

  const otpPurpose = await redis.get(`otpPurpose:${user._id}`);
  if (otpPurpose !== "verify-email") {
    throw new ApiError(
      HttpStatus.BadRequest,
      otpPurpose
        ? `This OTP was requested for "${otpPurpose}", not for email verification. Please request a new one.`
        : "No OTP found. Please request a new one.",
      { code: ErrorCode.OTP_NOT_FOUND },
    );
  }
  const isVerified = await verifyOtp(otp, user.otp);
  if (!isVerified) {
    throw new ApiError(HttpStatus.BadRequest, "Invalid Otp. Please Try again.");
  }
  user.isEmailVerified = true;
  user.otp = undefined;
  user.otpExpiry = undefined;
  await user.save();
  await redis.del(`otpPurpose:${user._id}`);
};

const refreshAccessTokenService = async (
  refreshToken: string,
): Promise<{
  accessToken: string;
  newRefreshToken: string;
}> => {
  if (!refreshToken) {
    throw new ApiError(HttpStatus.Unauthorized, "Refresh token is required");
  }
  const decoded = jwt.verify(
    refreshToken,
    env.REFRESH_TOKEN_SECRET,
  ) as JwtPayload;
  const user = await User.findById(decoded._id);
  if (!user) {
    throw new ApiError(HttpStatus.Unauthorized, "Invalid token");
  }
  if (user.refreshToken !== refreshToken) {
    throw new ApiError(HttpStatus.Unauthorized, "Token has been revoked", {
      code: ErrorCode.TOKEN_REVOKED,
    });
  }
  const { accessToken, refreshToken: newRefreshToken } =
    await user.generateAuthTokens();
  return { accessToken, newRefreshToken };
};

const changePasswordService = async ({
  newPassword,
  otp,
  userId,
}: ChangePasswordRequest & { userId: Types.ObjectId }): Promise<{
  accessToken: string;
  refreshToken: string;
  user: UserI;
}> => {
  const user = await User.findById(userId);
  if (!user) {
    throw new ApiError(HttpStatus.NotFound, "User not found");
  }

  // Verify OTP
  if (!user.otp || !user.otpExpiry) {
    throw new ApiError(
      HttpStatus.BadRequest,
      "No OTP found. Please request a new one.",
      { code: ErrorCode.OTP_NOT_FOUND },
    );
  }

  if (!user.password) {
    throw new ApiError(
      HttpStatus.Forbidden,
      `This account was registered with google. Please log in using google or set a password to enable password login.`,
      { code: ErrorCode.GOOGLE_ACCOUNT },
    );
  }
  if (user.otpExpiry < new Date()) {
    throw new ApiError(
      HttpStatus.BadRequest,
      "OTP expired. Please try again.",
      {
        code: ErrorCode.OTP_EXPIRED,
      },
    );
  }
  const otpPurpose = await redis.get(`otpPurpose:${user._id}`);
  if (otpPurpose !== "edit-password") {
    throw new ApiError(
      HttpStatus.BadRequest,
      otpPurpose
        ? `This OTP was requested for "${otpPurpose}", not a password change. Please request a new one.`
        : "No OTP found. Please request a new one.",
      { code: ErrorCode.OTP_NOT_FOUND },
    );
  }
  // Same-password no-op guard: comparing the new password against the stored
  // hash directly lets the backend detect "new password == current password"
  // without depending on the client to send the current password. Runs before
  // the OTP is consumed, so a corrected attempt can reuse the same OTP.
  if (await user.isPasswordCorrect(newPassword)) {
    throw new ApiError(
      HttpStatus.BadRequest,
      "New password must be different from the current password",
    );
  }
  const isVerified = await verifyOtp(otp, user.otp);
  if (!isVerified) {
    throw new ApiError(HttpStatus.BadRequest, "Invalid OTP. Please try again.");
  }

  // Update password
  user.password = newPassword;
  user.otp = undefined;
  user.otpExpiry = undefined;
  await user.save();
  await redis.del(`otpPurpose:${user._id}`);

  const { accessToken, refreshToken } = await user.generateAuthTokens();
  return { accessToken, refreshToken, user };
};

const checkPasswordService = async ({
  currentPassword,
  userId,
}: CheckPasswordRequest & { userId: Types.ObjectId }): Promise<boolean> => {
  const user = await User.findById(userId);
  if (!user) {
    throw new ApiError(HttpStatus.NotFound, "User not found");
  }

  const isCorrect = await user.isPasswordCorrect(currentPassword);
  if (!isCorrect) {
    // 400, NOT 401: the client's axios interceptor treats any 401 that is
    // not a token failure as an expired session — it toasts "session
    // expired" and hard-redirects to /login. A wrong current password is a
    // form-input failure, so it must stay a normal 400 the modal can show.
    throw new ApiError(
      HttpStatus.BadRequest,
      "Current password is incorrect",
    );
  }

  return true;
};

const changeEmailService = async ({
  newEmail,
  otp,
  userId,
}: ChangeEmailRequest & { userId: Types.ObjectId }): Promise<{
  accessToken: string;
  refreshToken: string;
  user: UserI;
}> => {
  const user = await User.findById(userId);
  if (!user) {
    throw new ApiError(HttpStatus.NotFound, "User not found");
  }
  const emailToBeVerified = await redis.get(`email:${user._id}`);

  if (!emailToBeVerified) {
    throw new ApiError(
      HttpStatus.BadRequest,
      "Email change request expired or not found.",
      { code: ErrorCode.OTP_NOT_FOUND },
    );
  }

  if (newEmail.toLowerCase() !== emailToBeVerified.toLowerCase()) {
    throw new ApiError(
      HttpStatus.BadRequest,
      "The email does not match the pending email change request.",
    );
  }
  // Verify OTP
  if (!user.otp || !user.otpExpiry) {
    throw new ApiError(
      HttpStatus.BadRequest,
      "No email change request found. Please request a new one.",
      { code: ErrorCode.OTP_NOT_FOUND },
    );
  }
  if (user.otpExpiry < new Date()) {
    throw new ApiError(
      HttpStatus.BadRequest,
      "OTP expired. Please try again.",
      {
        code: ErrorCode.OTP_EXPIRED,
      },
    );
  }
  const otpPurpose = await redis.get(`otpPurpose:${user._id}`);
  if (otpPurpose !== "change-email") {
    throw new ApiError(
      HttpStatus.BadRequest,
      otpPurpose
        ? `This OTP was requested for "${otpPurpose}", not an email change. Please request a new one.`
        : "No OTP found. Please request a new one.",
      { code: ErrorCode.OTP_NOT_FOUND },
    );
  }
  const isVerified = await verifyOtp(otp, user.otp);
  if (!isVerified) {
    throw new ApiError(HttpStatus.BadRequest, "Invalid OTP. Please try again.");
  }

  // Check if new email is already taken by another user
  const existingEmailUser = await User.findOne({ email: newEmail });
  if (
    existingEmailUser &&
    existingEmailUser._id.toString() !== user._id.toString()
  ) {
    throw new ApiError(
      HttpStatus.Conflict,
      "Email already taken by another account",
    );
  }

  // Update email
  user.email = newEmail;
  user.isEmailVerified = true;
  user.otp = undefined;
  user.otpExpiry = undefined;
  await user.save();
  // Commit hygiene: the pending change is consumed, so both Redis bindings
  // go — the purpose tag and the pending-email pointer (which otherwise
  // dangles until its 10-minute TTL).
  await redis.del(`otpPurpose:${user._id}`);
  await redis.del(`email:${user._id}`);

  const { accessToken, refreshToken } = await user.generateAuthTokens();
  return { accessToken, refreshToken, user };
};

export {
  generateRefreshToken,
  generateAccessToken,
  registerService,
  loginService,
  setPasswordService,
  verifyEmailService,
  refreshAccessTokenService,
  changePasswordService,
  checkPasswordService,
  changeEmailService,
};
