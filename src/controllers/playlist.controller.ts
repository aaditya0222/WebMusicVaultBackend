import Playlist from "../models/playlist.model";
import User from "../models/user.model";
import asyncHandler from "express-async-handler";
import { Request, Response } from "express";
import ApiError from "../utils/ApiError";
import ApiResponse from "../utils/ApiResponse";
import { PipelineStage, Types } from "mongoose";
import { MongoServerError } from "mongodb";
import { HttpStatus } from "../utils/HttpStatus";
import Song from "../models/song.model";
import { createPlaylistSchemaType } from "../schemas/playlist.schema";
import { env } from "../config/env";
import {
  getPlaylistBatchLimit,
  getPlaylistCountLimit,
  getPlaylistSongLimit,
} from "../config/playlistLimits";
import { toClientSong } from "../utils/songResponse";

const createPlaylist = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { name, status, description } = req.body as createPlaylistSchemaType;
    // Enforce per-user playlist limit
    const playlistCountLimit = getPlaylistCountLimit(req.user._id.toString());
    // Default (liked-songs) playlists are created automatically, so they don't
    // count against the cap — this matches the counter the UI shows.
    const playlistCount = await Playlist.countDocuments({
      owner: req.user.id,
      isDefault: { $ne: true },
    });
    if (playlistCount >= playlistCountLimit) {
      throw new ApiError(
        HttpStatus.BadRequest,
        `You can create up to ${playlistCountLimit} playlists. Delete one to add another.`,
      );
    }
    const existingPlaylist = await Playlist.findOne({
      name,
      owner: req.user.id,
    });
    if (existingPlaylist) {
      throw new ApiError(
        HttpStatus.Conflict,
        `You already have a playlist named '${name}'`,
      );
    }
    let playlist;
    try {
      playlist = await Playlist.create({
        name,
        status,
        description,
        owner: req.user.id,
      });
    } catch (error) {
      if (!(error instanceof MongoServerError && error.code === 11000)) {
        throw error;
      }
      throw new ApiError(
        HttpStatus.Conflict,
        `You already have a playlist named '${name}'`,
      );
    }
    const playlistData = playlist.toObject();
    res.status(HttpStatus.Created).json(
      new ApiResponse(HttpStatus.Created, "Playlist created successfully", {
        _id: playlistData._id,
        name: playlistData.name,
        status: playlistData.status,
        description: playlistData.description,
        songs: playlistData.songs.length,
        // The card renders owner.username; returning only the ObjectId left it
        // blank until the next full playlist fetch.
        owner: {
          _id: req.user._id,
          username: req.user.username,
        },
        isDefault: playlistData.isDefault,
      }),
    );
  },
);
const getPlaylists = asyncHandler(async (req, res) => {
  const userId = req.user?.id ? new Types.ObjectId(req.user.id) : null;
  const ownerId = new Types.ObjectId(env.OWNER_MONGOOSE_ID);

  const userLikePipeline: PipelineStage[] = userId
    ? [
        {
          $unionWith: {
            coll: "likes",
            pipeline: [
              { $match: { likedBy: userId } },
              { $group: { _id: "$likedBy", songs: { $count: {} } } },
              {
                $addFields: {
                  name: "Favourite Songs",
                  description: "This playlist contains your favourite songs",
                  status: "private",
                  isDefault: true,
                  owner: userId,
                },
              },
              {
                $lookup: {
                  from: "users",
                  localField: "owner",
                  foreignField: "_id",
                  as: "owner",
                  pipeline: [{ $project: { username: 1 } }],
                },
              },
              { $unwind: { path: "$owner", preserveNullAndEmptyArrays: true } },
            ],
          },
        },
      ]
    : [];

  const ownerLIkePipeline: PipelineStage = {
    $unionWith: {
      coll: "likes",
      pipeline: [
        { $match: { likedBy: ownerId } },
        { $group: { _id: "$likedBy", songs: { $count: {} } } },
        {
          $addFields: {
            name: "Owner's Favourite Songs",
            description: "This playlist contains owner's favourite songs",
            status: "public",
            isDefault: true,
            owner: ownerId,
          },
        },
        {
          $lookup: {
            from: "users",
            localField: "owner",
            foreignField: "_id",
            as: "owner",
            pipeline: [{ $project: { username: 1 } }],
          },
        },
        { $unwind: { path: "$owner", preserveNullAndEmptyArrays: true } },
      ],
    },
  };

  const playlists = await Playlist.aggregate([
    {
      $match: { owner: userId || { $exists: false } }, // Match nothing personal if guest
    },
    {
      $addFields: { songs: { $size: "$songs" } },
    },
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
      $unwind: { path: "$owner", preserveNullAndEmptyArrays: true },
    },
    ...userLikePipeline,
    ownerLIkePipeline,
    {
      $group: {
        _id: null,
        defaultPlaylists: {
          $push: {
            $cond: [{ $eq: ["$isDefault", true] }, "$$ROOT", "$$REMOVE"],
          },
        },
        personalPlaylists: {
          $push: {
            $cond: [{ $eq: ["$isDefault", false] }, "$$ROOT", "$$REMOVE"],
          },
        },
      },
    },
    { $project: { _id: 0 } },
  ]);

  const result = playlists[0] || {
    defaultPlaylists: [],
    personalPlaylists: [],
  };

  // Remove duplicate owner playlist if the current user is the owner
  if (userId && userId.equals(ownerId) && result.defaultPlaylists.length > 0) {
    result.defaultPlaylists.pop();
  }

  // Strip fields the playlist list never renders (__v, timestamps, raw songs
  // array, the populated owner's other columns).
  type PlaylistSummary = {
    _id: unknown;
    name: string;
    description?: string;
    status: "private" | "public";
    songs: number;
    isDefault?: boolean;
    owner?: { username?: string };
  };
  const slimPlaylist = (playlist: PlaylistSummary) => ({
    _id: playlist._id,
    name: playlist.name,
    description: playlist.description,
    status: playlist.status,
    songs: playlist.songs,
    isDefault: Boolean(playlist.isDefault),
    owner: { username: playlist.owner?.username ?? "Unknown" },
  });

  result.defaultPlaylists = result.defaultPlaylists.map(slimPlaylist);
  result.personalPlaylists = result.personalPlaylists.map(slimPlaylist);

  res
    .status(HttpStatus.OK)
    .json(
      new ApiResponse(HttpStatus.OK, "Playlists fetched successfully", result),
    );
});

const addSongs = asyncHandler(async (req, res) => {
  const { songIds } = req.body;
  const { playlistId } = req.params;
  const playlist = await Playlist.findById(playlistId);
  if (!playlist) {
    throw new ApiError(HttpStatus.NotFound, "Invalid Playlist");
  }
  if (!playlist.owner.equals(req.user._id)) {
    throw new ApiError(
      HttpStatus.Forbidden,
      "This playlist doesn't belongs to current user",
    );
  }
  // Owner may add 25 at once, everyone else 10 (matches the UI selection cap).
  const batchLimit = getPlaylistBatchLimit(req.user._id.toString());
  if (songIds.length > batchLimit) {
    throw new ApiError(
      HttpStatus.BadRequest,
      `You can add up to ${batchLimit} songs at a time`,
    );
  }
  type skippedSongT = {
    title?: string;
    artist?: string;
    id: Types.ObjectId;
    message: string;
  };
  type addedSongT = {
    title: string;
    artist?: string;
    id: Types.ObjectId;
  };
  const skippedSongs: skippedSongT[] = [];
  const addedSongs: addedSongT[] = [];
  // Owner-curated playlists may hold more songs than regular user playlists.
  const songLimit = getPlaylistSongLimit(playlist.owner.toString());

  // Batch existence check: one query for the whole request instead of a
  // sequential findById per id (DoS vector: was 1 query per array element).
  // Map-back preserves the per-request order of the responses below.
  const songDocs = await Song.find(
    { _id: { $in: songIds } },
    { title: 1, artist: 1 },
  );
  const songById = new Map(songDocs.map((song) => [song._id.toString(), song]));

  for (const songId of songIds) {
    const song = songById.get(songId.toString());
    if (!song) {
      skippedSongs.push({
        id: songId,
        message: "Invalid song",
      });
      continue;
    }
    if (playlist.songs.includes(song._id)) {
      skippedSongs.push({
        title: song.title,
        artist: song.artist,
        id: song._id,
        message: "Already in this playlist",
      });
      continue;
    }
    // Enforce per-playlist song limit
    if (playlist.songs.length >= songLimit) {
      skippedSongs.push({
        title: song.title,
        id: song._id,
        message: `A playlist can hold up to ${songLimit} songs`,
      });
      continue;
    }
    playlist.songs.push(songId);
    addedSongs.push({
      id: song._id,
      title: song.title,
      artist: song.artist,
    });
  }
  await playlist.save();
  res.status(HttpStatus.OK).json(
    new ApiResponse(HttpStatus.OK, "Successfully added song to the playlist", {
      // The picker only needs the name for its header; the per-song lists let
      // the bulk UI tell the user exactly what went in and what was skipped.
      playlist: {
        _id: playlist._id,
        name: playlist.name,
        songs: playlist.songs.length,
      },
      added: addedSongs,
      skipped: skippedSongs,
    }),
  );
});
const removeSongs = asyncHandler(async (req, res) => {
  const { songIds } = req.body;
  const { playlistId } = req.params;
  const playlist = await Playlist.findById(playlistId);
  if (!playlist) {
    throw new ApiError(HttpStatus.NotFound, "Invalid Playlist");
  }
  if (!playlist.owner.equals(req.user._id)) {
    throw new ApiError(
      HttpStatus.Forbidden,
      "This playlist doesn't belongs to current user",
    );
  }

  let removed = 0;
  for (const songId of songIds) {
    const index = playlist.songs.findIndex((song) => song.equals(songId));
    if (index === -1) continue;
    playlist.songs.splice(index, 1);
    removed++;
  }

  if (removed > 0) {
    await playlist.save();
  }

  res.status(HttpStatus.OK).json(
    new ApiResponse(
      HttpStatus.OK,
      "Successfully removed song from the playlist",

      { removed },
    ),
  );
});
const updatePlaylist = asyncHandler(async (req, res) => {
  const { playlistId } = req.params;
  const { name, description, status } = req.body;

  const playlist = await Playlist.findById(playlistId);
  if (!playlist) {
    throw new ApiError(HttpStatus.NotFound, "Invalid Playlist");
  }
  if (!playlist.owner.equals(req.user._id)) {
    throw new ApiError(
      HttpStatus.Forbidden,
      "This playlist doesn't belongs to current user",
    );
  }
  if (playlist.isDefault) {
    throw new ApiError(
      HttpStatus.BadRequest,
      "Default playlists cannot be edited",
    );
  }

  if (name && name !== playlist.name) {
    const duplicate = await Playlist.findOne({
      owner: req.user._id,
      name,
      _id: { $ne: playlistId },
    });
    if (duplicate) {
      throw new ApiError(
        HttpStatus.Conflict,
        `You already have a playlist named '${name}'`,
      );
    }
    playlist.name = name;
  }

  if (description !== undefined) {
    playlist.description = description;
  }
  if (status !== undefined) {
    playlist.status = status;
  }

  await playlist.save();
  const playlistData = playlist.toObject();
  res.status(HttpStatus.OK).json(
    new ApiResponse(HttpStatus.OK, "Playlist updated successfully", {
      _id: playlistData._id,
      name: playlistData.name,
      status: playlistData.status,
      description: playlistData.description,
      songs: playlistData.songs.length,
      isDefault: playlistData.isDefault,
    }),
  );
});
const getPlaylistSongs = asyncHandler(async (req, res) => {
  const { playlistId } = req.params;
  const { limit, cursor } = req.query;

  const parsedLimit = Number(limit) || 10;
  const userId = req.user?.id ? new Types.ObjectId(req.user.id) : null;

  const songsData = await Playlist.aggregate([
    {
      $match: {
        $expr: { $eq: ["$_id", { $toObjectId: playlistId }] },
        $or: [{ owner: userId }, { status: "public" }],
      },
    },
    {
      $lookup: {
        from: "songs",
        localField: "songs",
        foreignField: "_id",
        as: "songs",
        pipeline: [
          ...(cursor
            ? [
                {
                  $match: {
                    _id: { $gt: new Types.ObjectId(cursor as string) },
                  },
                },
              ]
            : []),

          { $sort: { _id: 1 } },

          { $limit: parsedLimit + 1 },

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
            $addFields: {
              isLiked: { $gt: [{ $size: "$likedDocs" }, 0] },
            },
          },
          {
            $project: {
              title: 1,
              duration: 1,
              artist: 1,
              publicId: 1,
              coverImageUrl: 1,
              isLiked: 1,
              palette: 1,
              playCount: 1,
            },
          },
        ],
      },
    },
  ]);

  if (!songsData.length) {
    throw new ApiError(HttpStatus.NotFound, "Invalid Playlist");
  }

  const playlist = songsData[0];
  const songs = playlist.songs;

  let hasMoreSongs = false;
  let nextCursor: string | undefined = undefined;

  if (songs.length > parsedLimit) {
    hasMoreSongs = true;
    songs.pop();
  }

  if (songs.length > 0) {
    nextCursor = songs[songs.length - 1]._id.toString();
  }

  res.status(HttpStatus.OK).json(
    new ApiResponse(HttpStatus.OK, "Playlist songs fetched successfully", {
      _id: playlist._id,
      name: playlist.name,
      description: playlist.description,
      status: playlist.status,
      isDefault: playlist.isDefault,
      songLimit: getPlaylistSongLimit(playlist.owner.toString()),
      // Only the owner can add/remove songs — used to hide those actions in
      // the UI instead of letting the request fail with a 403.
      canEdit: userId ? playlist.owner.equals(userId) : false,
      songs: songs.map(toClientSong),
      nextCursor,
      hasMoreSongs,
    }),
  );
});

const getPlaylistIds = asyncHandler(async (req, res): Promise<void> => {
  const { playlistId } = req.params;
  const userId = req.user?.id || null;

  // IDs only, never hydrated docs: same owner-or-public guard as the
  // hydrated route so a private playlist's song ids can't be enumerated.
  const playlist = await Playlist.findOne({
    _id: playlistId,
    $or: [{ owner: userId }, { status: "public" }],
  })
    .select("songs")
    .lean();

  if (!playlist) {
    throw new ApiError(HttpStatus.NotFound, "Invalid Playlist");
  }

  res.status(HttpStatus.OK).json(
    new ApiResponse(HttpStatus.OK, "Playlist song ids fetched successfully", {
      songIds: playlist.songs,
    }),
  );
});

const getMoreDefaultPlaylists = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const playlists = await Playlist.find({
      owner: new Types.ObjectId(env.OWNER_MONGOOSE_ID),
      status: "public",
    })
      .select("name songs owner isDefault")
      .lean();

    // Populate owner username
    const playlistsWithOwner = await Promise.all(
      playlists.map(async (p) => {
        const owner = await User.findById(p.owner).select("username").lean();
        return {
          _id: p._id,
          name: p.name,
          isDefault: Boolean(p.isDefault),
          owner: { username: owner ? owner.username : "Unknown" },
          songs: p.songs.length,
        };
      }),
    );

    res
      .status(HttpStatus.OK)
      .json(
        new ApiResponse(
          HttpStatus.OK,
          "Owner public playlists fetched successfully",
          playlistsWithOwner,
        ),
      );
  },
);

const deletePlaylist = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { playlistId } = req.params;

    const playlist = await Playlist.findById(playlistId);
    if (!playlist) {
      throw new ApiError(HttpStatus.NotFound, "Invalid Playlist");
    }
    if (!playlist.owner.equals(req.user._id)) {
      throw new ApiError(
        HttpStatus.Forbidden,
        "This playlist doesn't belongs to current user",
      );
    }
    if (playlist.isDefault) {
      throw new ApiError(
        HttpStatus.BadRequest,
        "Default playlists cannot be deleted",
      );
    }

    // Songs referenced by the playlist are independent user songs — they
    // are NOT deleted, the playlist just stops referencing them.
    await playlist.deleteOne();

    res
      .status(HttpStatus.OK)
      .json(
        new ApiResponse(HttpStatus.OK, "Playlist deleted successfully", null),
      );
  },
);

export {
  createPlaylist,
  addSongs,
  removeSongs,
  getPlaylistSongs,
  getPlaylistIds,
  getPlaylists,
  updatePlaylist,
  deletePlaylist,
  getMoreDefaultPlaylists,
};
