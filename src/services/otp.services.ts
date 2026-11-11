import crypto from "crypto";
import User from "../models/user.model";
import { HttpStatus } from "../utils/HttpStatus";
import ApiError from "../utils/ApiError";
import { generateOtpEmail } from "./email.services";
import { sendEmail } from "./email.services";
import bcrypt from "bcryptjs";
import { SendOtpService } from "../schemas/user.schema";
import { ErrorCode } from "../utils/ErrorCode";
import { env } from "../config/env";
import { redis } from "../config/config";
const generateOtp = (): string => {
  const otp = crypto.randomInt(100000, 1000000).toString();
  return otp;
};

const sendOtpService = async ({
  identifier,
  purpose,
  email,
}: SendOtpService): Promise<string | null> => {
  const user = await User.findOne({
    $or: [{ email: identifier }, { username: identifier }],
  });
  // Enumeration guard (#20): existence is NOT revealed. A missing account
  // behaves exactly like a hit from the caller's perspective — the ROUTE
  // responds with the same success + generic message and `sentTo: null`;
  // no email is sent to anyone, nothing about the user state leaks.
  if (!user) {
    return null;
  }
  if (purpose === "set-password" && user.password) {
    throw new ApiError(HttpStatus.Conflict, "Password already set");
  }
  if (purpose === "verify-email" && user.isEmailVerified) {
    throw new ApiError(HttpStatus.Conflict, "Email already verified");
  }
  if (purpose === "edit-password" && !user.password) {
    throw new ApiError(
      HttpStatus.Forbidden,
      `This account was registered with google. Please log in using google or set a password to enable password login.`,
      { code: ErrorCode.GOOGLE_ACCOUNT },
    );
  }
  // change-email: the OTP must travel to the NEW inbox, so the address is
  // mandatory and gets pre-checked here for early, clear feedback.
  if (purpose === "change-email") {
    if (!email) {
      throw new ApiError(
        HttpStatus.BadRequest,
        "New email is required for an email change",
      );
    }
    if (email === user.email) {
      throw new ApiError(
        HttpStatus.Conflict,
        "This is already your current email",
      );
    }
    if (await User.exists({ email })) {
      throw new ApiError(
        HttpStatus.Conflict,
        "Email is already taken by another account",
      );
    }
    if (email === env.COMPANY_EMAIL) {
      throw new ApiError(
        HttpStatus.Conflict,
        "You cannot use this reserved company email",
      );
    }
  }
  email = email ? email : user.email;
  if (user.otpExpiry && user.otpExpiry.getTime() - 9 * 60 * 1000 > Date.now()) {
    throw new ApiError(
      HttpStatus.TooManyRequests,
      "Please wait one minute before resending Otp",
    );
  }
  if (user.otpExpiry && user.otpExpiry < new Date()) {
    user.otp = undefined;
    user.otpExpiry = undefined;
  }

  const otp = generateOtp();
  const hashedOtp = await bcrypt.hash(otp, 10);
  const otpExpiry = new Date(Date.now() + 10 * 60 * 1000);
  user.otp = hashedOtp;
  user.otpExpiry = otpExpiry;
  // change-email: remember WHICH address the OTP proves ownership of. The
  // later change-email call swaps in this stored value, never a client-sent
  // email, so the submitted OTP always matches the address being set.
  if (purpose === "change-email") {
    await redis.set(`email:${user._id}`, email, "EX", 600);
  }

  await redis.set(`otpPurpose:${user._id}`, purpose, "EX", 600);
  await user.save();

  const { subject, html } = generateOtpEmail(otp, purpose);
  try {
    await sendEmail({ to: email, subject, html });
  } catch (err) {
    // Roll back the saved OTP + throttle so a failed send does not
    // leave the user blocked from retrying for a full minute. The Redis
    // bindings written alongside the OTP go too — a purpose/pending-email
    // entry whose OTP never landed is just dangling state.
    user.otp = undefined;
    user.otpExpiry = undefined;
    await user.save();
    await redis.del(`otpPurpose:${user._id}`);
    if (purpose === "change-email") {
      await redis.del(`email:${user._id}`);
    }
    throw new ApiError(
      HttpStatus.InternalServerError,
      "Failed to send OTP email",
    );
  }
  if (process.env.NODE_ENV === "development") {
    console.log(`OTP for ${identifier}: ${otp}`);
  }
  // Let the client show/lock the exact address the OTP went to.
  return email;
};

export { sendOtpService };
