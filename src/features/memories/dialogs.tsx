import { router, useLocalSearchParams } from "expo-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Keyboard, View } from "react-native";
import {
  Button,
  Copy,
  Field,
  Icon,
  Notice,
  Sheet,
} from "@/components/unsaid/ui";
import { Calendar } from "@/features/messages/calendar";
import { Badge, Choice, Hint } from "@/features/messages/components";
import { useOnboarding } from "@/features/onboarding/provider";
import { useUnsaidTheme } from "@/theme";
import { goMemories, goMemory, MemoriesGate, MemoryImage } from "./components";
import {
  dateKey,
  dateValue,
  draftChanged,
  makeDraft,
  MemoryError,
  memoryTitle,
  type MemoriesData,
  type MemoryDraft,
  type Photo,
} from "./model";
import { choosePhotos, importPhotos } from "./photos";
import { useMemories } from "./provider";

import { releaseUnusedPhotos } from "./photo-lifecycle";

export function MemoryDialogScreen() {
  return (
    <MemoriesGate>
      <MemoryDialog />
    </MemoriesGate>
  );
}
function MemoryDialog() {
  const { kind, id } = useLocalSearchParams<{ kind: string; id?: string }>();
  const {
    data,
    draft,
    draftRef,
    updateDraft,
    flushDraft,
    service,
    adopt,
    detailDraft,
    setDetailDraft,
  } = useMemories();
  const { session } = useOnboarding();
  const { colors } = useUnsaidTheme();
  const m = data!.memories.find((m) => m.id === id);
  const [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false),
    [error, setError] = useState("");
  const operationRef = useRef(kind);
  const editPhotoRef = useRef(false);
  const running = useRef(false),
    started = useRef(false);
  const close = () => {
    if (router.canGoBack()) router.back();
    else goMemories();
  };
  const change = (next: string) => {
    setFailed(false);
    setError("");
    router.setParams({ kind: next });
  };
  const edit = async (photo = false) => {
    if (!m) return;
    editPhotoRef.current = photo;
    if (draft && draft.id !== m.id && draftChanged(draft)) {
      change("draft-exists");
      return;
    }
    const next = draft?.id === m.id ? draft : makeDraft(m.id, m);
    await updateDraft(next);
    router.replace({
      pathname: "/memory-edit",
      params: { id: m.id, ...(photo ? { photos: "1" } : {}) },
    });
  };
  const act = async (operation = kind) => {
    if (running.current) return;
    operationRef.current = operation;
    running.current = true;
    setBusy(true);
    setFailed(false);
    setError("");
    try {
      // A failed draft write is retried from the still-visible input before saving.
      if (draft) await updateDraft(draft);
      await flushDraft();
      const before = await service.snapshot();
      let after: MemoriesData;
      if (operation === "save" && draft) after = await service.save(draft);
      else if (operation === "delete" && id) after = await service.remove(id);
      else if (operation === "detail" && id && detailDraft)
        after = await service.detail(id, detailDraft.body);
      else if (operation === "remove-detail" && id)
        after = await service.removeDetail(id);
      else if (operation === "leave" && draft)
        after = await service.persistDraft(null);
      else if (operation === "replace-draft" && m)
        after = await service.persistDraft(makeDraft(m.id, m));
      else
        throw new MemoryError("missing", "Ce souvenir n’est plus disponible.");
      adopt(after);
      releaseUnusedPhotos(before, after);
      if (operation === "save" && draft) goMemory(draft.id);
      else if (operation === "delete") goMemories();
      else if (operation === "leave") {
        if (draft?.original) goMemory(draft.id);
        else goMemories();
      } else if (operation === "replace-draft" && m)
        router.replace({ pathname: "/memory-edit", params: { id: m.id } });
      else {
        setDetailDraft(null);
        close();
      }
    } catch (e) {
      setFailed(true);
      if (e instanceof MemoryError) setError(e.message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const pick = async () => {
    if (running.current || !draftRef.current) return;
    running.current = true;
    setBusy(true);
    setFailed(false);
    setError("");
    let imported: Photo[] = [];
    try {
      const current = draftRef.current;
      await updateDraft({ ...current, pickerPending: true });
      if (
        process.env.EXPO_PUBLIC_REVIEW === "1" &&
        session?.email === "review-memories-permission@example.com"
      )
        throw new MemoryError("permission", "Accès refusé simulé");
      const result = await choosePhotos();
      if (result.canceled || !result.assets?.length) {
        await updateDraft({ ...current, pickerPending: false });
        close();
        return;
      }
      imported = await importPhotos(result.assets);
      await updateDraft({
        ...current,
        pendingPhotos: imported,
        pickerPending: false,
      });
      change("photo-confirm");
    } catch (e) {
      if (draftRef.current) {
        const retained: MemoryDraft = {
          ...draftRef.current,
          pickerPending: false,
        };
        // If persistence failed after copying, keep the preview references for retry.
        if (imported.length) retained.pendingPhotos = imported;
        void updateDraft(retained).catch(() => undefined);
      }
      if (e instanceof MemoryError && e.code === "permission")
        change("photo-denied");
      else {
        change("photo-error");
        setFailed(true);
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const confirmPhotos = async () => {
    if (!draft || running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await updateDraft({
        ...draft,
        photos: [...draft.photos, ...draft.pendingPhotos],
        pendingPhotos: [],
      });
      close();
    } catch {
      setFailed(true);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  useEffect(() => {
    if (kind === "save" && !started.current) {
      started.current = true;
      void act();
    }
    // The save operation is deliberately started once for this modal instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);
  const modalClose = () => {
    if (
      kind === "detail" &&
      detailDraft &&
      detailDraft.body !==
        (m?.details.find((d) => d.author === "self")?.body ?? "")
    )
      change("leave-detail");
    else if (kind === "photo-confirm" && draft?.pendingPhotos.length) {
      setBusy(true);
      void updateDraft({ ...draft, pendingPhotos: [] })
        .then(close, () => setFailed(true))
        .finally(() => setBusy(false));
    } else close();
  };
  let title = "Ce souvenir n’est plus disponible.",
    centered = true;
  let content: ReactNode = (
    <Button onPress={goMemories}>Revenir aux souvenirs</Button>
  );
  if (kind === "options" && m) {
    title = "Ce souvenir, à vous deux";
    centered = false;
    content = (
      <>
        <Copy variant="small" muted>
          Un moment commun qui peut s’enrichir.
        </Copy>
        <Choice
          icon="edit"
          title="Modifier le souvenir"
          subtitle="Son titre, sa date ou son récit."
          onPress={() => void edit().catch(() => setFailed(true))}
        />
        <Choice
          icon="photo"
          title="Ajouter une photo"
          subtitle="Choisir une image de ce moment."
          onPress={() => void edit(true).catch(() => setFailed(true))}
        />
        <Choice
          icon="close"
          danger
          title="Supprimer le souvenir"
          subtitle="Le retirer de votre espace commun."
          onPress={() => change("delete")}
        />
      </>
    );
  }
  if (kind === "delete" && m) {
    title = "Supprimer ce souvenir ?";
    content = (
      <>
        <Copy>
          Ce souvenir sera retiré de votre espace commun, pour vous deux.
        </Copy>
        <Copy variant="small" muted>
          Vérifie que c’est bien le moment que vous souhaitez retirer.
        </Copy>
        <Button danger onPress={() => void act()}>
          Supprimer le souvenir
        </Button>
        <Button neutral onPress={close}>
          Garder le souvenir
        </Button>
      </>
    );
  }
  if (kind === "remove-detail" && m) {
    title = "Retirer ton détail ?";
    content = (
      <>
        <Copy>
          Ton anecdote sera retirée de ce souvenir, pour vous deux. Les autres
          détails restent.
        </Copy>
        <Button danger onPress={() => void act()}>
          Retirer mon détail
        </Button>
        <Button neutral onPress={close}>
          Garder mon détail
        </Button>
      </>
    );
  }
  if ((kind === "leave" && draft) || kind === "leave-detail") {
    title = "Garder tes changements ?";
    content = (
      <>
        <Copy variant="small" muted>
          Tu as encore des mots ou des détails non enregistrés.
        </Copy>
        <Button
          onPress={() => (kind === "leave-detail" ? change("detail") : close())}
        >
          Continuer à écrire
        </Button>
        <Button
          neutral
          onPress={() => {
            if (kind === "leave-detail") {
              setDetailDraft(null);
              close();
            } else void act();
          }}
        >
          Quitter sans enregistrer
        </Button>
      </>
    );
  }
  if (kind === "draft-exists" && draft) {
    title = "Garder tes changements ?";
    content = (
      <>
        <Copy variant="small" muted>
          Tu as encore des mots ou des détails non enregistrés.
        </Copy>
        <Button onPress={() => router.replace("/memory-edit")}>
          Reprendre ton souvenir
        </Button>
        <Button neutral onPress={() => void act("replace-draft")}>
          Quitter sans enregistrer
        </Button>
      </>
    );
  }
  if (kind === "date" && draft) {
    title = "Choisir une date";
    centered = false;
    content = (
      <Calendar
        memory
        initial={draft.date ? dateValue(draft.date) : undefined}
        onConfirm={(at) => {
          void updateDraft({ ...draft, date: dateKey(at) }).catch(
            () => undefined,
          );
          close();
        }}
        onClear={() => {
          void updateDraft({ ...draft, date: null }).catch(() => undefined);
          close();
        }}
      />
    );
  }
  if (kind === "detail" && m) {
    title = m.details.some((d) => d.author === "self")
      ? "Modifier mon détail"
      : "Ajouter un détail";
    centered = false;
    content = (
      <>
        <Copy variant="small" style={{ color: colors.primary }}>
          {memoryTitle(m)}
        </Copy>
        <Field
          soft
          label="Ton anecdote"
          testID="memory-detail"
          value={detailDraft?.body ?? ""}
          multiline
          maxLength={20_000}
          textAlignVertical="top"
          style={{ minHeight: 124 }}
          error={error}
          onChangeText={(body) => {
            setDetailDraft({ id: m.id, body });
            setError("");
          }}
        />
        <Copy variant="small" muted>
          Ton détail apparaîtra dans ce souvenir avec ton prénom. Visible par
          vous deux.
        </Copy>
        <Button
          onPress={() => {
            Keyboard.dismiss();
            if (!detailDraft?.body.trim()) {
              setError(
                "Quelques mots sont nécessaires pour ajouter ton détail.",
              );
              return;
            }
            void act();
          }}
        >
          {m.details.some((d) => d.author === "self")
            ? "Enregistrer mon détail"
            : "Ajouter mon détail"}
        </Button>
      </>
    );
  }
  if (kind === "photo-intro" && draft) {
    title = "Les images de vos moments";
    centered = false;
    content = (
      <>
        <View
          style={{
            height: 100,
            backgroundColor: colors.blush,
            borderRadius: 24,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="photo" size={40} color={colors.primary} />
        </View>
        <Copy>
          Choisis les photos que tu souhaites ajouter à votre souvenir. Seules
          les images sélectionnées rejoindront ce moment.
        </Copy>
        <Copy variant="small" muted>
          Tu peux aussi garder un souvenir avec une date ou quelques mots.
        </Copy>
        <Button onPress={() => void pick()}>Choisir des photos</Button>
        <Button neutral onPress={close}>
          Pas maintenant
        </Button>
      </>
    );
  }
  if (kind === "photo-denied") {
    title = "Les photos attendront un peu";
    centered = false;
    content = (
      <>
        <Hint>L’accès aux photos est désactivé sur ton téléphone.</Hint>
        <Copy>
          Pour en ajouter, autorise les photos pour Unsaid dans les réglages de
          ton téléphone, puis réessaie.
        </Copy>
        <Copy variant="small" muted>
          Ton souvenir peut aussi être créé avec une date ou une anecdote. Les
          informations déjà saisies restent à l’écran.
        </Copy>
        <Button onPress={() => void pick()}>Réessayer</Button>
        <Button neutral onPress={close}>
          Continuer sans ajouter
        </Button>
      </>
    );
  }
  if (kind === "photo-confirm" && draft) {
    title = "Les images de ce moment";
    centered = false;
    content = (
      <>
        <Copy variant="small" muted>
          Choisis les photos que vous aimez retrouver.
        </Copy>
        {draft.pendingPhotos.map((p) => (
          <MemoryImage key={p.id} photo={p} height={240} />
        ))}
        <Badge>
          {draft.pendingPhotos.length} photo
          {draft.pendingPhotos.length > 1 ? "s sélectionnées" : " sélectionnée"}
        </Badge>
        <Button onPress={() => void confirmPhotos()}>
          {draft.pendingPhotos.length > 1
            ? "Ajouter les photos"
            : "Ajouter la photo"}
        </Button>
      </>
    );
  }
  if (failed || kind === "photo-error") {
    title = "La connexion fait une pause";
    centered = true;
    content = (
      <>
        <Copy>
          L’action n’a pas été confirmée. Vérifie ta connexion, puis réessaie.
        </Copy>
        <Copy variant="small" muted>
          Les informations que tu as saisies restent à l’écran.
        </Copy>
        {!!error && <Notice error>{error}</Notice>}
        <Button
          onPress={() => {
            if (kind === "photo-error") {
              if (draft?.pendingPhotos.length) change("photo-confirm");
              else void pick();
            } else if (kind === "photo-confirm") void confirmPhotos();
            else if (kind === "options")
              void edit(editPhotoRef.current).catch(() => setFailed(true));
            else void act(operationRef.current);
          }}
        >
          Réessayer
        </Button>
        <Button neutral onPress={modalClose}>
          Pas maintenant
        </Button>
      </>
    );
  }
  if (busy || (kind === "save" && !failed)) {
    title = "Un instant, vos mots se déposent.";
    centered = true;
    content = (
      <>
        <Icon name="clock" size={32} color={colors.primary} />
        <Copy>
          {kind === "save" ? "Enregistrement en cours…" : "Un instant…"}
        </Copy>
        <Copy variant="small" muted>
          Garde cette fenêtre ouverte quelques instants.
        </Copy>
      </>
    );
  }
  return (
    <Sheet
      title={title}
      centered={centered}
      gap={kind === "date" ? 8 : 16}
      onClose={modalClose}
      busy={busy}
      locked={busy}
    >
      {content}
    </Sheet>
  );
}
