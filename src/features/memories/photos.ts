import { Directory, File, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { type ImageSource } from "expo-image";
import { newClientId } from "@/features/messages/provider";
import { MemoryError, type Photo } from "./model";

const directory = () => new Directory(Paths.document, "unsaid-memory-photos");
export function photoSource(photo: Photo): ImageSource | number {
  if (photo.file === "blossoms-couple.png")
    return require("@/assets/memories/blossoms-couple.png");
  return { uri: new File(directory(), photo.file).uri };
}
export async function importPhotos(
  assets: ImagePicker.ImagePickerAsset[],
): Promise<Photo[]> {
  const dir = directory();
  dir.create({ idempotent: true, intermediates: true });
  const copied: File[] = [];
  try {
    const photos: Photo[] = [];
    for (const asset of assets) {
      const id = newClientId();
      const extension =
        asset.fileName?.match(/\.(jpe?g|png|heic|heif|webp|gif|avif)$/i)?.[0] ??
        ".jpg";
      const file = `${id}${extension.toLowerCase()}`;
      const destination = new File(dir, file);
      copied.push(destination);
      await new File(asset.uri).copy(destination);
      photos.push({ id, file, width: asset.width, height: asset.height });
    }
    return photos;
  } catch (e) {
    // Only our copies are removed. The selected originals remain in the library.
    for (const file of copied) {
      try {
        if (file.exists) file.delete();
      } catch {}
    }
    throw e;
  }
}
export function removePhotos(photos: Photo[]) {
  for (const photo of photos) {
    if (photo.file === "blossoms-couple.png") continue;
    try {
      const file = new File(directory(), photo.file);
      if (file.exists) file.delete();
    } catch {
      /* A failed cleanup must not undo a saved memory. */
    }
  }
}
export async function choosePhotos() {
  try {
    // Modern system pickers grant access only to the images selected by the owner.
    return await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      allowsEditing: false,
      orderedSelection: true,
      selectionLimit: 0,
      quality: 1,
    });
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : "";
    if (/permission|unauthori[sz]ed|access.*denied/i.test(code))
      throw new MemoryError(
        "permission",
        "L’accès aux photos est désactivé sur ton téléphone.",
      );
    throw error;
  }
}
export const pendingPhotos = () => ImagePicker.getPendingResultAsync();
