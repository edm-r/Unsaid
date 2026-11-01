import { router, useLocalSearchParams } from "expo-router";
import { type ReactNode, useState } from "react";
import { ActivityIndicator } from "react-native";
import { Button, Copy, Notice, Sheet } from "@/components/unsaid/ui";
import { useOnboarding, useRequest } from "@/features/onboarding/provider";
import { useUnsaidTheme } from "@/theme";
import { Calendar } from "./calendar";
import {
  Card,
  Choice,
  goMessage,
  goMessages,
  Hint,
  MessagesGate,
  planText,
} from "./components";
import { day, duration, evening, moment, zone } from "./date";
import { type Room, MessageError } from "./model";
import { useMessages } from "./provider";

export function MessageDialogScreen() {
  return (
    <MessagesGate>
      <MessageDialog />
    </MessagesGate>
  );
}
function MessageDialog() {
  const params = useLocalSearchParams<{ kind: string; id?: string }>();
  const { kind, id } = params;
  const { data, editor, setEditor, service, refresh, setTab, setToast, now } =
    useMessages();
  const { session } = useOnboarding();
  const { colors } = useUnsaidTheme();
  const request = useRequest();
  const [hours, setHours] = useState<Room["hours"]>(48);
  const [later, setLater] = useState(() => evening(1));
  const partner = session!.partner!.name;
  const m = data!.messages.find((m) => m.id === id);
  const r = data!.rooms.find((r) => r.id === id);
  const change = (kind: string) => router.setParams({ kind });
  const close = () => (router.canGoBack() ? router.back() : goMessages());
  const act = (work: () => Promise<unknown>, success: () => void = close) =>
    void request.run(async () => {
      await work();
      await refresh();
    }, success);
  const recipient = r
    ? data!.messages.find((m) => m.id === r.messageId)
    : undefined;
  const backToWords = () => (r ? goMessage(r.messageId) : goMessages());
  let title = "Retrouvons tes mots.",
    content: ReactNode = (
      <Button onPress={goMessages}>Revenir aux messages</Button>
    ),
    centered = false,
    locked = false;
  const save = () => {
    if (!editor) return;
    act(
      () => service.saveDraft(editor.id, editor.body, editor.plan),
      () => {
        setEditor(null);
        setTab("mine");
        setToast("Brouillon enregistré.");
        goMessages();
      },
    );
  };
  const deposit = () => {
    if (!editor) return;
    change("depositing");
    void request.run(async () => {
      try {
        await service.deposit(editor.id, editor.body, editor.plan);
        await refresh();
        setEditor(null);
        setTab("mine");
        setToast(
          editor.plan.kind === "scheduled"
            ? "Message scellé."
            : "Message déposé.",
        );
        goMessage(editor.id);
      } catch (e) {
        await refresh().catch(() => undefined);
        if (e instanceof MessageError && e.code === "unknown")
          router.setParams({ kind: "verify", id: editor.id });
        else change(editor.plan.kind === "scheduled" ? "seal" : "mode");
        throw e;
      }
    });
  };
  if (kind === "mode" && editor) {
    title = "Quand partager ces mots ?";
    content = (
      <>
        <Copy variant="small" muted>
          {partner} recevra un signal, sans lire le texte.
        </Copy>
        <Choice
          title="À mon rythme"
          subtitle="Je décide quand partager."
          selected={editor.plan.kind === "manual"}
          onPress={() => setEditor({ ...editor, plan: { kind: "manual" } })}
        />
        <Choice
          title="Programmer"
          subtitle="Une date précise pour mes mots."
          icon="calendar"
          selected={editor.plan.kind === "scheduled"}
          onPress={() => change("calendar")}
        />
        {editor.plan.kind === "scheduled" && (
          <Choice
            title={moment(editor.plan.at, editor.plan.zone)}
            subtitle={`${editor.plan.zone} · choisir le moment`}
            icon="calendar"
            onPress={() => change("calendar")}
          />
        )}
        <Button
          busy={request.pending}
          onPress={() => {
            if (!editor.body.trim()) {
              request.setError(
                "Quelques mots sont nécessaires avant de continuer.",
              );
              return;
            }
            if (editor.plan.kind === "scheduled") change("seal");
            else deposit();
          }}
        >
          {editor.plan.kind === "scheduled"
            ? "Vérifier le scellement"
            : "Déposer le message"}
        </Button>
      </>
    );
  }
  if (kind === "calendar" && editor) {
    title = "Choisir une date";
    content = (
      <Calendar
        initial={editor.plan.kind === "scheduled" ? editor.plan.at : undefined}
        onConfirm={(at) => {
          setEditor({
            ...editor,
            plan: { kind: "scheduled", at, zone: zone() },
          });
          change("mode");
        }}
      />
    );
  }
  if (kind === "seal" && editor) {
    title = "Sceller ce message ?";
    centered = true;
    content = (
      <>
        <Copy variant="small" muted>
          Tes mots, exactement comme maintenant.
        </Copy>
        <Card soft padding={16}>
          <Copy variant="small" numberOfLines={4}>
            {editor.body}
          </Copy>
        </Card>
        <Copy variant="small" muted>
          {planText(editor.plan)}
        </Copy>
        <Card blush padding={16}>
          <Copy variant="h3" style={{ color: colors.primary }}>
            Une fois scellé
          </Copy>
          <Copy variant="small">
            Aucune modification, annulation, suppression ou report du message
            programmé.
          </Copy>
        </Card>
        <Button onPress={deposit} busy={request.pending}>
          Sceller le message
        </Button>
        <Button neutral onPress={close}>
          Revenir au texte
        </Button>
      </>
    );
  }
  if (kind === "depositing") {
    title = "Un instant, vos mots se déposent.";
    centered = true;
    locked = true;
    content = (
      <>
        <ActivityIndicator color={colors.primary} />
        <Copy variant="small" muted>
          Garde cette fenêtre ouverte quelques instants.
        </Copy>
      </>
    );
  }
  if (kind === "verify") {
    title = "Vérifions le résultat.";
    centered = true;
    locked = true;
    content = (
      <>
        <Copy>
          Impossible de confirmer le scellement. Vérifions le résultat avant de
          recommencer.
        </Copy>
        <Copy variant="small" muted>
          Le texte reste inaccessible à toute modification tant que le résultat
          n’est pas connu.
        </Copy>
        <Button
          busy={request.pending}
          onPress={() =>
            void request.run(
              async () => {
                const status = await service.verifyDeposit(
                  id ?? editor?.id ?? "",
                );
                await refresh();
                return status;
              },
              (status) => {
                if (status === "deposited") {
                  setEditor(null);
                  setTab("mine");
                  goMessage(id ?? editor!.id);
                } else {
                  setToast(
                    "Le dépôt n’a pas eu lieu. Ton brouillon est conservé.",
                  );
                  close();
                }
              },
            )
          }
        >
          Vérifier le message
        </Button>
      </>
    );
  }
  if (kind === "discard" && editor) {
    title = "Garder tes changements ?";
    centered = true;
    content = (
      <>
        <Copy variant="small" muted>
          Tu as encore des mots ou des détails non enregistrés.
        </Copy>
        <Button onPress={close}>Continuer à écrire</Button>
        <Button
          neutral
          onPress={() => {
            setEditor(null);
            goMessages();
          }}
        >
          Quitter sans enregistrer
        </Button>
        <Button neutral busy={request.pending} onPress={save}>
          Enregistrer le brouillon
        </Button>
      </>
    );
  }
  if (kind === "delete" && editor) {
    title = "Supprimer ce brouillon ?";
    centered = true;
    content = (
      <>
        <Copy>
          Ce brouillon n’a pas été déposé. Il sera retiré de tes mots
          personnels.
        </Copy>
        <Button
          danger
          busy={request.pending}
          onPress={() =>
            act(
              async () => {
                if (editor.saved) await service.deleteDraft(editor.id);
              },
              () => {
                setEditor(null);
                setTab("mine");
                setToast("Brouillon supprimé.");
                goMessages();
              },
            )
          }
        >
          Supprimer le brouillon
        </Button>
        <Button neutral onPress={close}>
          Continuer à écrire
        </Button>
      </>
    );
  }
  if (kind === "request" && m) {
    title = "Lui laisser une demande ?";
    content = (
      <>
        <Copy>
          {partner} saura que tu souhaites lire ses mots. Il choisira d’accepter
          ou de garder le message fermé.
        </Copy>
        <Copy variant="small" muted>
          La demande ne révèle rien et ne change aucune programmation.
        </Copy>
        <Button
          busy={request.pending}
          onPress={() => act(() => service.requestRead(m.id))}
        >
          Envoyer la demande
        </Button>
      </>
    );
  }
  if (kind === "reveal" && m) {
    title = "Partager ces mots maintenant ?";
    content = (
      <>
        <Copy>
          Le texte complet deviendra lisible. Tes mots restent ceux du moment où
          tu les as écrits.
        </Copy>
        <Button
          testID="confirm-reveal"
          busy={request.pending}
          onPress={() =>
            act(
              () => service.reveal(m.id),
              () => {
                setToast("Tes mots sont partagés.");
                close();
              },
            )
          }
        >
          Partager maintenant
        </Button>
        <Button
          neutral
          busy={request.pending}
          onPress={() =>
            m.request === "pending"
              ? act(
                  () => service.answerRead(m.id, false),
                  () => {
                    setToast("Le message reste fermé.");
                    close();
                  },
                )
              : close()
          }
        >
          Pas encore
        </Button>
      </>
    );
  }
  if (kind === "invite" && m) {
    title = "Un temps pour en parler ?";
    content = (
      <>
        <Copy variant="small" muted>
          Tu proposes la durée. {partner} choisit d’accepter, de proposer plus
          tard ou de décliner.
        </Copy>
        {(
          [
            [24, "Un jour"],
            [48, "Deux jours"],
            [168, "Une semaine"],
          ] as const
        ).map(([n, label]) => (
          <Choice
            key={n}
            title={label}
            subtitle={duration(n)}
            selected={n === hours}
            onPress={() => setHours(n)}
          />
        ))}
        <Hint>
          Une minute pour relire avant d’écrire. À la clôture, l’échange
          disparaît pour vous deux.
        </Hint>
        <Button
          busy={request.pending}
          onPress={() => act(() => service.invite(m.id, hours))}
        >
          Envoyer l’invitation
        </Button>
        <Button neutral onPress={close}>
          Pas maintenant
        </Button>
      </>
    );
  }
  if (kind === "waiting" && r) {
    title = "Une invitation, sans urgence.";
    content = (
      <>
        <Copy>
          Le choix reste ouvert. Vous n’avez rien à écrire tant que le salon
          n’est pas ouvert.
        </Copy>
        <Copy variant="h3" style={{ color: colors.primary }}>
          {duration(r.hours)}
        </Copy>
        <Copy variant="small" muted>
          {r.proposedAt ? moment(r.proposedAt) : "Dès votre accord"}
        </Copy>
        <Button
          neutral
          busy={request.pending}
          onPress={() => act(() => service.respond(r.id, "withdraw"))}
        >
          Retirer ma proposition
        </Button>
        <Button onPress={close}>Revenir aux mots</Button>
      </>
    );
  }
  if (kind === "invitation" && r) {
    title = `${partner} propose d’en parler.`;
    content = (
      <>
        <Copy>
          Un échange à deux autour de tes mots révélés. La durée commence à ton
          accord, avec une minute de relecture.
        </Copy>
        <Copy variant="h2" style={{ color: colors.primary }}>
          {duration(r.hours)}
        </Copy>
        <Hint icon="clock">
          L’échéance est commune. Le fil disparaît quand le temps se termine.
        </Hint>
        <Button
          busy={request.pending}
          onPress={() =>
            act(
              () => service.respond(r.id, "accept"),
              () => {
                close();
                router.push({
                  pathname: "/conversation/[id]",
                  params: { id: r.id },
                });
              },
            )
          }
        >
          Accepter ce temps
        </Button>
        <Button neutral onPress={() => change("later")}>
          Proposer plus tard
        </Button>
        <Button
          neutral
          busy={request.pending}
          onPress={() => act(() => service.respond(r.id, "decline"))}
        >
          Décliner cette fois
        </Button>
      </>
    );
  }
  if (kind === "later" && r) {
    title = "À quel moment ?";
    content = (
      <>
        <Copy variant="small" muted>
          La durée proposée est conservée. {partner} devra accepter ce départ
          avant l’heure choisie.
        </Copy>
        {[0, 1, 2].map((offset) => {
          const at = evening(offset, now);
          return (
            <Choice
              key={offset}
              title={
                offset === 0
                  ? "Ce soir"
                  : offset === 1
                    ? "Demain"
                    : new Intl.DateTimeFormat("fr-FR", {
                        weekday: "long",
                      }).format(at)
              }
              subtitle={`${day(at)} · 20:00`}
              icon="calendar"
              selected={later === at}
              disabled={at <= now}
              onPress={() => setLater(at)}
            />
          );
        })}
        <Copy variant="label" style={{ color: colors.primary }}>
          {moment(later)}
        </Copy>
        <Button
          busy={request.pending}
          disabled={later <= now}
          onPress={() => act(() => service.respond(r.id, "later", later))}
        >
          Proposer ce moment
        </Button>
        <Button neutral onPress={() => change("invitation")}>
          Revenir à l’invitation
        </Button>
      </>
    );
  }
  if (kind === "counter" && r) {
    title = `${partner} propose plus tard.`;
    content = (
      <>
        <Copy>
          Le salon reste fermé tant que tu n’as pas accepté ce nouveau départ.
        </Copy>
        <Copy variant="h3" style={{ color: colors.primary }}>
          {moment(r.proposedAt!)}
        </Copy>
        <Copy variant="small" muted>
          {duration(r.hours)}
        </Copy>
        <Copy variant="small" muted>
          Sans accord avant cette heure, l’invitation expire.
        </Copy>
        <Button
          busy={request.pending}
          onPress={() =>
            act(
              () => service.respond(r.id, "accept"),
              () => {
                close();
                router.push({
                  pathname: "/conversation/[id]",
                  params: { id: r.id },
                });
              },
            )
          }
        >
          Ce moment me convient
        </Button>
        <Button
          neutral
          busy={request.pending}
          onPress={() => act(() => service.respond(r.id, "decline"))}
        >
          Pas cette fois
        </Button>
      </>
    );
  }
  if (kind === "original" && recipient) {
    title = "Les mots d’origine.";
    content = (
      <>
        <Copy variant="small" muted>
          Ce texte reste celui de l’émotion présente à l’écriture. L’échange ne
          le modifie pas.
        </Copy>
        <Card soft padding={20}>
          <Copy variant="reading" selectable>
            {recipient.body}
          </Copy>
        </Card>
        <Button onPress={close}>Revenir à notre échange</Button>
      </>
    );
  }
  if (kind === "close-propose" && r) {
    title = "On peut clore ?";
    content = (
      <>
        <Copy>
          Tu proposes de terminer ce temps. Le salon reste ouvert jusqu’à
          l’accord de {partner} ou à l’échéance.
        </Copy>
        <Copy variant="small" muted>
          Après la clôture, vos messages et brouillons disparaîtront. Les mots
          d’origine resteront lisibles.
        </Copy>
        <Button
          busy={request.pending}
          onPress={() => act(() => service.close(r.id, "propose"))}
        >
          Proposer de clore
        </Button>
        <Button neutral onPress={close}>
          Continuer à en parler
        </Button>
      </>
    );
  }
  if (kind === "close-accept" && r) {
    title = "Clore ensemble ?";
    content = (
      <>
        <Copy>
          {partner} propose de terminer ce temps. En acceptant, vous fermez le
          salon pour vous deux.
        </Copy>
        <Copy variant="small" muted>
          Ses messages et vos brouillons disparaissent. Le message d’origine
          reste intact.
        </Copy>
        <Button
          busy={request.pending}
          onPress={() =>
            act(
              () => service.close(r.id, "accept"),
              () => change("closed"),
            )
          }
        >
          Oui, on peut clore
        </Button>
        <Button
          neutral
          busy={request.pending}
          onPress={() => act(() => service.close(r.id, "keep"))}
        >
          Prendre encore le temps prévu
        </Button>
      </>
    );
  }
  if (kind === "send-error" && r) {
    title = "Ce message attend encore.";
    content = (
      <>
        <Copy>
          La connexion a été interrompue. Ton brouillon reste ici ; il sera
          envoyé une seule fois si le salon est encore ouvert.
        </Copy>
        <Button
          busy={request.pending}
          onPress={() =>
            act(async () => {
              const latest = await service.snapshot();
              const draft = latest.rooms.find((room) => room.id === r.id)
                ?.drafts.self;
              if (draft) await service.send(r.id, draft.id, draft.body);
            })
          }
        >
          Réessayer
        </Button>
        <Button neutral onPress={close}>
          Revenir sans envoyer
        </Button>
      </>
    );
  }
  if (kind === "closed" || (r?.status === "closed" && kind !== "original")) {
    title = "Ce temps est terminé.";
    centered = true;
    content = (
      <>
        <Copy>
          {r?.closedReason === "mutual"
            ? "Vous avez choisi de clore ensemble."
            : "Le temps prévu est passé."}
        </Copy>
        <Copy variant="small" muted>
          Le salon, ses messages et les brouillons ont disparu pour vous deux.
          Les mots d’origine restent à leur place.
        </Copy>
        <Button onPress={backToWords}>Revenir aux mots</Button>
      </>
    );
  }
  if (kind === "expired" || r?.status === "expired") {
    title = "Le moment proposé est passé.";
    centered = true;
    content = (
      <>
        <Copy>
          Aucun salon n’a été ouvert. Vous pourrez proposer un autre temps si
          vous le souhaitez.
        </Copy>
        <Button onPress={backToWords}>Revenir aux mots</Button>
      </>
    );
  }
  return (
    <Sheet
      title={title}
      gap={kind === "calendar" ? 8 : 16}
      centered={centered}
      locked={locked}
      busy={request.pending || kind === "depositing"}
      onClose={kind === "closed" || kind === "expired" ? backToWords : close}
    >
      {content}
      {!!request.error && kind !== "depositing" && (
        <Notice error>{request.error}</Notice>
      )}
    </Sheet>
  );
}
