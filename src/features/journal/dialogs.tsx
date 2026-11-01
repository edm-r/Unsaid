import { router, useLocalSearchParams } from "expo-router";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button, Copy, Icon, Notice, Sheet } from "@/components/unsaid/ui";
import { Card, Choice } from "@/features/messages/components";
import { useOnboarding } from "@/features/onboarding/provider";
import { useUnsaidTheme } from "@/theme";
import { goJournal, goNote, JournalGate } from "./components";
import { JournalError, noteTitle, type Reaction } from "./model";
import { useJournal } from "./provider";

export function JournalDialogScreen() {
  return (
    <JournalGate>
      <JournalDialog />
    </JournalGate>
  );
}
function JournalDialog() {
  const { kind, id, reaction, selected } = useLocalSearchParams<{
    kind: string;
    id?: string;
    reaction?: Reaction;
    selected?: string;
  }>();
  const { data, editor, setEditor, service, refresh, setTab } = useJournal();
  const { session } = useOnboarding();
  const { colors } = useUnsaidTheme();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(kind === "reaction-error");
  const [detail, setDetail] = useState("");
  const running = useRef(false);
  const started = useRef(false);
  const note = data!.notes.find((n) => n.id === id && n.author === "self");
  const partner = session!.partner!.name;
  const close = useCallback(() => {
    if (router.canGoBack()) router.back();
    else goJournal();
  }, []);
  const change = (next: string) => {
    setFailed(false);
    setDetail("");
    router.setParams({ kind: next });
  };
  const act = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailed(false);
    setDetail("");
    try {
      if (kind === "save" && editor)
        await service.save(
          editor.id,
          editor.title,
          editor.body,
          !!editor.original,
        );
      else if (kind === "share" && id) await service.share(id, true);
      else if (kind === "private" && id) await service.share(id, false);
      else if (kind === "delete" && id) await service.remove(id);
      else if (kind === "reaction-error" && id && reaction)
        await service.react(id, reaction, selected === "1");
      else
        throw new JournalError("missing", "Cette page n’est plus disponible.");
      await refresh();
      if (kind === "save" && editor) {
        setTab("mine");
        setEditor(null);
        goNote(editor.id);
      } else if (kind === "delete") {
        setTab("mine");
        goJournal();
      } else close();
    } catch (e) {
      setFailed(true);
      if (e instanceof JournalError) setDetail(e.message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [
    kind,
    editor,
    id,
    reaction,
    selected,
    service,
    refresh,
    setTab,
    setEditor,
    close,
  ]);
  useEffect(() => {
    if (kind === "save" && !started.current) {
      started.current = true;
      void act();
    }
  }, [kind, act]);
  let title = "Cette page n’est plus disponible.",
    centered = true;
  let content: ReactNode = (
    <Button onPress={goJournal}>Revenir au Journal</Button>
  );
  if (kind === "leave" && editor) {
    title = "Garder tes changements ?";
    content = (
      <>
        <Copy variant="small" muted>
          Tu as encore des mots ou des détails non enregistrés.
        </Copy>
        <Button onPress={close}>Continuer à écrire</Button>
        <Button
          neutral
          onPress={() => {
            const original = editor.original;
            setEditor(null);
            if (original) goNote(original.id);
            else goJournal();
          }}
        >
          Quitter sans enregistrer
        </Button>
      </>
    );
  }
  if (kind === "options" && note) {
    title = "Cette page, à ton rythme";
    centered = false;
    content = (
      <>
        <Copy variant="small" muted>
          Les actions de cette note du Journal.
        </Copy>
        <Choice
          icon="edit"
          title="Modifier la note"
          subtitle="Retrouver ses mots dans l’éditeur."
          onPress={() => {
            setEditor({
              id: note.id,
              title: note.title,
              body: note.body,
              original: note,
            });
            router.replace({
              pathname: "/journal-edit",
              params: { id: note.id },
            });
          }}
        />
        {note.shared && (
          <Choice
            icon="lock"
            title="Rendre cette page privée"
            subtitle="La retirer des notes reçues de ton partenaire."
            onPress={() => change("private")}
          />
        )}
        <Choice
          icon="close"
          danger
          title="Supprimer la note"
          subtitle="Retirer cette page du Journal."
          onPress={() => change("delete")}
        />
      </>
    );
  }
  if (kind === "share" && note) {
    title = "Confier cette page ?";
    centered = false;
    content = (
      <>
        <Copy variant="small" muted>
          {partner} pourra lire cette page et accueillir tes mots avec un emoji.
        </Copy>
        <Card blush padding={16} gap={8}>
          <Copy variant="h3">{noteTitle(note)}</Copy>
          <Copy variant="small" muted numberOfLines={3}>
            {note.body}
          </Copy>
        </Card>
        <Copy variant="small" muted>
          Le reste de ton Journal demeure personnel.
        </Copy>
        <Button busy={busy} onPress={() => void act()}>
          Partager avec {partner}
        </Button>
      </>
    );
  }
  if (kind === "private" && note) {
    title = "Rendre cette page\nprivée ?";
    content = (
      <>
        <Copy variant="small" muted>
          Cette page reviendra dans ton Journal personnel. Ton partenaire ne la
          retrouvera plus dans ses notes reçues.
        </Copy>
        <Button busy={busy} onPress={() => void act()}>
          Rendre la page privée
        </Button>
        <Button neutral onPress={close}>
          Garder le partage
        </Button>
      </>
    );
  }
  if (kind === "delete" && note) {
    title = "Supprimer cette note ?";
    content = (
      <>
        <Copy variant="small" muted>
          Cette page sera retirée de ton Journal.
        </Copy>
        <Button danger busy={busy} onPress={() => void act()}>
          Supprimer la note
        </Button>
        <Button neutral onPress={close}>
          Garder la note
        </Button>
      </>
    );
  }
  if (failed) {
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
        {!!detail && <Notice error>{detail}</Notice>}
        <Button onPress={() => void act()}>Réessayer</Button>
        <Button neutral onPress={close}>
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
      onClose={close}
      busy={busy}
      locked={busy}
    >
      {content}
    </Sheet>
  );
}
