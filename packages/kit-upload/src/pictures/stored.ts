// The pictures already stored, treated as the new ones are: those that came before the treatment, those the version before stored
// after a return to it, and all of them when the treatment gets better.
import { originalOf, type PictureLimits, type TreatedImage } from "./source.ts";

/** How a picture is treated: `treatLogo` or `treatPortrait`. */
export type Treatment = (bytes: Uint8Array, limits?: PictureLimits) => Promise<TreatedImage>;

/** What a store keeps of a picture. */
export interface TreatedPicture {
  /** What the screens show. */
  treated: TreatedImage;
  /** What was sent, to be treated again when the treatment changes. */
  original: Uint8Array;
}

export interface PictureSource {
  /** What was sent; what is shown, while nothing else is known of it. */
  bytes: Uint8Array;
  /** Whether `bytes` is the original already kept, and not a picture nobody treated yet. */
  isOriginal: boolean;
  storedAt: Date;
}

export interface TreatablePictures {
  /** Whose picture was not treated by `revision` or a later one. */
  untreated(revision: number): Promise<string[]>;
  source(id: string): Promise<PictureSource | null>;
  /** Writes nothing, answering false, when another picture took its place since `storedAt`. */
  replace(id: string, picture: TreatedPicture, storedAt: Date, at: Date): Promise<boolean>;
}

export async function treatPicture(
  bytes: Uint8Array,
  treat: Treatment,
  limits?: PictureLimits,
): Promise<TreatedPicture> {
  const treated = await treat(bytes, limits);
  return { treated, original: (await originalOf(bytes, limits)).bytes };
}

export interface StoredTreatmentOptions {
  onFailed: (id: string, error: unknown) => void;
  /** Once true, the rest is left for the next time. */
  isStopping?: () => boolean;
}

/** Treats what is still to be treated, one at a time, and answers how many changed. One that fails stays as it is. */
export async function treatStored(
  pictures: TreatablePictures,
  treat: Treatment,
  revision: number,
  options: StoredTreatmentOptions & { now: () => Date },
): Promise<number> {
  let count = 0;
  for (const id of await pictures.untreated(revision)) {
    if (options.isStopping?.()) break;
    try {
      const source = await pictures.source(id);
      if (!source) continue;
      const { bytes, isOriginal } = source;
      // The original is kept as it is: written again at each better treatment, it would fade.
      const picture = isOriginal
        ? { treated: await treat(bytes), original: bytes }
        : await treatPicture(bytes, treat);
      if (await pictures.replace(id, picture, source.storedAt, options.now())) count += 1;
    } catch (error) {
      options.onFailed(id, error);
    }
  }
  return count;
}
