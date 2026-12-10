import { z } from "zod";
import { MAX_PLAYLIST_BATCH_SIZE } from "../config/playlistLimits";

const name = z
  .string()
  .trim()
  .min(3, "Playlist name must be greater than 2 characters")
  .max(30, "Playlist name must be less than or equal to 30 characters")
  .regex(
    /^[a-zA-Z0-9_ ]+$/,
    "Playlist name can only contain letters, numbers, underscores, and spaces",
  );

const description = z
  .string()
  .trim()
  .min(3, "Description must be greater than 2 letters")
  .max(100, "Description must be less than 100 letters")
  .optional();

const status = z.enum(["private", "public"]).default("private");

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid ObjectId");

const createPlaylistSchema = z.object({
  body: z.object({
    name,
    description,
    status,
  }),
});

const modifyPlaylistSongSchema = z.object({
  params: z.object({
    playlistId: objectId,
  }),
  body: z.object({
    // Input limit: the UI selects at most 25 songs per action. The playlist
    // size cap (50 / 200 by owner) is enforced in the controller.
    songIds: z.array(objectId).max(MAX_PLAYLIST_BATCH_SIZE),
  }),
});
const removePlaylistSongSchema = z.object({
  params: z.object({
    playlistId: objectId,
  }),
  body: z.object({
    songIds: z.array(objectId).max(MAX_PLAYLIST_BATCH_SIZE),
  }),
});
const getPlaylistSongsSchema = z.object({
  params: z.object({
    playlistId: objectId,
  }),
  query: z.object({
    limit: z.coerce
      .number()
      .int("Limit must be a whole number")
      .min(1)
      .max(25)
      .default(20),
    // Cursor is the last song's _id — must be hex before the controller
    // casts it into Types.ObjectId (throwing constructor → else 500s).
    cursor: z
      .string()
      .regex(/^[0-9a-fA-F]{24}$/, "Invalid cursor")
      .optional(),
  }),
});

const getPlaylistIdsSchema = z.object({
  params: z.object({
    playlistId: objectId,
  }),
});

const updatePlaylistSchema = z.object({
  params: z.object({
    playlistId: objectId,
  }),
  body: z.object({
    name: name.optional(),
    description: description.optional(),
    status: z.enum(["private", "public"]).optional(),
  }),
});

const deletePlaylistSchema = z.object({
  params: z.object({
    playlistId: objectId,
  }),
});

type createPlaylistSchemaType = z.infer<typeof createPlaylistSchema>["body"];
type updatePlaylistSchemaType = z.infer<typeof updatePlaylistSchema>["body"];
export {
  createPlaylistSchema,
  modifyPlaylistSongSchema,
  removePlaylistSongSchema,
  getPlaylistSongsSchema,
  getPlaylistIdsSchema,
  updatePlaylistSchema,
  deletePlaylistSchema,
  objectId,
  createPlaylistSchemaType,
  updatePlaylistSchemaType,
};
