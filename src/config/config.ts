import mongoose from "mongoose";
import Redis from "ioredis";
import { env } from "../config/env";

export const redis = new Redis(env.REDIS_URI);
redis.on("connect", () => {
  console.log("Redis connected successfully");
});
redis.on("error", (err) => {
  console.error("Redis connection Failed:", err);
});

const connectDb = async (): Promise<void> => {
  try {
    await mongoose.connect(env.MONGODB_URI);
    console.log("MongoDB connected successfully");
  } catch (error) {
    console.error("MongoDB connection failed:", error);
    throw error;
  }
};

export default connectDb;
