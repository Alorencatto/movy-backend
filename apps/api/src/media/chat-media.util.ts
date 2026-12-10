import { HttpStatus } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import mediaInfoFactory from 'mediainfo.js';
import { AppException } from '../common/errors/app.exception';

export const chatContentTypes = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/mpeg': 'mp3',
} as const;

export type ChatContentType = keyof typeof chatContentTypes;

export function mediaKind(mimeType: string): 'IMAGE' | 'VIDEO' | 'AUDIO' {
  if (mimeType.startsWith('image/')) return 'IMAGE';
  if (mimeType.startsWith('audio/')) return 'AUDIO';
  return 'VIDEO';
}

export function chatUploadLimit(contentType: string): number {
  return (mediaKind(contentType) === 'VIDEO' ? 50 : 10) * 1024 * 1024;
}

export function isChatContentType(contentType: string): contentType is ChatContentType {
  return Object.hasOwn(chatContentTypes, contentType);
}

const aacSampleRates = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
];

// MediaInfo can leave Duration unset for raw ADTS. Count samples in each complete frame.
function adtsDuration(bytes: Buffer): number | undefined {
  let offset = 0;
  let duration = 0;
  while (offset + 7 <= bytes.length) {
    if (bytes[offset] !== 0xff || (bytes[offset + 1] & 0xf6) !== 0xf0) return undefined;
    const sampleRate = aacSampleRates[(bytes[offset + 2] & 0x3c) >> 2];
    const frameLength =
      ((bytes[offset + 3] & 3) << 11) | (bytes[offset + 4] << 3) | (bytes[offset + 5] >> 5);
    const headerLength = bytes[offset + 1] & 1 ? 7 : 9;
    if (!sampleRate || frameLength <= headerLength || offset + frameLength > bytes.length) {
      return undefined;
    }
    const rawDataBlocks = (bytes[offset + 6] & 3) + 1;
    duration += (1024 * rawDataBlocks) / sampleRate;
    offset += frameLength;
  }
  return offset === bytes.length ? duration : undefined;
}

export async function inspectChatMedia(contentType: ChatContentType, bytes: Buffer) {
  const mediaInfo = await mediaInfoFactory({
    format: 'object',
    locateFile: () => require.resolve('mediainfo.js/MediaInfoModule.wasm'),
  });
  try {
    const result = await mediaInfo.analyzeData(bytes.length, (size, offset) =>
      bytes.subarray(offset, offset + size),
    );
    const tracks = result.media?.track ?? [];
    const general = tracks.find((track) => track['@type'] === 'General');
    const kind = mediaKind(contentType);
    const image = tracks.find((track) => track['@type'] === 'Image');
    const video = tracks.find((track) => track['@type'] === 'Video');
    const audio = tracks.find((track) => track['@type'] === 'Audio');
    const format = general?.Format ?? '';
    const header = bytes.subarray(4, 32).toString('ascii');
    const formats: Record<ChatContentType, boolean> = {
      'image/jpeg': format === 'JPEG',
      'image/png': format === 'PNG',
      'image/webp': format.toLowerCase() === 'webp',
      'image/heic': header.startsWith('ftyp') && /heic|heix|hevc|hevx/.test(header),
      'video/mp4': format === 'MPEG-4' && !header.startsWith('ftypqt  '),
      'video/quicktime': format === 'MPEG-4' && header.startsWith('ftypqt  '),
      'audio/mp4': format === 'MPEG-4',
      'audio/aac': audio?.Format === 'AAC' && format === 'ADTS',
      'audio/mpeg': audio?.Format === 'MPEG Audio',
    };

    const dimensions = kind === 'IMAGE' && contentType !== 'image/heic' ? image : (video ?? image);
    const duration =
      contentType === 'audio/aac'
        ? adtsDuration(bytes)
        : (general?.Duration ?? video?.Duration ?? audio?.Duration);
    const valid =
      formats[contentType] &&
      (kind === 'IMAGE'
        ? Boolean(dimensions)
        : kind === 'AUDIO'
          ? Boolean(audio && !video)
          : Boolean(video));
    if (!valid || (kind !== 'AUDIO' && (!dimensions?.Width || !dimensions.Height))) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Invalid chat media content.',
      );
    }

    if (kind !== 'IMAGE' && (!duration || duration > (kind === 'AUDIO' ? 180 : 60))) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Invalid chat media duration.',
      );
    }

    return {
      durationSeconds: kind === 'IMAGE' ? null : Math.ceil(duration!),
      width: dimensions?.Width ?? null,
      height: dimensions?.Height ?? null,
    };
  } finally {
    mediaInfo.close();
  }
}
