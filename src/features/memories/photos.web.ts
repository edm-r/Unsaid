import * as ImagePicker from "expo-image-picker";
import { newClientId } from "@/features/messages/provider";
import { type Photo } from "./model";
export const photoSource = (p: Photo) =>
  p.file === "blossoms-couple.png"
    ? require("@/assets/memories/blossoms-couple.png")
    : { uri: p.webData };
export async function importPhotos(
  assets: ImagePicker.ImagePickerAsset[],
): Promise<Photo[]> {
  return Promise.all(
    assets.map(async (asset) => {
      const blob = await (await fetch(asset.uri)).blob();
      const webData = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      const id = newClientId();
      return {
        id,
        file: `${id}.jpg`,
        width: asset.width,
        height: asset.height,
        webData,
      };
    }),
  );
}
export function removePhotos(_photos: Photo[]) {
  /* Data URLs are released with their stored references. */
}
export const choosePhotos = () =>
  ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsMultipleSelection: true,
    quality: 1,
  });
export const pendingPhotos = async () => null;
