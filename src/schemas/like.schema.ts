import { z } from "zod";
import { objectId } from "./playlist.schema";
const likeSongSchema = z.object({
  params: z.object({
    id: objectId,
  }),
});

const getLikedSongsSchema = z.object({
  params: z.object({
    userId: objectId,
  }),
  query: z.object({
    limit: z.coerce.number().int("Limit must be a whole number").min(1).max(25).default(10),
    // Cursor is a like createdAt timestamp — must parse as a date before
    // the controller does `new Date(cursor)` (Invalid Date → driver 500s).
    cursor: z
      .string()
      .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid cursor")
      .optional(),
  }),
});

const getLikedSongIdsSchema = z.object({
  params: z.object({
    userId: objectId,
  }),
});

export { likeSongSchema, getLikedSongsSchema, getLikedSongIdsSchema };
