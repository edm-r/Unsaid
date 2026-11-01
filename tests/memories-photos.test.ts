import { File } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import {
  importPhotos,
  photoSource,
  removePhotos,
  choosePhotos,
} from "@/features/memories/photos";

const mockCopy = jest.fn(),
  mockDelete = jest.fn();
jest.mock("expo-file-system", () => ({
  Paths: { document: "file:///container/Documents" },
  Directory: class {
    uri: string;
    constructor(parent: string, name: string) {
      this.uri = `${parent}/${name}`;
    }
    create() {}
  },
  File: class {
    uri: string;
    exists = true;
    constructor(parent: string | { uri: string }, name?: string) {
      this.uri = `${typeof parent === "string" ? parent : parent.uri}${name ? `/${name}` : ""}`;
    }
    copy(destination: File) {
      return mockCopy(this.uri, destination.uri);
    }
    delete() {
      mockDelete(this.uri);
    }
  },
}));
jest.mock("expo-image-picker", () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock("@/features/messages/provider", () => {
  let id = 0;
  return { newClientId: () => `local-${++id}` };
});
beforeEach(() => {
  mockCopy.mockReset().mockResolvedValue(undefined);
  mockDelete.mockReset();
});
it("copies only selected images into durable app storage and stores relative paths", async () => {
  const photos = await importPhotos([
    {
      uri: "file:///selected/original.png",
      fileName: "original.png",
      width: 10,
      height: 20,
    },
  ]);
  expect(mockCopy).toHaveBeenCalledWith(
    "file:///selected/original.png",
    expect.stringMatching(
      /^file:\/\/\/container\/Documents\/unsaid-memory-photos\/local-.*\.png$/,
    ),
  );
  expect(photos[0].file).not.toContain("/");
  expect(photoSource(photos[0])).toEqual({
    uri: expect.stringContaining(
      `/Documents/unsaid-memory-photos/${photos[0].file}`,
    ),
  });
});
it("rolls back app copies after partial failure without deleting library originals", async () => {
  mockCopy
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(Error("disk full"));
  await expect(
    importPhotos([
      { uri: "file:///selected/one.jpg", width: 10, height: 20 },
      { uri: "file:///selected/two.jpg", width: 10, height: 20 },
    ]),
  ).rejects.toThrow("disk full");
  expect(mockDelete).toHaveBeenCalledTimes(2);
  expect(
    mockDelete.mock.calls
      .flat()
      .every((uri) =>
        String(uri).startsWith(
          "file:///container/Documents/unsaid-memory-photos/",
        ),
      ),
  ).toBe(true);
});
it("does not delete bundled assets and only removes app-owned photo files", () => {
  removePhotos([
    { id: "fixture", file: "blossoms-couple.png", width: 10, height: 20 },
    { id: "own", file: "local-own.jpg", width: 10, height: 20 },
  ]);
  expect(mockDelete).toHaveBeenCalledTimes(1);
  expect(mockDelete).toHaveBeenCalledWith(
    "file:///container/Documents/unsaid-memory-photos/local-own.jpg",
  );
});
it("uses the native image-only picker and distinguishes permission failures from cancellation", async () => {
  jest
    .mocked(ImagePicker.launchImageLibraryAsync)
    .mockResolvedValueOnce({ canceled: true, assets: null });
  expect((await choosePhotos()).canceled).toBe(true);
  expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledWith(
    expect.objectContaining({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
    }),
  );
  jest
    .mocked(ImagePicker.launchImageLibraryAsync)
    .mockRejectedValueOnce({ code: "ERR_PERMISSION" });
  await expect(choosePhotos()).rejects.toMatchObject({ code: "permission" });
});
