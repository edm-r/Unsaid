import { router, useLocalSearchParams, useFocusEffect } from "expo-router";
import {
  type ComponentRef,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Pressable, TextInput, View } from "react-native";
import {
  BackHeader,
  Button,
  Copy,
  Icon,
  IconButton,
  Notice,
  Pair,
  Screen,
  Signature,
  Title,
  Field,
} from "@/components/unsaid/ui";
import { useOnboarding, useRequest } from "@/features/onboarding/provider";
import { shadows, type as typography, useUnsaidTheme } from "@/theme";
import {
  Badge,
  BottomTabs,
  Card,
  Choice,
  goMessage,
  goMessages,
  Hint,
  MessagesGate,
  openDialog,
  planText,
} from "./components";
import { day, duration, moment, time } from "./date";
import { type Message, isRevealed, roomPhase } from "./model";
import { newClientId, useMessages } from "./provider";

export function MessagesScreen() {
  return (
    <MessagesGate>
      <MessagesHome />
    </MessagesGate>
  );
}
function MessagesHome() {
  const { session } = useOnboarding();
  const { data, tab, setTab, setEditor } = useMessages();
  const { colors } = useUnsaidTheme();
  const prompted = useRef(false);
  useEffect(() => {
    if (session?.notifications === "unasked" && !prompted.current) {
      prompted.current = true;
      router.push("/notifications");
    }
  }, [session?.notifications]);
  const messages = data!.messages
    .filter((m) => (tab === "mine" ? m.author === "self" : m.author !== "self"))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const partner = session!.partner!.name;
  const start = (m?: Message) => {
    const plan = m?.plan ?? { kind: "manual" as const };
    setEditor({
      id: m?.id ?? newClientId(),
      body: m?.body ?? "",
      savedBody: m?.body ?? "",
      plan,
      savedPlan: plan,
      saved: !!m,
    });
    router.push("/compose");
  };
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
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <Pair compact name={session!.name} partner={partner} />
          </View>
        </>
      }
      actions={<BottomTabs />}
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
            onPress={() => start()}
            accessibilityRole="button"
            accessibilityLabel="Écrire un message"
            testID="write-message"
            style={{
              width: 56,
              height: 56,
              borderRadius: 999,
              backgroundColor: colors.primary,
              justifyContent: "center",
              alignItems: "center",
              boxShadow: shadows.primary,
            }}
          >
            <Icon name="plus" size={24} color={colors.onPrimary} />
          </Pressable>
        </View>
      }
    >
      <Title subtitle="Tout ne se dit pas tout de suite.">
        {"Des mots\npour vous deux."}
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
            ["received", "Reçus"],
            ["mine", "Mes mots"],
          ] as const
        ).map(([value, label]) => (
          <Pressable
            key={value}
            onPress={() => setTab(value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === value }}
            style={{
              flex: 1,
              minHeight: 48,
              justifyContent: "center",
              alignItems: "center",
              backgroundColor: tab === value ? colors.primary : "transparent",
              borderRadius: 999,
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
      <View style={{ gap: 16 }}>
        {messages.length === 0 && (
          <Card centered>
            <Icon name="message" size={48} color={colors.primary} />
            <Copy variant="h2" style={{ textAlign: "center" }}>
              {tab === "received"
                ? "Une place pour vos mots."
                : "Les mots commencent ici."}
            </Copy>
            <Copy variant="small" muted style={{ textAlign: "center" }}>
              {tab === "received"
                ? "Le premier message peut commencer ici."
                : "Ton prochain message peut prendre son temps."}
            </Copy>
            <Button onPress={() => start()}>Commencer</Button>
          </Card>
        )}
        {messages.map((m) => {
          const revealed = isRevealed(m);
          const received = m.author !== "self";
          const title =
            m.status === "draft"
              ? "Ton brouillon"
              : m.status === "pending"
                ? "Dépôt à vérifier"
                : revealed
                  ? received
                    ? "Les mots de cet instant"
                    : `Partagé avec ${partner}`
                  : !received && m.request === "pending"
                    ? `${partner} souhaite te lire`
                    : m.plan.kind === "scheduled"
                      ? received
                        ? "Des mots à te confier."
                        : "Message programmé"
                      : received
                        ? "À son rythme"
                        : "À partager quand tu voudras";
          const click = () =>
            m.status === "draft"
              ? start(m)
              : m.status === "pending"
                ? openDialog("verify", m.id)
                : router.push({
                    pathname: "/message/[id]",
                    params: { id: m.id },
                  });
          if (received && !revealed && m.plan.kind === "scheduled")
            return (
              <Card
                key={m.id}
                onPress={click}
                label={`${title} · ${partner} · ${day(m.createdAt)}`}
                blush
                padding={20}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    minHeight: 40,
                  }}
                >
                  <View
                    style={{
                      backgroundColor: colors.surface,
                      borderRadius: 999,
                      paddingHorizontal: 12,
                      paddingVertical: 5,
                    }}
                  >
                    <Copy variant="label" style={{ color: colors.primary }}>
                      De {partner}
                    </Copy>
                  </View>
                  <Icon name="lock" size={28} color={colors.primary} />
                </View>
                <Copy variant="h2">{"Des mots\nà te confier."}</Copy>
                <Copy variant="small" muted>
                  À découvrir le {moment(m.plan.at, m.plan.zone)}
                </Copy>
              </Card>
            );
          return (
            <Card
              key={m.id}
              onPress={click}
              label={`${title} · ${received ? partner : "Pour " + partner} · ${day(m.createdAt)}`}
              blush={received && !revealed && m.plan.kind === "scheduled"}
              padding={20}
              gap={12}
              minHeight={136}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "flex-start",
                  minHeight: 52,
                  gap: 12,
                }}
              >
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 999,
                    backgroundColor: colors.blush,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon
                    size={20}
                    name={
                      m.status === "draft"
                        ? "edit"
                        : revealed
                          ? "message"
                          : "lock"
                    }
                    color={colors.primary}
                  />
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <Copy variant="h3">{title}</Copy>
                  <Copy variant="small" muted>
                    {received
                      ? `${partner} · ${revealed ? "révélé le " : ""}${day(m.revealedAt ?? m.createdAt)}`
                      : m.status === "draft"
                        ? "À toi, d’abord"
                        : revealed
                          ? "Tes mots sont lisibles."
                          : m.request === "pending"
                            ? "Une demande pour toi"
                            : `Tes mots · ${day(m.createdAt)}`}
                  </Copy>
                </View>
              </View>
              <Copy variant="small" muted>
                {m.status === "draft"
                  ? "Quelques mots à retrouver."
                  : m.status === "pending"
                    ? "Vérifions le résultat avant de recommencer."
                    : revealed
                      ? received
                        ? "Le texte original est maintenant lisible."
                        : "Retrouver le texte original."
                      : m.plan.kind === "scheduled"
                        ? `${received ? "À découvrir le" : "Message programmé ·"} ${moment(m.plan.at, m.plan.zone)}`
                        : received
                          ? `${partner} choisira quand les partager.`
                          : "Partage à ton rythme."}
              </Copy>
            </Card>
          );
        })}
      </View>
    </Screen>
  );
}
export function ComposeScreen() {
  return (
    <MessagesGate>
      <Compose />
    </MessagesGate>
  );
}
function Compose() {
  const { editor, setEditor, service, refresh, setTab, setToast, data } =
    useMessages();
  const { session } = useOnboarding();
  const request = useRequest();
  const { colors } = useUnsaidTheme();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [validation, setValidation] = useState("");
  if (!editor)
    return (
      <Screen header={<BackHeader label="Brouillon" onBack={goMessages} />}>
        <Copy>Ce brouillon n’est plus ouvert.</Copy>
        <Button onPress={goMessages}>Revenir à mes mots</Button>
      </Screen>
    );
  const persisted = data?.messages.find((m) => m.id === editor.id);
  const blocked = persisted && persisted.status !== "draft";
  const dirty =
    editor.body !== editor.savedBody ||
    JSON.stringify(editor.plan) !== JSON.stringify(editor.savedPlan);
  const back = () => (dirty ? openDialog("discard") : goMessages());
  const save = () =>
    void request.run(
      async () => {
        await service.saveDraft(editor.id, editor.body, editor.plan);
        await refresh();
      },
      () => {
        setEditor(null);
        setTab("mine");
        setToast("Brouillon enregistré.");
        goMessages();
      },
    );
  const next = () => {
    if (!editor.body.trim()) {
      setValidation("Quelques mots sont nécessaires avant de continuer.");
      input.current?.focus();
      return;
    }
    setValidation("");
    openDialog("mode");
  };
  return (
    <Screen
      header={
        <>
          <BackHeader
            label="Brouillon"
            onBack={back}
            disabled={request.pending || !!blocked}
          />
          <Button
            compact
            style={{ width: 132 }}
            onPress={next}
            disabled={!!blocked}
            busy={request.pending}
          >
            Continuer
          </Button>
          <IconButton
            name="settings"
            label="Supprimer ce brouillon"
            onPress={() => openDialog("delete")}
            disabled={request.pending || !!blocked}
          />
        </>
      }
      actions={
        <Button
          neutral
          onPress={save}
          busy={request.pending}
          disabled={!!blocked}
        >
          Enregistrer le brouillon
        </Button>
      }
    >
      <Copy variant="h1" accessibilityRole="header">
        {"Ce que j’ai\nsur le cœur."}
      </Copy>
      {!!validation && <Notice error>{validation}</Notice>}
      {!!request.error && <Notice error>{request.error}</Notice>}
      {blocked ? (
        <>
          <Notice>Ces mots ne peuvent plus être modifiés.</Notice>
          <Button
            onPress={() =>
              persisted.status === "pending"
                ? openDialog("verify", persisted.id)
                : goMessage(persisted.id)
            }
          >
            Retrouver le message
          </Button>
        </>
      ) : (
        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 999,
                backgroundColor: colors.blush,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Copy variant="h3" style={{ color: colors.primary }}>
                {session!.partner!.name.slice(0, 1)}
              </Copy>
            </View>
            <Copy variant="h3">Pour {session!.partner!.name}</Copy>
          </View>
          <TextInput
            ref={input}
            accessibilityLabel="Tes mots"
            testID="message-body"
            value={editor.body}
            onChangeText={(body) => setEditor({ ...editor, body })}
            multiline
            maxLength={20000}
            placeholder="Ce que tu aimerais lui confier…"
            placeholderTextColor={colors.muted}
            selectionColor={colors.primary}
            underlineColorAndroid="transparent"
            scrollEnabled={false}
            style={[
              typography.reading,
              {
                color: colors.text,
                padding: 0,
                minHeight: 112,
                textAlignVertical: "top",
              },
            ]}
          />
        </Card>
      )}
      <Hint>Ces mots restent pour toi jusqu’au dépôt.</Hint>
      <Choice
        title={
          editor.plan.kind === "manual" ? "À mon rythme" : "Partage programmé"
        }
        subtitle={planText(editor.plan)}
        icon={editor.plan.kind === "manual" ? "clock" : "calendar"}
        onPress={() => openDialog("mode")}
        disabled={!!blocked}
      />
    </Screen>
  );
}
export function MessageScreen() {
  return (
    <MessagesGate>
      <MessageDetail />
    </MessagesGate>
  );
}
function MessageDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data } = useMessages();
  const { session } = useOnboarding();
  const { colors } = useUnsaidTheme();
  const m = data!.messages.find((m) => m.id === id);
  const partner = session!.partner!.name;
  if (!m)
    return (
      <Screen header={<BackHeader label="Messages" onBack={goMessages} />}>
        <Copy variant="h2">Ce message n’est plus disponible.</Copy>
        <Button onPress={goMessages}>Revenir aux messages</Button>
      </Screen>
    );
  const mine = m.author === "self";
  const revealed = isRevealed(m);
  const room = [...data!.rooms].reverse().find((r) => r.messageId === id);
  if (m.status !== "deposited")
    return (
      <Screen header={<BackHeader label="Mes mots" onBack={goMessages} />}>
        <Copy>Retrouve ce message dans tes mots.</Copy>
        <Button
          onPress={() =>
            m.status === "pending" ? openDialog("verify", m.id) : goMessages()
          }
        >
          {m.status === "pending"
            ? "Vérifier le message"
            : "Revenir à mes mots"}
        </Button>
      </Screen>
    );
  return (
    <Screen
      header={
        <BackHeader
          label={`${mine ? "Pour" : "De"} ${partner}`}
          onBack={goMessages}
        />
      }
      actions={
        !revealed &&
        ((mine && m.plan.kind === "manual") ||
          (!mine && m.request === "none")) ? (
          <Button onPress={() => openDialog(mine ? "reveal" : "request", id)}>
            {mine ? "Partager maintenant" : "Demander à lire"}
          </Button>
        ) : !mine && !revealed && m.request !== "none" ? (
          <Button neutral disabled onPress={() => undefined}>
            Demande envoyée
          </Button>
        ) : undefined
      }
    >
      {!mine && !revealed ? (
        <>
          <Title subtitle="Un signal, pour te faire une place.">
            {"Des mots\nt’attendent."}
          </Title>
          <Card blush>
            <View style={{ alignItems: "center", gap: 16 }}>
              <Icon name="lock" size={56} color={colors.primary} />
              <Copy variant="h2" style={{ textAlign: "center" }}>
                {partner} a déposé{"\n"}un message.
              </Copy>
              <Copy variant="small" muted>
                Écrit le {moment(m.createdAt)}
              </Copy>
            </View>
          </Card>
          {m.plan.kind === "scheduled" ? (
            <Choice
              title={`Révélation le ${day(m.plan.at, m.plan.zone)}`}
              subtitle={`${time(m.plan.at, m.plan.zone)} · ${m.plan.zone}`}
              icon="calendar"
            />
          ) : (
            <Hint>{partner} choisira le moment de te le partager.</Hint>
          )}
          {m.request !== "none" && (
            <Hint icon="bell">
              Demande envoyée. {partner} choisit la suite.
            </Hint>
          )}
          <Copy variant="small" muted>
            Une demande ne révèle rien et ne change pas la date choisie.
          </Copy>
        </>
      ) : (
        <>
          {revealed && !mine && <Badge>Message révélé</Badge>}
          <Copy variant="h1" accessibilityRole="header">
            {mine ? "Les mots\nde cet instant." : "Les mots de cet instant."}
          </Copy>
          {!mine && (
            <Copy variant="small" muted>
              Un message de {partner}
            </Copy>
          )}
          {mine && !revealed && (
            <>
              <Badge>
                {m.plan.kind === "scheduled"
                  ? "Message scellé"
                  : "À ton rythme"}
              </Badge>
              {m.plan.kind === "scheduled" && (
                <Hint icon="calendar">Révélation le {planText(m.plan)}</Hint>
              )}
            </>
          )}
          {mine && (
            <Copy variant="small" muted>
              Écrit le {moment(m.createdAt)}
            </Copy>
          )}
          <Card>
            <Copy variant="reading" selectable>
              {m.body}
            </Copy>
          </Card>
          {mine && !revealed && m.request === "pending" && (
            <Choice
              title={`${partner} souhaite te lire`}
              subtitle="Tu décides si le moment est venu."
              icon="message"
              onPress={() => openDialog("reveal", id)}
            />
          )}
          {revealed ? (
            mine ? (
              <Hint icon="clock">
                Partagé avec {partner} · {moment(m.revealedAt!)}
              </Hint>
            ) : (
              <>
                <Hint icon="edit">Écrit le {moment(m.createdAt)}</Hint>
                <Hint icon="clock">Révélé le {moment(m.revealedAt!)}</Hint>
                <Copy variant="small" muted>
                  Ces mots racontent ce qui était ressenti au moment de
                  l’écriture.
                </Copy>
              </>
            )
          ) : (
            m.plan.kind === "scheduled" && (
              <Copy variant="small" muted>
                Le texte et la programmation sont définitifs. Les mots restent
                ceux de l’écriture.
              </Copy>
            )
          )}
          {revealed && (
            <ClarificationCard messageId={id} mine={mine} roomId={room?.id} />
          )}
        </>
      )}
    </Screen>
  );
}
function ClarificationCard({
  messageId,
  mine,
  roomId,
}: {
  messageId: string;
  mine: boolean;
  roomId?: string;
}) {
  const { data, now } = useMessages();
  const { session } = useOnboarding();
  const r = data!.rooms.find((r) => r.id === roomId);
  const partner = session!.partner!.name;
  let title = "Ouvrir un temps pour en parler ?",
    detail = `Propose un échange limité dans le temps. ${partner} reste libre d’accepter ou de proposer plus tard.`,
    button = "Proposer un temps",
    action = () => openDialog("invite", messageId);
  if (!r || !["pending", "counter", "active"].includes(r.status)) {
    if (mine) return null;
  } else if (r.status === "active") {
    const scheduled = r.startAt! > now;
    title = scheduled
      ? "Votre temps est réservé."
      : "Votre temps pour en parler.";
    detail = scheduled
      ? "L’écriture commencera au moment convenu, après une minute de relecture."
      : "Votre échange disparaîtra à la clôture commune ou à l’échéance.";
    button = scheduled ? "Voir ce temps" : "Retrouver le salon";
    action = () =>
      router.push({ pathname: "/conversation/[id]", params: { id: r.id } });
  } else if (r.proposer === "self") {
    title =
      r.status === "counter"
        ? "Le nouveau moment est proposé."
        : "L’invitation est envoyée.";
    detail =
      r.status === "counter"
        ? `Le salon s’ouvrira si ${partner} accepte avant l’heure proposée.`
        : `${partner} peut accepter, proposer plus tard ou décliner. Aucune relance automatique.`;
    button =
      r.status === "counter" ? "Voir la proposition" : "Voir mon invitation";
    action = () => openDialog("waiting", r.id);
  } else {
    title =
      r.status === "counter"
        ? `${partner} propose un autre moment.`
        : "Un temps pour en parler ?";
    detail =
      r.status === "counter"
        ? "Le salon attend ton accord sur ce nouveau départ."
        : `${partner} te propose de revenir ensemble sur ces mots révélés.`;
    button =
      r.status === "counter" ? "Voir la proposition" : "Voir l’invitation";
    action = () =>
      openDialog(r.status === "counter" ? "counter" : "invitation", r.id);
  }
  return (
    <Card padding={20}>
      <Copy variant="h3">{title}</Copy>
      <Copy variant="small" muted>
        {detail}
      </Copy>
      <Button onPress={action}>{button}</Button>
    </Card>
  );
}
export function ConversationScreen() {
  return (
    <MessagesGate>
      <Conversation />
    </MessagesGate>
  );
}
function Conversation() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, now, service, refresh } = useMessages();
  const { session } = useOnboarding();
  const { colors } = useUnsaidTheme();
  const request = useRequest();
  const room = data!.rooms.find((r) => r.id === id);
  const [draft, setDraft] = useState(room?.drafts.self?.body ?? "");
  const clientId = useRef(room?.drafts.self?.id ?? newClientId());
  const phase = room ? roomPhase(room, now) : "closed";
  const closing = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if ((phase === "closed" || phase === "expired") && !closing.current) {
        closing.current = true;
        setDraft("");
        openDialog(phase === "expired" ? "expired" : "closed", id);
      }
    }, [phase, id, setDraft]),
  );
  const changeDraft = (body: string) => {
    setDraft(body);
    void service
      .saveChatDraft(id, body, clientId.current)
      .catch(() => undefined);
  };
  const send = () =>
    void request.run(
      async () => {
        await service.saveChatDraft(id, draft, clientId.current);
        try {
          await service.send(id, clientId.current, draft);
          await refresh();
        } catch {
          await refresh().catch(() => undefined);
          openDialog("send-error", id);
          throw new Error("Ton brouillon est conservé.");
        }
      },
      () => {
        setDraft("");
        clientId.current = newClientId();
      },
    );
  useEffect(() => {
    if (
      room &&
      !room.drafts.self &&
      room.chat.some((m) => m.id === clientId.current)
    ) {
      setDraft("");
      clientId.current = newClientId();
    }
  }, [room]);
  if (!room)
    return (
      <Screen
        header={<BackHeader label="Temps pour en parler" onBack={goMessages} />}
      >
        <Copy variant="h2">Ce temps est terminé.</Copy>
        <Copy>Les messages et les brouillons ont disparu.</Copy>
        <Button onPress={goMessages}>Revenir aux mots</Button>
      </Screen>
    );
  const partner = session!.partner!.name;
  const open = phase === "open";
  return (
    <Screen
      header={
        <BackHeader
          label="À deux · éphémère"
          onBack={() => goMessage(room.messageId)}
          disabled={request.pending}
        />
      }
      actions={
        <>
          {open ? (
            <View style={{ gap: 8 }}>
              <Field
                label="Ton message"
                value={draft}
                onChangeText={changeDraft}
                editable={!request.pending}
                multiline
                maxLength={4000}
                style={{ maxHeight: 120 }}
                testID="chat-body"
              />
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button
                  compact
                  style={{ flex: 1 }}
                  onPress={send}
                  disabled={!draft.trim()}
                  busy={request.pending}
                >
                  Envoyer
                </Button>
                <Button
                  compact
                  neutral
                  style={{ flex: 1 }}
                  onPress={() =>
                    openDialog(
                      room.closeRequestedBy === "partner"
                        ? "close-accept"
                        : "close-propose",
                      id,
                    )
                  }
                  disabled={request.pending || room.closeRequestedBy === "self"}
                >
                  On peut clore ?
                </Button>
              </View>
            </View>
          ) : phase === "reading" ? (
            <Button disabled onPress={() => undefined}>
              Écriture disponible après la pause
            </Button>
          ) : null}
          <Copy variant="caption" muted>
            À la clôture, ce salon et ses messages disparaissent.
          </Copy>
        </>
      }
    >
      {open ? (
        <View style={{ gap: 8 }}>
          <Copy variant="h2" accessibilityRole="header">
            Temps pour en parler
          </Copy>
          <Copy variant="small" muted>
            {duration(room.hours)} · fin le {moment(room.endAt!)}
          </Copy>
          <Button compact neutral onPress={() => openDialog("original", id)}>
            Relire les mots d’origine
          </Button>
        </View>
      ) : (
        <>
          <Badge>Temps pour en parler</Badge>
          <Copy variant="h1">{"Se comprendre,\nun mot à la fois."}</Copy>
        </>
      )}
      {!open && room.endAt && (
        <Copy variant="small" muted>
          {duration(room.hours)} · fin le {moment(room.endAt)}
        </Copy>
      )}
      {!open && (
        <Button compact neutral onPress={() => openDialog("original", id)}>
          Relire les mots d’origine
        </Button>
      )}
      {phase === "scheduled" && (
        <Card>
          <Copy variant="h3">Votre temps est réservé.</Copy>
          <Copy variant="h3">{moment(room.startAt!)}</Copy>
          <Copy variant="small" muted>
            La minute de relecture commencera à cette heure. Vous n’avez rien à
            envoyer maintenant.
          </Copy>
        </Card>
      )}
      {phase === "reading" && (
        <Card>
          <Copy variant="h3">Prenez le temps de relire.</Copy>
          <Copy variant="small" muted>
            L’écriture sera disponible après une minute commune. Votre temps a
            commencé ; cette pause est incluse dans la durée.
          </Copy>
          <Copy variant="label">
            Encore{" "}
            {Math.max(0, Math.ceil((room.startAt! + 60000 - now) / 1000))} s
          </Copy>
        </Card>
      )}
      {open && room.chat.length === 0 && (
        <Card>
          <Copy variant="h3">Un espace pour éclaircir ces mots.</Copy>
          <Copy variant="small" muted>
            Parlez de ce que vous avez ressenti, puis de ce dont vous avez
            besoin.
          </Copy>
        </Card>
      )}
      {open &&
        room.chat.map((m) => (
          <View
            key={m.id}
            style={{
              maxWidth: "86%",
              alignSelf: m.author === "self" ? "flex-end" : "flex-start",
              backgroundColor:
                m.author === "self" ? colors.blush : colors.surface,
              padding: 16,
              gap: 8,
              borderRadius: 24,
            }}
          >
            <Copy variant="label">
              {m.author === "self" ? "Toi" : partner} · {time(m.at)}
            </Copy>
            <Copy>{m.body}</Copy>
          </View>
        ))}
      {open && room.closeRequestedBy && (
        <Card padding={20}>
          <Copy variant="h3">
            {room.closeRequestedBy === "self"
              ? "Tu as proposé de clore."
              : `${partner} propose de clore.`}
          </Copy>
          <Copy variant="small" muted>
            {room.closeRequestedBy === "self"
              ? "L’échange reste ouvert jusqu’à votre accord commun ou à l’échéance."
              : "Tu peux accepter ou prendre encore le temps prévu."}
          </Copy>
          {room.closeRequestedBy === "partner" ? (
            <Button onPress={() => openDialog("close-accept", id)}>
              Voir la proposition
            </Button>
          ) : (
            <Button
              neutral
              onPress={() =>
                void request.run(async () => {
                  await service.close(id, "withdraw");
                  await refresh();
                })
              }
            >
              Retirer ma proposition
            </Button>
          )}
        </Card>
      )}
      {!!request.error && <Notice error>{request.error}</Notice>}
    </Screen>
  );
}
