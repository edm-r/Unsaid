import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Keyboard, View } from "react-native";
import {
  BackHeader,
  Button,
  Copy,
  Field,
  IconButton,
  Notice,
  Screen,
  Title,
} from "@/components/unsaid/ui";
import { Choice } from "@/features/messages/components";
import { newClientId } from "@/features/messages/provider";
import {
  goMemories,
  goMemory,
  MemoriesGate,
  memoryDialog,
  MemoryImage,
} from "./components";
import {
  draftChanged,
  hasMoment,
  makeDraft,
  memoryDate,
  type MemoryDraft,
} from "./model";
import { useMemories } from "./provider";

export function MemoryEditorScreen() {
  return (
    <MemoriesGate>
      <MemoryEditor />
    </MemoriesGate>
  );
}
function MemoryEditor() {
  const { draft, data, updateDraft, draftError } = useMemories();
  const { id, photos } = useLocalSearchParams<{
    id?: string;
    photos?: string;
  }>();
  const [invalid, setInvalid] = useState(false);
  const restored = useRef(false);
  const initialized = useRef(false);
  useEffect(() => {
    if (!draft && !initialized.current) {
      initialized.current = true;
      const original = id ? data!.memories.find((m) => m.id === id) : null;
      if (id && !original) {
        goMemories();
        return;
      }
      void updateDraft(
        makeDraft(original?.id ?? newClientId(), original ?? null),
      ).catch(() => undefined);
    } else if (draft && !restored.current) {
      initialized.current = true;
      restored.current = true;
      if (draft.pendingPhotos.length) memoryDialog("photo-confirm");
      else if (photos === "1") {
        router.setParams({ photos: "0" });
        memoryDialog("photo-intro");
      }
    }
  }, [draft, data, id, photos, updateDraft]);
  if (!draft) return null;
  const change = (patch: Partial<MemoryDraft>) => {
    setInvalid(false);
    void updateDraft({ ...draft, ...patch }).catch(() => undefined);
  };
  const back = () => {
    Keyboard.dismiss();
    if (draftChanged(draft)) memoryDialog("leave");
    else {
      void updateDraft(null).catch(() => undefined);
      if (draft.original) goMemory(draft.id);
      else goMemories();
    }
  };
  return (
    <Screen
      header={<BackHeader label="À vous deux" onBack={back} />}
      actions={
        <Button
          onPress={() => {
            Keyboard.dismiss();
            if (!hasMoment(draft)) {
              setInvalid(true);
              return;
            }
            memoryDialog("save");
          }}
        >
          {draft.original
            ? "Enregistrer les modifications"
            : "Ajouter à nos souvenirs"}
        </Button>
      }
    >
      {invalid && (
        <Notice error>
          Ajoute une photo, une date ou quelques mots pour garder ce moment.
        </Notice>
      )}
      <Title subtitle="Visible par vous deux.">{"Un moment\nà nous."}</Title>
      {!!draftError && (
        <>
          <Notice error>{draftError}</Notice>
          <Button
            neutral
            onPress={() => void updateDraft(draft).catch(() => undefined)}
          >
            Réessayer
          </Button>
        </>
      )}
      {draft.photos.map((photo, index) => (
        <View key={photo.id} style={{ gap: 8 }}>
          <MemoryImage photo={photo} height={152} />
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Copy variant="small" muted>
              {draft.photos.length === 1
                ? "1 photo sélectionnée"
                : `Photo ${index + 1} sur ${draft.photos.length}`}
            </Copy>
            <IconButton
              soft
              name="close"
              label={`Retirer la photo ${index + 1}`}
              onPress={() =>
                change({
                  photos: draft.photos.filter((p) => p.id !== photo.id),
                })
              }
            />
          </View>
        </View>
      ))}
      <Choice
        icon="photo"
        title="Choisir des photos"
        subtitle="La photo est facultative."
        onPress={() => {
          Keyboard.dismiss();
          memoryDialog("photo-intro");
        }}
      />
      <Field
        label="Titre · facultatif"
        testID="memory-title"
        value={draft.title}
        maxLength={200}
        onChangeText={(title) => change({ title })}
      />
      <Choice
        icon="calendar"
        title="Date du moment"
        subtitle={
          draft.date ? memoryDate(draft.date) : "Ajouter une date · facultatif"
        }
        onPress={() => {
          Keyboard.dismiss();
          memoryDialog("date");
        }}
      />
      <Field
        label="Quelques mots"
        testID="memory-body"
        value={draft.body}
        multiline
        maxLength={20_000}
        textAlignVertical="top"
        style={{ minHeight: 124 }}
        onChangeText={(body) => change({ body })}
      />
    </Screen>
  );
}
