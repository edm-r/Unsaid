import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Keyboard, Pressable, View } from "react-native";
import {
  BackHeader,
  Button,
  Copy,
  Field,
  Icon,
  IconButton,
  Pair,
  Screen,
  Signature,
  Title,
} from "@/components/unsaid/ui";
import { Badge, BottomTabs, Card, Hint } from "@/features/messages/components";
import { day, time } from "@/features/messages/date";
import { newClientId } from "@/features/messages/provider";
import { useOnboarding } from "@/features/onboarding/provider";
import { fontFamily, shadows, useUnsaidTheme } from "@/theme";
import {
  goJournal,
  goNote,
  JournalGate,
  journalDialog,
  ReactionImage,
  reactionLabels,
} from "./components";
import { type Note, type Reaction, noteTitle, reactions } from "./model";
import { useJournal } from "./provider";

export function JournalScreen() {
  return (
    <JournalGate>
      <JournalHome />
    </JournalGate>
  );
}
function JournalHome() {
  const { session } = useOnboarding();
  const { data, tab, setTab, setEditor } = useJournal();
  const { colors } = useUnsaidTheme();
  const partner = session!.partner!.name;
  const notes = data!.notes
    .filter((n) => (tab === "mine" ? n.author === "self" : n.author !== "self"))
    .sort((a, b) => b.createdAt - a.createdAt);
  const start = () => {
    setEditor({ id: newClientId(), title: "", body: "", original: null });
    router.push("/journal-edit");
  };
  const tile = (note: Note) => (
    <Card
      key={note.id}
      padding={16}
      gap={12}
      minHeight={212}
      onPress={() =>
        router.push({ pathname: "/note/[id]", params: { id: note.id } })
      }
      label={`${noteTitle(note)} · ${note.author !== "self" ? partner : note.shared ? "Partagée" : "Privée"}`}
    >
      <Copy variant="label" style={{ color: colors.primary }}>
        {note.author !== "self"
          ? `De ${partner}`
          : note.shared
            ? "Partagée"
            : "Privée"}
      </Copy>
      <Copy variant="h3" numberOfLines={2}>
        {noteTitle(note)}
      </Copy>
      <Copy variant="small" muted numberOfLines={3}>
        {note.body}
      </Copy>
      <Copy variant="caption" muted style={{ fontFamily: fontFamily.regular }}>
        {new Intl.DateTimeFormat("fr-FR", {
          day: "numeric",
          month: "short",
        }).format(note.createdAt)}{" "}
        · {time(note.createdAt)}
      </Copy>
    </Card>
  );
  return (
    <Screen
      header={
        <>
          <Signature />
          <IconButton
            name="bell"
            label="Notifications"
            onPress={() =>
              router.push({
                pathname: "/notifications",
                params: { preferences: "1" },
              })
            }
          />
          <View
            style={{
              width: 64,
              height: 48,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Pair compact name={session!.name} partner={partner} />
          </View>
        </>
      }
      actions={<BottomTabs active="Journal" />}
      floating={
        <View
          pointerEvents="box-none"
          style={{
            alignItems: "flex-end",
            paddingHorizontal: 24,
            paddingBottom: 24,
            paddingTop: 4,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Écrire une note"
            testID="write-note"
            onPress={start}
            style={{
              width: 56,
              height: 56,
              borderRadius: 999,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: colors.primary,
              boxShadow: shadows.primary,
            }}
          >
            <Icon name="plus" size={24} color={colors.onPrimary} />
          </Pressable>
        </View>
      }
    >
      <Title subtitle="Tes pensées ont leur place ici.">
        {"Une page\nrien qu’à toi."}
      </Title>
      <View
        style={{
          flexDirection: "row",
          borderRadius: 999,
          backgroundColor: colors.surface,
        }}
      >
        {(
          [
            ["mine", "Mes notes"],
            ["received", "Reçues"],
          ] as const
        ).map(([value, label]) => (
          <Pressable
            key={value}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === value }}
            onPress={() => setTab(value)}
            style={{
              flex: 1,
              minHeight: 48,
              borderRadius: 999,
              justifyContent: "center",
              alignItems: "center",
              backgroundColor: tab === value ? colors.primary : "transparent",
            }}
          >
            <Copy
              variant="small"
              style={{ color: tab === value ? colors.onPrimary : colors.muted }}
            >
              {label}
            </Copy>
          </Pressable>
        ))}
      </View>
      {!notes.length ? (
        <Card centered>
          <Icon name="book" size={48} />
          <Copy variant="h2" style={{ textAlign: "center" }}>
            {tab === "mine"
              ? "Un premier mot, pour toi."
              : "Les mots qui se confient."}
          </Copy>
          <Copy variant="small" muted style={{ textAlign: "center" }}>
            {tab === "mine"
              ? "Tu choisiras si tu souhaites le partager."
              : `Les pages que ${partner} choisira de partager apparaîtront ici.`}
          </Copy>
          {tab === "mine" && (
            <Button style={{ alignSelf: "stretch" }} onPress={start}>
              Commencer
            </Button>
          )}
        </Card>
      ) : tab === "received" ? (
        notes.map(tile)
      ) : (
        <>
          {notes.slice(0, -1).map(tile)}
          <View
            style={{ flexDirection: "row", gap: 18, alignItems: "stretch" }}
          >
            <View style={{ flex: 1 }}>{tile(notes[notes.length - 1])}</View>
            <View style={{ flex: 1 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Commencer une page"
                onPress={start}
                style={{
                  flex: 1,
                  minHeight: 212,
                  padding: 20,
                  borderRadius: 24,
                  gap: 16,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: colors.blush,
                }}
              >
                <Icon name="plus" size={28} color={colors.primary} />
                <Copy variant="h3" style={{ textAlign: "center" }}>
                  {"Une pensée\nà déposer ?"}
                </Copy>
                <Copy variant="small" muted style={{ textAlign: "center" }}>
                  Commence une page.
                </Copy>
              </Pressable>
            </View>
          </View>
        </>
      )}
    </Screen>
  );
}

export function JournalEditorScreen() {
  return (
    <JournalGate>
      <JournalEditor />
    </JournalGate>
  );
}
function JournalEditor() {
  const { editor, setEditor, data } = useJournal();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { session } = useOnboarding();
  const [error, setError] = useState("");
  useEffect(() => {
    if (editor) return;
    const original = id
      ? data!.notes.find((n) => n.id === id && n.author === "self")
      : null;
    if (id && !original) {
      goJournal();
      return;
    }
    setEditor({
      id: original?.id ?? newClientId(),
      title: original?.title ?? "",
      body: original?.body ?? "",
      original: original ?? null,
    });
  }, [data, editor, id, setEditor]);
  if (!editor) return null;
  const dirty =
    editor.title !== (editor.original?.title ?? "") ||
    editor.body !== (editor.original?.body ?? "");
  const leave = () => {
    Keyboard.dismiss();
    if (dirty) journalDialog("leave");
    else {
      const noteId = editor.original?.id;
      setEditor(null);
      if (noteId) goNote(noteId);
      else goJournal();
    }
  };
  const save = () => {
    if (!editor.body.trim()) {
      setError("Quelques mots sont nécessaires avant de continuer.");
      return;
    }
    Keyboard.dismiss();
    journalDialog("save");
  };
  return (
    <Screen
      header={
        <>
          <View
            style={{
              flex: 1,
              flexDirection: "row",
              gap: 12,
              alignItems: "center",
            }}
          >
            <BackHeader
              label={editor.original?.shared ? "Partagée" : "Privée"}
              onBack={leave}
            />
          </View>
          <Button compact onPress={save} style={{ width: 132 }}>
            Enregistrer
          </Button>
        </>
      }
      actions={<View style={{ height: 24 }} />}
    >
      <Copy variant="h1">{"Une page\npour toi."}</Copy>
      <Field
        testID="note-title"
        label="Titre · facultatif"
        value={editor.title}
        maxLength={200}
        onChangeText={(title) => setEditor({ ...editor, title })}
        placeholder="Une pensée du soir"
      />
      <Field
        testID="note-body"
        label="Ta note"
        value={editor.body}
        error={error}
        multiline
        textAlignVertical="top"
        maxLength={20000}
        style={{ minHeight: 124 }}
        onChangeText={(body) => {
          setEditor({ ...editor, body });
          setError("");
        }}
        placeholder="Tes mots, à ton rythme…"
      />
      <Hint>
        {editor.original?.shared
          ? `Cette page est déjà partagée. ${session!.partner!.name} verra les modifications enregistrées.`
          : "Cette note restera privée après l’enregistrement."}
      </Hint>
    </Screen>
  );
}

export function NoteScreen() {
  return (
    <JournalGate>
      <NoteReader />
    </JournalGate>
  );
}
function NoteReader() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, setEditor, service, refresh, setTab } = useJournal();
  const { session } = useOnboarding();
  const { colors } = useUnsaidTheme();
  const [pending, setPending] = useState<Reaction | null>(null);
  const inFlight = useRef(false);
  const note = data!.notes.find((n) => n.id === id);
  const partner = session!.partner!.name;
  const back = () => {
    if (note) setTab(note.author === "self" ? "mine" : "received");
    goJournal();
  };
  if (!note)
    return (
      <Screen header={<BackHeader label="Le Journal" onBack={goJournal} />}>
        <Copy variant="h2">Cette page n’est plus disponible.</Copy>
        <Button onPress={goJournal}>Revenir au Journal</Button>
      </Screen>
    );
  const mine = note.author === "self";
  const edit = () => {
    setEditor({
      id: note.id,
      title: note.title,
      body: note.body,
      original: note,
    });
    router.push({ pathname: "/journal-edit", params: { id: note.id } });
  };
  const react = async (reaction: Reaction) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(reaction);
    const selected = !note.reactions.includes(reaction);
    try {
      await service.react(note.id, reaction, selected);
      await refresh();
    } catch {
      journalDialog("reaction-error", id, {
        reaction,
        selected: selected ? "1" : "0",
      });
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  };
  return (
    <Screen
      header={
        <>
          <BackHeader
            label={mine ? "Ton journal" : "Le Journal"}
            onBack={back}
          />
          {mine && (
            <IconButton
              name="settings"
              label="Gérer cette note"
              onPress={() => journalDialog("options", id)}
            />
          )}
        </>
      }
      actions={
        mine ? (
          <>
            {!note.shared && (
              <Button onPress={() => journalDialog("share", id)}>
                Partager cette page
              </Button>
            )}
            <Button neutral onPress={edit}>
              Modifier
            </Button>
          </>
        ) : (
          <View style={{ height: 24 }} />
        )
      }
    >
      <Badge>
        {mine
          ? note.shared
            ? `Partagée avec ${partner}`
            : "Rien qu’à toi"
          : "Une page partagée"}
      </Badge>
      <Title
        subtitle={
          mine
            ? `${day(note.createdAt)} · ${time(note.createdAt)}`
            : `${partner} · ${day(note.createdAt)}, ${time(note.createdAt)}`
        }
      >
        {noteTitle(note)}
      </Title>
      <Card>
        <Copy variant="reading">{note.body}</Copy>
      </Card>
      {mine && note.shared && (
        <Copy variant="small" muted>
          {partner} peut maintenant lire cette page.
        </Copy>
      )}
      {mine ? (
        note.shared &&
        !!note.reactions.length && (
          <View style={{ flexDirection: "row", gap: 12 }}>
            {note.reactions.map((reaction) => (
              <View
                key={reaction}
                accessible
                accessibilityLabel={`${partner} : ${reactionLabels[reaction]}`}
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: 999,
                  backgroundColor: colors.blush,
                  justifyContent: "center",
                  alignItems: "center",
                }}
              >
                <ReactionImage reaction={reaction} />
              </View>
            ))}
          </View>
        )
      ) : (
        <>
          <Copy variant="h3">Un geste pour ses mots.</Copy>
          <View style={{ flexDirection: "row", gap: 16, minHeight: 56 }}>
            {reactions.map((reaction) => (
              <Pressable
                key={reaction}
                accessibilityRole="button"
                accessibilityLabel={reactionLabels[reaction]}
                accessibilityState={{
                  selected: note.reactions.includes(reaction),
                  disabled: !!pending,
                  busy: pending === reaction,
                }}
                disabled={!!pending}
                onPress={() => void react(reaction)}
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: 999,
                  borderWidth: 2,
                  borderColor: note.reactions.includes(reaction)
                    ? colors.primary
                    : "transparent",
                  backgroundColor: note.reactions.includes(reaction)
                    ? colors.blush
                    : colors.surface,
                  alignItems: "center",
                  justifyContent: "center",
                  boxShadow: shadows.card,
                }}
              >
                {pending === reaction ? (
                  <ActivityIndicator color={colors.primary} />
                ) : (
                  <ReactionImage reaction={reaction} />
                )}
              </Pressable>
            ))}
          </View>
          <Copy variant="small" muted>
            Un emoji pour accueillir cette page.
          </Copy>
        </>
      )}
    </Screen>
  );
}
