import asyncHandler from "express-async-handler";
import { Request, Response } from "express";
import Song from "../models/song.model";
import Like from "../models/like.model";
import { HttpStatus } from "../utils/HttpStatus";
import ApiResponse from "../utils/ApiResponse";
import ApiError from "../utils/ApiError";
import { getSongsUrl } from "../config/cloudinary";
import { ErrorCode } from "../utils/ErrorCode";
import { Types } from "mongoose";
import { MongoServerError } from "mongodb";
import { env } from "../config/env";

const toggleSongLike = asyncHandler(async (req: Request, res: Response) => {
  const songId = req.params.id;
  const song = await Song.exists({ _id: songId });
  if (!song) {
    throw new ApiError(HttpStatus.NotFound, "Song not found");
  }
  const likeData = {
    song: songId,
    likedBy: req.user._id,
  };

  const deletedLike = await Like.findOneAndDelete(likeData);
  if (deletedLike) {
    res
      .status(200)
      .send(
        new ApiResponse(
          HttpStatus.OK,
          "Successfully removed song from favourites",
          false,
        ),
      );
    return;
  }

  // Double-tap race: both requests can pass the findOneAndDelete miss above
  // before either's insert lands, and the unique index stops the second with
  // E11000. That is NOT a failure — the desired end-state ("song is liked")
  // already holds — so we signal it as a structured duplicate the frontend
  // silently accepts, instead of a fake error or a fabricated success.
  try {
    await Like.create(likeData);
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000) {
      throw new ApiError(
        HttpStatus.Conflict,
        "Song already liked",
        { code: ErrorCode.DUPLICATE_REQUEST },
      );
    }
    throw error;
  }

  res
    .status(200)
    .send(
      new ApiResponse(
        HttpStatus.OK,
        "Successfully added song to favourites",
        true,
      ),
    );
});

const getLikedSongs = asyncHandler(async (req: Request, res: Response) => {
  const { userId } = req.params;
  const { limit, cursor } = req.query;
  const currentUserId = req.user?.id ? new Types.ObjectId(req.user.id) : null;
  const ownerId = new Types.ObjectId(env.OWNER_MONGOOSE_ID);
  const targetUserId = new Types.ObjectId(userId);
  const parsedLimit = Number(limit) || 10;
  let hasMoreSongs = false;
  let nextCursor: string | undefined;
  // Only allow fetching own likes or owner's likes (which are public)
  if (
    (!currentUserId || !targetUserId.equals(currentUserId)) &&
    !targetUserId.equals(ownerId)
  ) {
    // 403, not 401: the session is fine, this user just may not see these
    // likes. A 401 here would make the client log the visitor out.
    throw new ApiError(
      HttpStatus.Forbidden,
      "Not authorized to view this user's liked songs",
    );
  }

  const songs = await Like.aggregate([
    {
      $match: {
        likedBy: targetUserId,
        song: { $exists: true },
        ...(cursor ? { createdAt: { $lt: new Date(cursor as string) } } : {}),
      },
    },
    { $sort: { createdAt: -1 } },
    { $limit: parsedLimit + 1 },
    {
      $lookup: {
        from: "songs",
        localField: "song",
        foreignField: "_id",
        as: "song",
        pipeline: [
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
            $unwind: {
              path: "$owner",
              preserveNullAndEmptyArrays: true,
            },
          },
          {
            $lookup: {
              from: "likes",
              let: { songId: "$_id", currentUserId: currentUserId },
              //the mongodb will treat currentUserId as undefined if we directly use it there cuz there we are using moongodb operators and nested
              // pipelines specially so we have to let a variable for it.

              pipeline: [
                {
                  $match: {
                    $expr: {
                      $and: [
                        { $eq: ["$song", "$$songId"] },
                        { $eq: ["$likedBy", "$$currentUserId"] },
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
              title: 1,
              extension: 1,
              duration: 1,
              artist: 1,
              publicId: 1,
              coverImageUrl: 1,
              owner: 1,
              createdAt: 1,
              updatedAt: 1,
              playCount: 1,
              isLiked: 1,
              palette: 1,
            },
          },
        ],
      },
    },
    { $unwind: "$song" },
    {
      $addFields: {
        "song.createdAt": "$createdAt",
      },
    },
    { $replaceRoot: { newRoot: "$song" } },
  ]);
  if (songs.length > parsedLimit) {
    hasMoreSongs = true;
    songs.pop();
  }
  if (!hasMoreSongs || songs.length === 0) {
    nextCursor = undefined;
  } else {
    // Return the createdAt of the last like as the cursor
    nextCursor = songs[songs.length - 1].createdAt.toISOString();
  }
  const isOwnerFavourite = targetUserId.equals(ownerId);
  const data = {
    _id: userId,
    name: isOwnerFavourite ? "Owner's Favourite Songs" : "Favourite Songs",
    description: isOwnerFavourite
      ? "This playlist contains owner's favourite songs"
      : "This playlist contains your favourite songs",
    status: isOwnerFavourite ? "public" : "private",
    isDefault: true,
    songs: getSongsUrl(songs),
    nextCursor,
    hasMoreSongs,
  };

  res
    .status(HttpStatus.OK)
    .json(
      new ApiResponse(HttpStatus.OK, "Liked songs fetched successfully", data),
    );
});

const getLikedSongIds = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { userId } = req.params;
    const currentUserId = req.user?.id ? new Types.ObjectId(req.user.id) : null;
    const ownerId = new Types.ObjectId(env.OWNER_MONGOOSE_ID);
    const targetUserId = new Types.ObjectId(userId);

    if (
      (!currentUserId || !targetUserId.equals(currentUserId)) &&
      !targetUserId.equals(ownerId)
    ) {
      // 403 for the same reason as getLikedSongs above — not a dead session.
      throw new ApiError(
        HttpStatus.Forbidden,
        "Not authorized to view this user's liked songs",
      );
    }

    const likes = await Like.find({
      likedBy: targetUserId,
      song: { $exists: true },
    })
      .sort({ createdAt: -1 })
      .select("song")
      .lean();

    const songIds = likes.map((like) => like.song!.toString());

    res.status(HttpStatus.OK).json(
      new ApiResponse(HttpStatus.OK, "Liked song ids fetched successfully", {
        songIds,
      }),
    );
  },
);

export { toggleSongLike, getLikedSongs, getLikedSongIds };
