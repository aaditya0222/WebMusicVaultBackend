import { Types } from "mongoose";
import { getSongUrl } from "../config/cloudinary";
import type { SongPalette } from "../models/song.model";

/**
 * The only song fields the frontend actually consumes.
 *
 * Anything else (publicId, coverImagePublicId, extension, owner, playCount,
 * timestamps, __v, searchScore) is intentionally stripped before the response
 * leaves the API. `publicId` is still read here because the signed `fileUrl`
 * is derived from it server-side, then the id itself is dropped.
 */
export interface ClientSong {
  _id: Types.ObjectId | string;
  title: string;
  duration: number;
  artist?: string;
  coverImageUrl?: string;
  fileUrl: string;
  isLiked: boolean;
  palette?: SongPalette;
}

type SongForClient = {
  _id: Types.ObjectId | string;
  title: string;
  duration: number;
  artist?: string;
  coverImageUrl?: string;
  publicId: string;
  isLiked?: boolean;
  palette?: SongPalette;
};

export const toClientSong = (song: SongForClient): ClientSong => {
  const {
    _id,
    title,
    duration,
    artist,
    coverImageUrl,
    publicId,
    isLiked,
    palette,
  } = song;

  return {
    _id,
    title,
    duration,
    artist,
    coverImageUrl,
    fileUrl: getSongUrl(publicId),
    // Guests get no isLiked field from the aggregation; expose a stable false
    // instead of an undefined the UI would have to guard everywhere.
    isLiked: isLiked ?? false,
    palette,
  };
};
