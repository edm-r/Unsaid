import { type JournalData } from "@/features/journal/model";
import { type MemoriesData } from "@/features/memories/model";
import {
  type MessagesData,
  isRevealed,
  roomPhase,
} from "@/features/messages/model";

export type Signal = {
  id: string;
  at: number;
  title: string;
  subtitle: string;
  icon: "message" | "lock" | "book" | "photo" | "heart";
  target: { kind: "message" | "note" | "memory"; id: string };
};
const time = (at: number) =>
  new Intl.DateTimeFormat("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(at);
const date = (at: number) =>
  new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long" }).format(
    at,
  );
/** Derive signals from accessible data only: no message bodies or private partner notes. */
export function activitySignals(
  messages: MessagesData,
  journal: JournalData,
  memories: MemoriesData,
  partner: string,
  now: number,
): Signal[] {
  const signals: Signal[] = [];
  for (const message of messages.messages) {
    if (message.status !== "deposited") continue;
    const target = { kind: "message" as const, id: message.id };
    if (message.author === "partner") {
      const revealed = isRevealed(message);
      signals.push({
        id: `message-${message.id}`,
        at: message.revealedAt ?? message.createdAt,
        target,
        icon: revealed ? "message" : "lock",
        title: revealed
          ? "Un message est révélé"
          : `${partner} a déposé des mots`,
        subtitle: revealed
          ? `${date(message.revealedAt!)} · Les mots de ${partner} sont lisibles.`
          : `${time(message.createdAt)} · Le texte attend son partage.`,
      });
    } else if (message.request === "pending" && !isRevealed(message)) {
      signals.push({
        id: `request-${message.id}`,
        at: message.updatedAt,
        target,
        icon: "message",
        title: `${partner} souhaite te lire`,
        subtitle: "Une demande pour tes mots programmés.",
      });
    }
  }
  for (const room of messages.rooms) {
    if (
      !messages.messages.some((m) => m.id === room.messageId && isRevealed(m))
    )
      continue;
    const phase = roomPhase(room, now);
    if (!["open", "reading", "scheduled", "pending", "counter"].includes(phase))
      continue;
    signals.push({
      id: `room-${room.id}`,
      at:
        room.startAt && room.startAt <= now
          ? room.startAt
          : room.proposedAt && room.proposedAt <= now
            ? room.proposedAt
            : messages.messages.find((m) => m.id === room.messageId)!.updatedAt,
      target: { kind: "message", id: room.messageId },
      icon: "message",
      title: "Un temps pour en parler",
      subtitle:
        phase === "open" || phase === "reading"
          ? "Votre temps pour en parler est ouvert."
          : phase === "scheduled"
            ? "Votre temps pour en parler est programmé."
            : "Une proposition à accueillir à ton rythme.",
    });
  }
  for (const note of journal.notes) {
    if (!note.shared) continue;
    const at = note.sharedAt ?? note.createdAt;
    // Keep the wording stable after the event: an existing page differs from
    // one shared during its first day. Legacy pages use the existing-page copy.
    const newPage =
      note.sharedAt !== undefined && note.sharedAt - note.createdAt < 86400000;
    signals.push({
      id: `note-${note.id}`,
      at,
      target: { kind: "note", id: note.id },
      icon: note.author === "self" ? "heart" : "book",
      title:
        note.author === "self"
          ? newPage
            ? "Ta nouvelle page est partagée"
            : "Ta page est partagée"
          : `Une page confiée par ${partner}`,
      subtitle:
        note.author === "self"
          ? newPage
            ? "Elle reste dans ton Journal."
            : `${partner} peut maintenant lire cette note.`
          : `${time(at)} · À accueillir à ton rythme.`,
    });
  }
  for (const memory of memories.memories)
    signals.push({
      id: `memory-${memory.id}`,
      at: memory.createdAt,
      target: { kind: "memory", id: memory.id },
      icon: "photo",
      title:
        memory.author === "self"
          ? "Un souvenir ajouté à deux"
          : `${partner} a ajouté un souvenir`,
      subtitle:
        memory.author === "self"
          ? `${now - memory.createdAt < 60000 ? "À l’instant" : date(memory.createdAt)} · Dans votre mémoire commune.`
          : "Un moment à retrouver ensemble.",
    });
  return signals.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
}
export function signalGroups(signals: Signal[], now: number) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const week = new Date(today);
  week.setDate(week.getDate() - ((week.getDay() + 6) % 7));
  return [
    {
      title: "AUJOURD’HUI",
      signals: signals.filter((s) => s.at >= today.getTime()),
    },
    {
      title: "CETTE SEMAINE",
      signals: signals.filter(
        (s) => s.at < today.getTime() && s.at >= week.getTime(),
      ),
    },
    {
      title: "PLUS TÔT",
      signals: signals.filter((s) => s.at < week.getTime()),
    },
  ].filter((group) => group.signals.length);
}
