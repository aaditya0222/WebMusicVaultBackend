import ApiError from "../utils/ApiError";
import { HttpStatus } from "../utils/HttpStatus";
import { ErrorCode } from "../utils/ErrorCode";
import { UploadApiResponse } from "cloudinary";
import {
  deleteFile,
  getSongUrl,
  getSongsUrl,
  uploadFile,
} from "../config/cloudinary";
import Song from "../models/song.model";
import type { SongI } from "../models/song.model";
import { PipelineStage, SortOrder, Types } from "mongoose";
import { env } from "../config/env";
import {
  idType,
  updateSongRequest,
  uploadSongRequest,
} from "../schemas/song.schema";
import { MongoServerError } from "mongodb";

import { FilterQuery } from "mongoose";
import { Vibrant } from "node-vibrant/node";

// ── Extract palette from a cover image URL ────────────────────────
async function extractPalette(coverImageUrl: string | undefined) {
  if (!coverImageUrl) return undefined;
  try {
    const palette = await Vibrant.from(coverImageUrl).getPalette();
    return {
      vibrant: palette.Vibrant?.hex ?? null,
      muted: palette.Muted?.hex ?? null,
      darkVibrant: palette.DarkVibrant?.hex ?? null,
      lightVibrant: palette.LightVibrant?.hex ?? null,
    };
  } catch {
    return undefined;
  }
}

type nonUniqueSortBy = "playCount" | "duration" | "createdAt";
type uniqueSortBy = "title";
type sortByT = nonUniqueSortBy | uniqueSortBy | "relevance";
type cursorT =
  | {
      value: string | number | Date;
      _id?: string;
      playCount?: number;
    }
  | undefined;

interface getSongsOrSearchSongsServiceI {
  limit: number;
  sortBy: sortByT;
  sortOrder: "asc" | "desc";
  cursor: cursorT;
  query?: string;
  userId?: Types.ObjectId;
}
interface pinSongI {
  songId: Types.ObjectId;
  userId: Types.ObjectId;
  pin: boolean;
}

import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import Like from "../models/like.model";
import Playlist from "../models/playlist.model";
import User from "../models/user.model";

const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: env.NODE_ENV === "production" ? 10 : 200,
  message: {
    status: HttpStatus.TooManyRequests,
    message: "Too many uploads, please try again later",
    code: ErrorCode.RATE_LIMITED,
  },
  standardHeaders: true,
  legacyHeaders: false,

  keyGenerator: (req) => {
    const userId = (req.user as any)?._id?.toString();
    if (userId) return userId;

    return ipKeyGenerator(req.ip ?? "");
  },
});

const uploadSongService = async (
  body: uploadSongRequest,
  files: { song: Express.Multer.File; coverImage?: Express.Multer.File },
  userId: Types.ObjectId,
): Promise<{ song: SongI }> => {
  let songUploadResult: UploadApiResponse | undefined;
  let coverUploadResult: UploadApiResponse | undefined;

  if (
    files.coverImage &&
    files.coverImage.size > env.MAX_COVER_IMAGE_FILE_SIZE
  ) {
    throw new ApiError(
      HttpStatus.BadRequest,
      "Cover image file size exceeds the permitted limit",
    );
  }

  try {
    songUploadResult = await uploadFile({
      buffer: files.song.buffer,
      folder: "songs",
      resource_type: "video",
    });

    if (!songUploadResult || "error" in songUploadResult) {
      throw new Error("There was a problem while uploading song");
    }
    if (files.coverImage) {
      coverUploadResult = await uploadFile({
        buffer: files.coverImage.buffer,
        folder: "coverImages",
        resource_type: "image",
      });

      if (!coverUploadResult || "error" in coverUploadResult) {
        throw new Error("There was a problem while uploading cover image");
      }
    }

    const palette = await extractPalette(coverUploadResult?.secure_url);

    const song = await Song.create({
      title: body.title ?? files.song.originalname,
      duration: songUploadResult.duration,
      publicId: songUploadResult.public_id,
      fileUrl: getSongUrl(songUploadResult.public_id),
      coverImageUrl: coverUploadResult?.secure_url,
      coverImagePublicId: coverUploadResult?.public_id,
      artist: body.artist,
      owner: userId,
      palette,
    });

    return { song };
  } catch (error) {
    const cleanUp = async (
      publicId: string | undefined,
      resource_type: "image" | "video",
    ) => {
      if (!publicId) return;
      try {
        await deleteFile({ publicId, resource_type });
      } catch (cleanupError) {
        console.error(
          "Upload cleanup failed (orphaned Cloudinary asset) — original error kept:",
          cleanupError,
          { publicId },
        );
      }
    };
    await cleanUp(songUploadResult?.public_id, "video");
    await cleanUp(coverUploadResult?.public_id, "image");

    // Always log server-side: prod users got silence before, making upload
    // failures undebuggable. The error RESPONSE stays sanitized downstream.
    console.error(
      "Song upload failed:",
      error instanceof Error ? error.stack : error,
    );

    // An ApiError we threw deliberately (cover size, conflict, …) carries
    // its own status — re-throw as-is instead of flattening to 500.
    if (error instanceof ApiError) throw error;

    if (error instanceof MongoServerError && error.code === 11000) {
      throw new ApiError(HttpStatus.Conflict, "Song already exists");
    }

    throw new ApiError(
      HttpStatus.InternalServerError,
      "Unexpected error while uploading",
    );
  }
};
const deleteSongService = async (
  songId: idType,
  userId: Types.ObjectId,
  role: "admin" | "user",
): Promise<void> => {
  const song = await Song.findById(songId);

  if (!song) {
    throw new ApiError(HttpStatus.NotFound, "Song not found");
  }

  if (role !== "admin" && !song.owner?.equals(userId)) {
    throw new ApiError(
      HttpStatus.Forbidden,
      "You do not have permission to delete this song",
    );
  }

  await Promise.all([
    Song.findByIdAndDelete(songId),
    Like.deleteMany({ song: songId }), //delete song's instances from Like model to ensure consistency and transparency between different models of the app.
    Playlist.updateMany({ song: songId }, { $pull: { songs: songId } }),
    User.updateMany(
      { pinnedSongs: songId },
      { $pull: { pinnedSongs: songId } },
    ),
    deleteFile({ publicId: song.publicId, resource_type: "video" }),

    ...(song.coverImagePublicId
      ? [
          deleteFile({
            publicId: song.coverImagePublicId,
            resource_type: "image",
          }),
        ]
      : []),
  ]);
};

//*for non unique fields need to use the _id as secondary cusror for exactly getting the document

const createCursorQuery = ({
  cursor,
  sortBy,
  sortOrder,
}: {
  cursor: cursorT;
  sortBy: sortByT;
  sortOrder: SortOrder;
}): FilterQuery<SongI> => {
  if (cursor) {
    // NEW CODE - Convert string dates back to Date objects for proper comparison
    const cursorValue =
      sortBy === "createdAt" && typeof cursor.value === "string"
        ? new Date(cursor.value)
        : cursor.value;

    // The conversion above must never produce an Invalid Date — Mongo's
    // driver throws on it. Shape was already zod-checked; a STRING that
    // passes shape but isn't date-parsable is what lands here, so give the
    // poker a clean 400 instead of an unhandled 500.
    // JS Date GOTCHA — why this checks getTime() instead of relying on the
    // ternary: `new Date("zzz")` does NOT throw and does NOT return null.
    // It "succeeds", wrapping NaN in a live Date object (Invalid Date).
    // cursorValue therefore always LOOKS like a valid Date after conversion;
    // the only honest read-back is getTime() === NaN, checked here — one
    // line before the value would otherwise escape and blow up later inside
    // the Mongo driver (that driver-side throw = the unhandled 500).
    if (
      sortBy === "createdAt" &&
      cursorValue instanceof Date &&
      Number.isNaN(cursorValue.getTime())
    ) {
      throw new ApiError(HttpStatus.BadRequest, "Invalid cursor value");
    }

    if (sortOrder === "asc") {
      return sortBy === "title"
        ? {
            $or: [
              { title: { $gt: cursorValue } },
              {
                title: cursorValue,
                _id: { $gt: new Types.ObjectId(cursor._id) },
              },
            ],
          }
        : {
            $or: [
              {
                [sortBy]: { $gt: cursorValue },
              },
              {
                [sortBy]: cursorValue,
                _id: { $gt: new Types.ObjectId(cursor._id) },
              },
            ],
          };
    } else {
      return sortBy === "title"
        ? {
            $or: [
              { title: { $lt: cursorValue } },
              {
                title: cursorValue,
                _id: { $lt: new Types.ObjectId(cursor._id) },
              },
            ],
          }
        : {
            $or: [
              {
                [sortBy]: { $lt: cursorValue },
              },
              {
                [sortBy]: cursorValue,
                _id: { $lt: new Types.ObjectId(cursor._id) },
              },
            ],
          };
    }

    // OLD CODE - The problem: using cursor.value directly without converting string back to Date
    // MongoDB compares string "2025-01-15T10:30:00.000Z" lexicographically, not chronologically
    // This breaks pagination when using dates
    // if (sortOrder === "asc") {
    //   return sortBy === "title"
    //     ? { $or: [{ [sortBy]: { $gt: cursor.value } }] }
    //     : {
    //         $or: [
    //           { [sortBy]: { $gt: cursor.value } },
    //           { [sortBy]: cursor.value, _id: { $gt: new Types.ObjectId(cursor._id) } },
    //         ],
    //       };
    // }
  } else {
    return {};
  }
};

// ── Atlas Search ──────────────────────────────────────────────────
// Uses the Atlas Search index `songs_search_index` with multi fields:
//   - autocomplete (edgeGram): "dand" matches "Dandelions" (partial typing)
//   - fuzzy: "arijkt" matches "Arijit" (typo tolerance)
//   - wildcard: tiebreaker for edge cases
const buildAtlasSearchPipeline = ({
  query,
  limit,
  sortBy,
  sortOrder,
  cursor,
  cursorQuery,
  likePipeline,
  ownerPipeline,
}: {
  query: string;
  limit: number;
  sortBy: sortByT;
  sortOrder: "asc" | "desc";
  cursor: cursorT;
  cursorQuery: FilterQuery<SongI>;
  likePipeline: PipelineStage[];
  ownerPipeline: PipelineStage[];
}): PipelineStage[] => {
  // $search MUST be the first stage of the aggregation.
  const searchStage = {
    $search: {
      index: "songs_search_index",
      compound: {
        should: [
          // 1. Exact title match - highest priority (e.g. "Ishq" → "Ishq")
          {
            phrase: {
              query,
              path: "title",
              score: { boost: { value: 20 } },
            },
          },
          // 2. Autocomplete for partial typing (e.g. "dand" → "Dandelions")
          {
            autocomplete: {
              query,
              path: "title",
              score: { boost: { value: 10 } },
            },
          },
          {
            autocomplete: {
              query,
              path: "artist",
              score: { boost: { value: 8 } },
            },
          },
          // 3. Fuzzy for typos (e.g. "arijkt" → "arijit")
          {
            text: {
              query,
              path: "artist",
              fuzzy: { maxEdits: 1 },
              score: { boost: { value: 2 } },
            },
          },
          {
            text: {
              query,
              path: "title",
              fuzzy: { maxEdits: 1 },
              score: { boost: { value: 2 } },
            },
          },
          // 4. Wildcard as tiebreaker (boost 1)
          {
            wildcard: {
              query: `${query}*`,
              path: "artist",
              allowAnalyzedField: true,
              score: { boost: { value: 1 } },
            },
          },
          {
            wildcard: {
              query: `${query}*`,
              path: "title",
              allowAnalyzedField: true,
              score: { boost: { value: 1 } },
            },
          },
        ],
        minimumShouldMatch: 1,
      },
    },
  } as unknown as PipelineStage;

  // Expose the Atlas relevance score on each result.
  const scoreStage = {
    $addFields: { searchScore: { $meta: "searchScore" } },
  } as PipelineStage;

  if (sortBy === "relevance") {
    // Relevance cursor: score < last OR (score == last AND playCount < lastPC)
    // OR (score == last AND playCount == lastPC AND _id < lastId)
    const cursorMatch = cursor
      ? {
          $or: [
            { searchScore: { $lt: Number(cursor.value) } },
            {
              searchScore: Number(cursor.value),
              $or: [
                { playCount: { $lt: Number((cursor as any).playCount) } },
                {
                  playCount: Number((cursor as any).playCount),
                  _id: { $lt: new Types.ObjectId(cursor._id) },
                },
              ],
            },
          ],
        }
      : {};

    return [
      searchStage,
      scoreStage,
      // Only apply the cursor filter on paginated pages; the first page shows
      // every Atlas-ranked match (pinned songs are NOT excluded from search).
      ...(cursor ? [{ $match: cursorMatch }] : []),
      { $sort: { searchScore: -1, playCount: -1, _id: -1 } },
      { $limit: limit + 1 },
      ...likePipeline,
      ...ownerPipeline,
    ];
  }

  // Non-relevance sort: Atlas Search still narrows the candidates, then the
  // user-selected sortBy/sortOrder is applied on top of those matches.
  const sort: Record<string, 1 | -1> = {
    [sortBy]: sortOrder === "asc" ? 1 : -1,
    _id: sortOrder === "asc" ? 1 : -1,
  };

  return [
    searchStage,
    scoreStage,
    // Apply the cursor filter only when paginating (cursorQuery is {} otherwise).
    ...(cursorQuery && Object.keys(cursorQuery).length
      ? [{ $match: cursorQuery }]
      : []),
    { $sort: sort },
    { $limit: limit + 1 },
    ...likePipeline,
    ...ownerPipeline,
  ];
};

const getLikePipeline = (userId: Types.ObjectId): PipelineStage[] => {
  return [
    {
      $lookup: {
        from: "likes",
        let: { songId: "$_id" },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ["$song", "$$songId"] },
                  { $eq: ["$likedBy", userId] },
                ],
              },
            },
          },
        ],
        as: "likedDocs",
      },
    },
    {
      $addFields: { isLiked: { $gt: [{ $size: "$likedDocs" }, 0] } },
    },
    {
      $project: {
        likedDocs: 0,
      },
    },
  ];
};
const getOwnerPipeline = (): PipelineStage[] => {
  return [
    {
      $lookup: {
        from: "users",
        localField: "owner",
        foreignField: "_id",
        as: "owner",
        pipeline: [{ $project: { username: 1 } }],
      },
    },
    {
      $addFields: { owner: { $first: "$owner" } },
    },
  ];
};

const getSongsOrSearchSongsService = async ({
  sortBy,
  sortOrder,
  cursor,
  limit,
  query,
  userId,
}: getSongsOrSearchSongsServiceI): Promise<{
  songs: SongI[];
  nextCursor: cursorT;
  hasMoreSongs: boolean;
}> => {
  let songs;
  let hasMoreSongs = false;
  let nextCursor: cursorT;
  const isSearch = !!query;

  if (!isSearch && sortBy === "relevance") {
    sortBy = "createdAt";
  }
  const cursorQuery = createCursorQuery({ sortBy, sortOrder, cursor });
  const sort: Record<string, 1 | -1> = {
    //$sort requires 1 or -1 not the SortOrder type;
    [sortBy]: sortOrder === "asc" ? 1 : -1,
    _id: sortOrder === "asc" ? 1 : -1,
  };

  const createPipeline = (query: FilterQuery<SongI>): PipelineStage[] => {
    return [
      {
        $match: query,
      },
      {
        $sort: sort,
      },
      {
        $limit: limit + 1,
      },
    ];
  };

  const ownerPipeline = getOwnerPipeline();
  const likePipeline = userId ? getLikePipeline(userId) : [];

  const target = userId
    ? await User.findById(userId).select("pinnedSongs")
    : await User.findOne({ role: "admin" }).select("pinnedSongs");
  const pinnedSongIds = target?.pinnedSongs ?? [];
  const filterPipeline = createPipeline({
    ...cursorQuery,
    _id: { $nin: pinnedSongIds },
  });
  if (!isSearch) {
    songs = await Song.aggregate([
      ...filterPipeline,
      ...likePipeline,
      ...ownerPipeline,
    ]);
  } else {
    // ── ATLAS SEARCH ──────────────────────────────────────────────
    // $search (index: songs_search_index) with compound.should against
    // artist + title, fuzzy matching, and artist boosted by 3x. The Atlas
    // relevance score is exposed as `searchScore` on each result doc.
    songs = await Song.aggregate(
      buildAtlasSearchPipeline({
        query: query!,
        limit,
        sortBy,
        sortOrder,
        cursor,
        cursorQuery,
        likePipeline,
        ownerPipeline,
      }),
    );
  }

  if (songs.length > limit) {
    hasMoreSongs = true;
    songs.pop();
  }
  songs = getSongsUrl(songs);

  if (!hasMoreSongs || songs.length === 0) {
    nextCursor = undefined;
  } else {
    const lastSong: any = songs[songs.length - 1];

    if (sortBy === "relevance") {
      // Relevance cursor must carry score + playCount so the next page
      // resumes at the exact same ordering position.
      nextCursor = {
        value: lastSong.searchScore ?? 0,
        playCount: lastSong.playCount ?? 0,
        _id: lastSong._id.toString(),
      } as any;
    } else {
      // NEW CODE - Converts Date to ISO string for proper serialization
      const cursorValue =
        sortBy === "createdAt" && lastSong[sortBy] instanceof Date
          ? (lastSong[sortBy] as Date).toISOString()
          : lastSong[sortBy];

      nextCursor = {
        value: cursorValue,
        _id: lastSong._id.toString(),
      };
    }
  }

  // searchScore (from $meta: "searchScore") is intentionally kept on each
  // result doc so consumers can see the Atlas relevance ranking.

  return { songs, nextCursor, hasMoreSongs };
};

const getRandomSongService = async (
  count: number,
  userId?: Types.ObjectId,
): Promise<SongI[] | null> => {
  const likePipeline = userId ? getLikePipeline(userId) : [];

  const ownerPipeline = getOwnerPipeline();

  const randomSongArray = await Song.aggregate([
    { $sample: { size: count } },
    ...likePipeline,
    ...ownerPipeline,
  ]);

  if (!randomSongArray.length) {
    return null;
  }

  return getSongsUrl(randomSongArray);
};

const getSongByIdService = async (
  songId: string,
  userId?: Types.ObjectId,
): Promise<SongI | null> => {
  const likePipeline = userId ? getLikePipeline(userId) : [];

  const ownerPipeline: PipelineStage[] = [
    {
      $lookup: {
        from: "users",
        localField: "owner",
        foreignField: "_id",
        as: "owner",
        pipeline: [{ $project: { username: 1 } }],
      },
    },
    {
      $addFields: { owner: { $first: "$owner" } },
    },
  ];

  const songArray = await Song.aggregate([
    {
      $match: { _id: new Types.ObjectId(songId) },
    },
    ...likePipeline,
    ...ownerPipeline,
  ]);

  if (songArray.length === 0) return null;
  const song = songArray[0];
  song.fileUrl = getSongUrl(song.publicId);
  return song;
};

const updateSongFieldsService = async ({
  songId,
  userId,
  title,
  artist,
  coverImage,
  removeCoverImage,
}: updateSongRequest & {
  songId: string;
  userId: Types.ObjectId;
  coverImage?: Express.Multer.File;
}): Promise<SongI> => {
  const user = await User.findById(userId);
  const song = await Song.findById(songId);

  if (!song) {
    throw new ApiError(HttpStatus.NotFound, "Song with given id not found");
  }

  if (!user || (user.role !== "admin" && !song.owner.equals(user._id))) {
    throw new ApiError(
      HttpStatus.Forbidden,
      "You do not have permission to update this song",
    );
  }

  let coverUploadResult: UploadApiResponse | undefined;

  if (coverImage) {
    coverUploadResult = await uploadFile({
      buffer: coverImage.buffer,
      folder: "coverImages",
      resource_type: "image",
    });

    if (!coverUploadResult || "error" in coverUploadResult) {
      throw new Error("There was a problem while uploading cover image");
    }
  }
  const oldPublicId = song.coverImagePublicId;

  if (title) song.title = title;
  if (artist) song.artist = artist;
  if (coverUploadResult) {
    song.coverImagePublicId = coverUploadResult.public_id;
    song.coverImageUrl = coverUploadResult.secure_url;
    song.palette = await extractPalette(coverUploadResult.secure_url);
  } else if (removeCoverImage) {
    song.coverImagePublicId = undefined;
    song.coverImageUrl = undefined;
    song.palette = undefined;
  }

  await song.save();

  if ((coverUploadResult || removeCoverImage) && oldPublicId) {
    await deleteFile({
      publicId: oldPublicId,
      resource_type: "image",
    });
  }
  song.fileUrl = getSongUrl(song.publicId);
  return song;
};
const pinSongService = async ({
  songId,
  userId,
  pin,
}: pinSongI): Promise<string | void> => {
  if (!Types.ObjectId.isValid(songId.toString())) {
    throw new ApiError(HttpStatus.NotFound, "Song not found");
  }

  const user = await User.findById(userId).select("pinnedSongs");

  if (!user) {
    throw new ApiError(HttpStatus.NotFound, "User not found");
  }

  const alreadyPinned = user.pinnedSongs.some(
    (pinnedSongId) => pinnedSongId.toString() === songId.toString(),
  );

  if (pin) {
    if (alreadyPinned) return "This song is already pinned";

    if (user.pinnedSongs.length >= 3) {
      throw new ApiError(
        HttpStatus.BadRequest,
        "You can only pin up to 3 songs. Unpin one to add another.",
      );
    }

    const songExists = await Song.exists({ _id: songId });

    if (!songExists) {
      throw new ApiError(HttpStatus.NotFound, "Song not found");
    }

    await User.findByIdAndUpdate(userId, {
      $addToSet: {
        pinnedSongs: songId,
      },
    });

    return;
  }

  if (!alreadyPinned) return;

  await User.findByIdAndUpdate(userId, {
    $pull: {
      pinnedSongs: songId,
    },
  });
};
const getPinnedSongsService = async (
  userId?: Types.ObjectId,
): Promise<SongI[]> => {
  const target = userId
    ? await User.findById(userId).select("pinnedSongs")
    : await User.findOne({ role: "admin" }).select("pinnedSongs");
  const pinnedSongIds = target?.pinnedSongs ?? [];
  if (!pinnedSongIds.length) {
    return [];
  }

  const likePipeline = userId ? getLikePipeline(userId) : [];
  const ownerPipeline = getOwnerPipeline();

  const pinnedSongs = await Song.aggregate([
    { $match: { _id: { $in: pinnedSongIds } } },
    ...likePipeline,
    ...ownerPipeline,
  ]);

  const orderedPinnedSongs = pinnedSongIds
    .map((id) =>
      pinnedSongs.find((song) => song._id.toString() === id.toString()),
    )
    .filter((song): song is SongI => song !== undefined);
  // `song is SongI` is a TypeScript type predicate.
  // It tells TypeScript that if this callback returns `true`,
  // `song` is guaranteed to be a `SongI` (not `undefined`).

  return getSongsUrl(orderedPinnedSongs);
};

const getSongsByIdsService = async (
  songIds: string[],
  userId?: Types.ObjectId,
): Promise<SongI[]> => {
  const likePipeline = userId ? getLikePipeline(userId) : [];
  const ownerPipeline = getOwnerPipeline();

  const songsById = await Song.aggregate([
    { $match: { _id: { $in: songIds.map((id) => new Types.ObjectId(id)) } } },
    ...likePipeline,
    ...ownerPipeline,
  ]);

  const orderedSongs = songIds
    .map((id) => songsById.find((song) => song._id.toString() === id))
    .filter((song): song is SongI => song !== undefined);

  return getSongsUrl(orderedSongs);
};

const getAllSongIdsService = async (): Promise<string[]> => {
  const docs = await Song.find({}, { _id: 1 }).sort({ createdAt: -1 }).lean();
  return docs.map((doc) => doc._id.toString());
};
export {
  uploadSongService,
  getSongsOrSearchSongsService,
  deleteSongService,
  getRandomSongService,
  updateSongFieldsService,
  getSongByIdService,
  uploadLimiter,
  pinSongService,
  getPinnedSongsService,
  getSongsByIdsService,
  getAllSongIdsService,
};
