import {
  type Actor,
  type Message,
  type MessagesData,
  type Plan,
  type Room,
  type Storage,
  emptyMessages,
  isRevealed,
  MessageError,
  other,
  requireThat,
  roomPhase,
} from "./model";

// One queue per adapter, shared by both simulated participants. No network delivery.
const queues = new WeakMap<Storage, Promise<unknown>>();
const clone = <T>(value: T): T =>
  value === undefined ? value : JSON.parse(JSON.stringify(value));
export const messagesKey = (account: string) =>
  `unsaid.demo.messages.v1.${encodeURIComponent(account.toLowerCase())}`;
export function createMessagesService(
  store: Storage,
  account: string,
  options: {
    actor?: Actor;
    now?: () => number;
    initial?: MessagesData;
    fault?: (operation: "deposit" | "send", stage: "before" | "after") => void;
  } = {},
) {
  const actor = options.actor ?? "self";
  const now = options.now ?? Date.now;
  const key = messagesKey(account);
  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const next = (queues.get(store) ?? Promise.resolve())
      .catch(() => undefined)
      .then(work);
    queues.set(
      store,
      next.catch(() => undefined),
    );
    return next;
  };
  function advance(data: MessagesData) {
    const at = now();
    for (const message of data.messages) {
      if (
        message.status === "deposited" &&
        !isRevealed(message) &&
        message.plan.kind === "scheduled" &&
        at >= message.plan.at
      )
        message.revealedAt = message.plan.at;
    }
    for (const room of data.rooms) {
      if (room.status === "counter" && at >= room.proposedAt!)
        room.status = "expired";
      if (room.status === "active" && at >= room.endAt!) {
        room.status = "closed";
        room.closedReason = "deadline";
      }
      if (
        ["closed", "expired", "declined", "withdrawn"].includes(room.status)
      ) {
        room.chat = [];
        room.drafts = { self: null, partner: null };
        delete room.closeRequestedBy;
      }
    }
  }
  async function load() {
    const raw = await store.getItem(key);
    const data: MessagesData = raw
      ? JSON.parse(raw)
      : clone(options.initial ?? emptyMessages());
    requireThat(
      data.version === 1 &&
        Array.isArray(data.messages) &&
        Array.isArray(data.rooms),
      "storage",
      "Impossible de retrouver tes mots. Réessaie sans effacer les données.",
    );
    const before = JSON.stringify(data);
    advance(data);
    if (!raw || JSON.stringify(data) !== before)
      await store.setItem(key, JSON.stringify(data));
    return data;
  }
  function view(data: MessagesData): MessagesData {
    const result = clone(data);
    result.messages = result.messages
      .filter((m) => m.author === actor || m.status === "deposited")
      .map((m) => {
        if (m.author !== actor && !isRevealed(m)) delete m.body;
        return m;
      });
    // The other participant's unsent drafts are never exposed by the adapter.
    result.rooms.forEach((r) => {
      r.drafts[other(actor)] = null;
    });
    return result;
  }
  function message(data: MessagesData, id: string) {
    const m = data.messages.find((m) => m.id === id);
    requireThat(
      m && (m.author === actor || m.status === "deposited"),
      "missing",
      "Ce message n’est plus disponible.",
    );
    return m;
  }
  function owned(data: MessagesData, id: string) {
    const m = message(data, id);
    requireThat(
      m.author === actor,
      "owner",
      "Ces mots appartiennent à ton partenaire.",
    );
    return m;
  }
  function room(data: MessagesData, id: string) {
    const r = data.rooms.find((r) => r.id === id);
    requireThat(r, "missing", "Ce temps est terminé.");
    requireThat(
      isRevealed(message(data, r.messageId)),
      "locked",
      "Ces mots ne sont pas encore révélés.",
    );
    return r;
  }
  async function change<T>(work: (data: MessagesData) => T) {
    return serialize(async () => {
      const data = await load();
      const result = work(data);
      advance(data);
      await store.setItem(key, JSON.stringify(data));
      return clone(result);
    });
  }
  function validateBody(body: string) {
    requireThat(
      body.trim(),
      "empty",
      "Quelques mots sont nécessaires avant de continuer.",
    );
    requireThat(
      body.length <= 20_000,
      "length",
      "Tes mots peuvent contenir jusqu’à 20 000 caractères.",
    );
  }
  function validatePlan(plan: Plan) {
    if (plan.kind === "scheduled")
      requireThat(
        Number.isFinite(plan.at) && plan.at > now(),
        "past",
        "Choisis un moment à venir.",
      );
  }
  function finishDeposit(m: Message) {
    m.status = "deposited";
    m.updatedAt = now();
    if (m.plan.kind === "scheduled" && m.plan.at <= now())
      m.revealedAt = m.plan.at;
  }
  return {
    actor,
    snapshot: () => serialize(async () => view(await load())),
    saveDraft: (id: string, body: string, plan: Plan) =>
      change((data) => {
        requireThat(
          body.length <= 20_000,
          "length",
          "Tes mots peuvent contenir jusqu’à 20 000 caractères.",
        );
        let m = data.messages.find((m) => m.id === id);
        if (m)
          requireThat(
            m.author === actor && m.status === "draft",
            "immutable",
            "Ces mots ne peuvent plus être modifiés.",
          );
        else {
          m = {
            id,
            author: actor,
            body,
            plan,
            status: "draft",
            createdAt: now(),
            updatedAt: now(),
            request: "none",
          };
          data.messages.push(m);
        }
        m.body = body;
        m.plan = clone(plan);
        m.updatedAt = now();
        return m;
      }),
    deleteDraft: (id: string) =>
      change((data) => {
        const m = owned(data, id);
        requireThat(
          m.status === "draft",
          "immutable",
          "Seul un brouillon peut être supprimé.",
        );
        data.messages = data.messages.filter((m) => m.id !== id);
      }),
    deposit: (id: string, body: string, plan: Plan) =>
      serialize(async () => {
        const data = await load();
        const previous = data.messages.find((m) => m.id === id);
        if (previous?.status === "deposited") {
          requireThat(
            previous.author === actor,
            "owner",
            "Ces mots appartiennent à ton partenaire.",
          );
          return;
        }
        requireThat(
          !previous ||
            (previous.author === actor && previous.status === "draft"),
          "unknown",
          "Vérifie le résultat avant de recommencer.",
        );
        validateBody(body);
        validatePlan(plan);
        const intent: Message = {
          id,
          body,
          plan: clone(plan),
          author: actor,
          createdAt: previous?.createdAt ?? now(),
          updatedAt: now(),
          status: "pending",
          request: "none",
        };
        data.messages = data.messages.filter((m) => m.id !== id);
        data.messages.push(intent);
        try {
          await store.setItem(key, JSON.stringify(data));
          options.fault?.("deposit", "before");
          finishDeposit(intent);
          await store.setItem(key, JSON.stringify(data));
          options.fault?.("deposit", "after");
        } catch {
          throw new MessageError(
            "unknown",
            "Impossible de confirmer le dépôt. Vérifions le résultat avant de recommencer.",
          );
        }
      }),
    verifyDeposit: (id: string) =>
      change((data) => {
        const m = data.messages.find((m) => m.id === id);
        if (!m) return "draft" as const;
        requireThat(
          m.author === actor,
          "owner",
          "Ces mots appartiennent à ton partenaire.",
        );
        // Replay the durable intent with the SAME message ID, never a second message.
        if (m.status === "pending") finishDeposit(m);
        return m.status;
      }),
    requestRead: (id: string) =>
      change((data) => {
        const m = message(data, id);
        requireThat(
          m.author !== actor && m.status === "deposited" && !isRevealed(m),
          "state",
          "Le message est déjà disponible.",
        );
        requireThat(
          m.request === "none",
          "requested",
          "Ta demande a déjà été transmise.",
        );
        m.request = "pending";
      }),
    answerRead: (id: string, accept: boolean) =>
      change((data) => {
        const m = owned(data, id);
        requireThat(
          m.request === "pending",
          "state",
          "Cette demande n’est plus en attente.",
        );
        m.request = accept ? "accepted" : "declined";
        if (accept && !isRevealed(m)) m.revealedAt = now();
      }),
    reveal: (id: string) =>
      change((data) => {
        const m = owned(data, id);
        requireThat(
          m.status === "deposited",
          "state",
          "Dépose d’abord tes mots.",
        );
        requireThat(
          m.plan.kind === "manual" || m.request === "pending" || isRevealed(m),
          "sealed",
          "Ce message est scellé jusqu’au moment choisi.",
        );
        if (!isRevealed(m)) m.revealedAt = now();
        if (m.request === "pending") m.request = "accepted";
      }),
    invite: (id: string, hours: Room["hours"]) =>
      change((data) => {
        const m = message(data, id);
        requireThat(
          m.author !== actor && isRevealed(m),
          "locked",
          "Seuls les mots révélés peuvent ouvrir ce temps.",
        );
        requireThat(
          [24, 48, 168].includes(hours),
          "duration",
          "Choisis une durée proposée.",
        );
        requireThat(
          !data.rooms.some(
            (r) =>
              r.messageId === id &&
              ["pending", "counter", "active"].includes(r.status),
          ),
          "exists",
          "Un temps existe déjà pour ces mots.",
        );
        const r: Room = {
          id: `room-${data.nextId++}`,
          messageId: id,
          hours,
          inviter: actor,
          proposer: actor,
          status: "pending",
          chat: [],
          drafts: { self: null, partner: null },
        };
        data.rooms.push(r);
        return r.id;
      }),
    respond: (
      id: string,
      action: "accept" | "decline" | "withdraw" | "later",
      at?: number,
    ) =>
      change((data) => {
        const r = room(data, id);
        requireThat(
          ["pending", "counter"].includes(r.status),
          "expired",
          "Cette proposition n’est plus en attente.",
        );
        if (action === "withdraw") {
          requireThat(
            r.proposer === actor,
            "owner",
            "Tu ne peux retirer que ta proposition.",
          );
          r.status = "withdrawn";
          return;
        }
        requireThat(
          r.proposer !== actor,
          "agreement",
          "Votre accord à deux est nécessaire.",
        );
        if (action === "decline") {
          r.status = "declined";
          return;
        }
        if (action === "later") {
          requireThat(
            r.status === "pending" && Number.isFinite(at) && at! > now(),
            "past",
            "Choisis un moment à venir.",
          );
          r.status = "counter";
          r.proposer = actor;
          r.proposedAt = at;
          return;
        }
        r.startAt = r.proposedAt ?? now();
        r.endAt = r.startAt + r.hours * 3_600_000;
        r.status = "active";
      }),
    saveChatDraft: (id: string, body: string, clientId: string) =>
      change((data) => {
        const r = room(data, id);
        requireThat(
          roomPhase(r, now()) === "open",
          "closed",
          "L’écriture n’est pas disponible pour ce temps.",
        );
        requireThat(
          body.length <= 4000,
          "length",
          "Un message peut contenir jusqu’à 4 000 caractères.",
        );
        r.drafts[actor] = body ? { id: clientId, body } : null;
      }),
    send: (id: string, clientId: string, body: string) =>
      change((data) => {
        const r = room(data, id);
        requireThat(
          roomPhase(r, now()) === "open",
          "closed",
          "Ce temps est terminé ou n’est pas encore ouvert.",
        );
        if (r.chat.some((m) => m.id === clientId && m.author === actor)) {
          r.drafts[actor] = null;
          return;
        }
        validateBody(body);
        requireThat(
          body.length <= 4000,
          "length",
          "Un message peut contenir jusqu’à 4 000 caractères.",
        );
        options.fault?.("send", "before");
        r.chat.push({ id: clientId, author: actor, body, at: now() });
        r.drafts[actor] = null;
      }).then(() => {
        options.fault?.("send", "after");
      }),
    close: (id: string, action: "propose" | "accept" | "keep" | "withdraw") =>
      change((data) => {
        const r = room(data, id);
        requireThat(
          roomPhase(r, now()) === "open",
          "closed",
          "Ce temps n’est plus ouvert.",
        );
        if (action === "propose") {
          requireThat(
            !r.closeRequestedBy,
            "state",
            "Une proposition de clôture existe déjà.",
          );
          r.closeRequestedBy = actor;
        }
        if (action === "accept") {
          requireThat(
            r.closeRequestedBy === other(actor),
            "agreement",
            "La clôture demande votre accord à deux.",
          );
          r.status = "closed";
          r.closedReason = "mutual";
        }
        if (action === "keep") {
          requireThat(
            r.closeRequestedBy === other(actor),
            "state",
            "Aucune proposition à accepter.",
          );
          delete r.closeRequestedBy;
        }
        if (action === "withdraw") {
          requireThat(
            r.closeRequestedBy === actor,
            "owner",
            "Tu ne peux retirer que ta proposition.",
          );
          delete r.closeRequestedBy;
        }
      }),
  };
}
export type MessagesService = ReturnType<typeof createMessagesService>;
