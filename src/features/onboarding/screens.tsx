import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  AppState,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  TextInput,
  View,
} from "react-native";

import {
  BackHeader,
  Button,
  CodeField,
  Copy,
  Field,
  Icon,
  IconButton,
  Notice,
  Pair,
  Screen,
  Sheet,
  Signature,
  Title,
  styles,
} from "@/components/unsaid/ui";
import { radius, useUnsaidTheme } from "@/theme";

import { destination, normalizeEmail, validEmail } from "./model";
import { DEMO_AUTH_CODE } from "./mock-service";
import {
  readNotificationPermission,
  requestNotificationPermission,
} from "./notifications";
import { useOnboarding, useRequest } from "./provider";

function closeSheet(fallback: "/account" | "/link" | "/space") {
  Keyboard.dismiss();
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}

function enterSpace() {
  Keyboard.dismiss();
  if (router.canDismiss()) router.dismissAll();
  router.replace("/space");
}

export function WelcomeScreen() {
  const { session, setMode, setEmail, setChallenge } = useOnboarding();
  const { colors } = useUnsaidTheme();
  if (session) return <Redirect href={destination(session)} />;
  const enter = (mode: "create" | "return") => {
    setMode(mode);
    setEmail("");
    setChallenge(null);
    router.push({ pathname: "/account", params: { mode } });
  };
  return (
    <Screen
      welcome
      header={
        <>
          <Signature />
          <View
            style={{
              backgroundColor: colors.surface,
              borderRadius: radius.full,
              paddingHorizontal: 10,
              paddingVertical: 5,
            }}
          >
            <Copy variant="label" style={{ color: colors.primary }}>
              Rien que vous
            </Copy>
          </View>
        </>
      }
      actions={
        <>
          <Button onPress={() => enter("create")}>Créer notre espace</Button>
          <Pressable
            accessibilityRole="button"
            onPress={() => enter("return")}
            style={{ minHeight: 36, paddingVertical: 8, alignItems: "center" }}
            hitSlop={6}
          >
            <Copy variant="small">Déjà un compte ? Se connecter</Copy>
          </Pressable>
        </>
      }
    >
      <Image
        source={require("@/assets/onboarding/welcome-couple.png")}
        style={{ width: "100%", height: 320 }}
        contentFit="contain"
        accessible={false}
      />
      <Copy variant="welcome" accessibilityRole="header">
        {"Un peu plus\nprès de toi."}
      </Copy>
      <Copy muted>
        Les mots qu’on garde. Les moments qu’on partage. Un espace rien qu’à
        vous.
      </Copy>
    </Screen>
  );
}

export function AccountScreen() {
  const state = useOnboarding();
  const params = useLocalSearchParams<{ mode?: string }>();
  const mode = params.mode === "return" ? "return" : state.mode;
  const { colors } = useUnsaidTheme();
  const request = useRequest();
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  if (state.session?.name)
    return <Redirect href={destination(state.session)} />;
  const submit = () => {
    if (state.session) {
      Keyboard.dismiss();
      router.push("/name");
      return;
    }
    if (!validEmail(state.email)) {
      request.setError("Vérifie ton adresse e-mail pour recevoir le code.");
      input.current?.focus();
      return;
    }
    if (
      state.challenge?.email === normalizeEmail(state.email) &&
      state.challenge.expiresAt > Date.now()
    ) {
      Keyboard.dismiss();
      router.push("/code");
      return;
    }
    void request.run(
      async () => {
        const challenge = await state.service.requestCode(state.email, mode);
        state.setChallenge(challenge);
        state.setEmail(challenge.email);
        state.setMode(mode);
      },
      () => {
        Keyboard.dismiss();
        router.push("/code");
      },
    );
  };
  const back = () =>
    void request.run(
      async () => {
        if (state.session) await state.service.signOut();
        state.setSession(null);
      },
      () => router.replace("/"),
    );
  return (
    <Screen
      header={
        <BackHeader
          label="Ton compte"
          onBack={back}
          disabled={request.pending}
        />
      }
      actions={
        <Button onPress={submit} busy={request.pending}>
          {request.pending
            ? "Envoi en cours…"
            : state.session
              ? "Continuer"
              : "Recevoir un code"}
        </Button>
      }
    >
      <Title subtitle="Une adresse e-mail et vous voilà plus proches.">
        {"Ton espace\ncommence ici."}
      </Title>
      <View
        style={[
          styles.heroCard,
          {
            backgroundColor: colors.blush,
            minHeight: 184,
            padding: 16,
            gap: 16,
          },
        ]}
      >
        <View
          style={{
            width: 72,
            height: 72,
            backgroundColor: colors.primary,
            borderRadius: 21,
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <Image
            source={require("@/assets/brand/logo-white.svg")}
            style={{ width: 48, height: 48 }}
            contentFit="contain"
            accessible={false}
          />
        </View>
        <Copy variant="h3" style={{ textAlign: "center" }}>
          Une place pour vos mots.
        </Copy>
      </View>
      <Field
        label="Ton adresse e-mail"
        placeholder="alex@example.com"
        value={state.email || state.session?.email}
        onChangeText={(value) => {
          state.setEmail(value);
          request.setError("");
        }}
        inputRef={input}
        error={request.error}
        editable={!request.pending && !state.session}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        keyboardType="email-address"
        maxLength={254}
        returnKeyType="go"
        onSubmitEditing={submit}
      />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Icon name="lock" size={18} color={colors.muted} />
        <Copy variant="small" muted style={{ flex: 1 }}>
          Ton adresse sert à retrouver ton espace.
        </Copy>
      </View>
      <Copy variant="caption" muted>
        Version de démonstration : aucun e-mail n’est envoyé.
        {mode === "return" ? " Compte à essayer : retour@example.com." : ""}
      </Copy>
    </Screen>
  );
}

export function CodeScreen() {
  const state = useOnboarding();
  const request = useRequest();
  const [code, setCode] = useState("");
  const [resent, setResent] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!state.challenge) return <Redirect href={destination(state.session)} />;
  const challenge = state.challenge;
  const cooldown = Math.max(0, Math.ceil((challenge.resendAt - now) / 1000));
  const submit = () => {
    if (code.length !== 6) {
      request.setError("Saisis les 6 chiffres de ton code.");
      return;
    }
    void request.run(
      async () => {
        const session = await state.service.verifyCode(challenge, code);
        state.setSession(session);
        return session;
      },
      (session) => {
        Keyboard.dismiss();
        if (!session.name) router.replace("/name");
        else if (session.partner) enterSpace();
        else router.dismissTo("/link");
      },
    );
  };
  const resend = () =>
    void request.run(
      async () => {
        const next = await state.service.requestCode(
          challenge.email,
          state.mode,
        );
        state.setChallenge(next);
      },
      () => {
        setCode("");
        setResent(true);
        setNow(Date.now());
      },
    );
  return (
    <Sheet
      title="Le code pour entrer"
      busy={request.pending}
      onClose={() => closeSheet("/account")}
    >
      <Copy variant="small" muted>
        Saisis les 6 chiffres envoyés à {challenge.email}.
      </Copy>
      <CodeField
        value={code}
        onChange={(value) => {
          setCode(value);
          request.setError("");
          setResent(false);
        }}
        error={request.error}
        disabled={request.pending}
      />
      {resent && <Notice>Un nouveau code a été envoyé.</Notice>}
      <Button onPress={submit} busy={request.pending}>
        {request.pending
          ? "Vérification…"
          : state.mode === "return"
            ? "Retrouver mon espace"
            : "Continuer"}
      </Button>
      <Button
        neutral
        disabled={request.pending || cooldown > 0}
        onPress={resend}
      >
        {cooldown > 0 ? `Renvoyer le code · ${cooldown} s` : "Renvoyer le code"}
      </Button>
      <Copy variant="caption" muted>
        Code de démonstration : {DEMO_AUTH_CODE}. Aucun e-mail n’est envoyé.
      </Copy>
    </Sheet>
  );
}

export function NameScreen() {
  const state = useOnboarding();
  const request = useRequest();
  const [name, setName] = useState(state.session?.name ?? "");
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  if (!state.session) return <Redirect href="/account" />;
  const submit = () =>
    void request.run(
      async () => {
        const session = await state.service.saveName(name);
        state.setSession(session);
      },
      () => {
        Keyboard.dismiss();
        router.dismissTo("/link");
      },
    );
  return (
    <Sheet
      title="Comment t’appeler ?"
      busy={request.pending}
      onClose={() => closeSheet("/account")}
    >
      <Copy variant="small" muted>
        Ton prénom accompagne tes mots et tes contributions.
      </Copy>
      <Field
        label="Ton prénom"
        placeholder="Alex"
        value={name}
        onChangeText={(value) => {
          setName(value);
          request.setError("");
        }}
        inputRef={input}
        error={request.error}
        editable={!request.pending}
        autoComplete="given-name"
        autoCapitalize="words"
        maxLength={40}
        returnKeyType="done"
        onSubmitEditing={submit}
      />
      <Button onPress={submit} busy={request.pending}>
        {request.pending ? "Enregistrement…" : "Continuer"}
      </Button>
    </Sheet>
  );
}

export function LinkScreen() {
  const state = useOnboarding();
  const request = useRequest();
  const { colors } = useUnsaidTheme();
  const [noRequest, setNoRequest] = useState(false);
  if (!state.session?.name || state.session.partner)
    return <Redirect href={destination(state.session)} />;
  const session = state.session;
  const invite = () =>
    void request.run(
      async () => {
        const next = await state.service.createInvitation();
        state.setSession(next);
      },
      () =>
        router.push({ pathname: "/invitation", params: { kind: "invite" } }),
    );
  const check = () =>
    void request.run(
      async () => {
        const partner = await state.service.checkPendingInvitation();
        state.setCandidate(partner);
        return partner;
      },
      (partner) => {
        if (partner) router.push("/confirm");
        else setNoRequest(true);
      },
    );
  const signOut = () =>
    void request.run(
      async () => {
        await state.service.signOut();
        state.setSession(null);
        state.setChallenge(null);
        state.setCandidate(null);
      },
      () => router.replace("/"),
    );
  return (
    <Screen
      header={
        <BackHeader
          label="À deux"
          onBack={signOut}
          disabled={request.pending}
        />
      }
      actions={
        <>
          <Button onPress={invite} busy={request.pending}>
            Inviter mon partenaire
          </Button>
          <Button
            neutral
            disabled={request.pending}
            onPress={() =>
              router.push({ pathname: "/invitation", params: { kind: "join" } })
            }
          >
            J’ai reçu un code
          </Button>
        </>
      }
    >
      <Title subtitle="Reliez vos espaces pour commencer votre histoire.">
        {"Vous deux.\nRien que vous."}
      </Title>
      <View style={[styles.heroCard, { backgroundColor: colors.blush }]}>
        <Pair name={session.name} />
      </View>
      {session.invitationCode && (
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Icon name="clock" size={18} color={colors.muted} />
            <Copy variant="small" muted style={{ flex: 1 }}>
              Ton invitation attend Sam. Le code reste disponible.
            </Copy>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: request.pending }}
            disabled={request.pending}
            onPress={check}
            style={{
              backgroundColor: colors.surface,
              borderRadius: 20,
              minHeight: 88,
              padding: 16,
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
            }}
          >
            <Icon name="users" size={24} color={colors.primary} />
            <View style={{ flex: 1, gap: 4 }}>
              <Copy variant="h3">Vérifier notre lien</Copy>
              <Copy variant="small" muted>
                Retrouver sa demande de connexion.
              </Copy>
            </View>
          </Pressable>
        </View>
      )}
      {noRequest && (
        <Notice>
          Ton invitation attend encore une réponse. Tu pourras vérifier à
          nouveau.
        </Notice>
      )}
      {!!request.error && <Notice error>{request.error}</Notice>}
    </Screen>
  );
}

export function InvitationScreen() {
  const state = useOnboarding();
  const { kind } = useLocalSearchParams<{ kind?: string }>();
  const invite = kind === "invite";
  const request = useRequest();
  const { colors } = useUnsaidTheme();
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  if (!state.session?.name || state.session.partner)
    return <Redirect href={destination(state.session)} />;
  if (invite && !state.session.invitationCode) return <Redirect href="/link" />;
  const check = () =>
    void request.run(
      async () => {
        const partner = await state.service.checkInvitation(code);
        state.setCandidate(partner);
      },
      () => {
        Keyboard.dismiss();
        router.replace("/confirm");
      },
    );
  const copy = () =>
    void request.run(
      async () => {
        if (!(await Clipboard.setStringAsync(state.session!.invitationCode!)))
          throw new Error("Clipboard failed");
      },
      () => setCopied(true),
    );
  return (
    <Sheet
      title="Un lien pour vous deux"
      busy={request.pending}
      onClose={() => closeSheet("/link")}
    >
      <View style={{ gap: 12 }}>
        <Copy variant="small" muted>
          {invite
            ? "Transmets ce code à Sam pour relier vos espaces."
            : "Saisis le code transmis par Sam."}
        </Copy>
        {invite ? (
          <View
            style={{
              backgroundColor: colors.blush,
              padding: 20,
              minHeight: 112,
              borderRadius: 24,
              alignItems: "center",
              justifyContent: "center",
              gap: 12,
            }}
          >
            <Copy
              variant="welcome"
              selectable
              style={{ color: colors.primary }}
            >
              {state.session.invitationCode}
            </Copy>
            <Copy variant="label" muted>
              Code d’invitation
            </Copy>
          </View>
        ) : (
          <Field
            label="Code d’invitation"
            placeholder="S0LEIL"
            value={code}
            onChangeText={(value) => {
              setCode(value.toUpperCase());
              request.setError("");
            }}
            editable={!request.pending}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={6}
            onSubmitEditing={check}
            returnKeyType="go"
            error={request.error}
          />
        )}
        {invite && !!request.error && (
          <Notice error>
            Le code n’a pas pu être copié. Réessaie ou sélectionne-le pour le
            copier.
          </Notice>
        )}
        {copied && (
          <Notice>Le code est copié. Ton invitation reste disponible.</Notice>
        )}
        <Button onPress={invite ? copy : check} busy={request.pending}>
          {invite
            ? copied
              ? "Copier à nouveau"
              : "Copier le code"
            : "Vérifier le code"}
        </Button>
      </View>
      {!invite && (
        <Copy variant="caption" muted>
          Invitation de démonstration : S0LEIL.
        </Copy>
      )}
    </Sheet>
  );
}

export function ConfirmScreen() {
  const state = useOnboarding();
  const request = useRequest();
  if (!state.session?.name)
    return <Redirect href={destination(state.session)} />;
  if (!state.candidate) return <Redirect href="/link" />;
  const partner = state.candidate;
  const confirm = () =>
    void request.run(async () => {
      const session = await state.service.linkPartner(partner);
      state.setSession(session);
    }, enterSpace);
  return (
    <Sheet
      centered
      title={`C’est bien ${partner.name} ?`}
      busy={request.pending}
      onClose={() => closeSheet("/link")}
    >
      <Pair name={state.session.name} partner={partner.name} separate />
      <Copy variant="small" muted>
        Vos souvenirs seront communs. Ton Journal restera personnel, sauf pour
        les pages que tu choisiras de partager.
      </Copy>
      {!!request.error && <Notice error>{request.error}</Notice>}
      <Button busy={request.pending} onPress={confirm}>
        {request.pending ? "Connexion de vos espaces…" : "Relier nos espaces"}
      </Button>
      <Button
        neutral
        disabled={request.pending}
        onPress={() => closeSheet("/link")}
      >
        Revenir
      </Button>
    </Sheet>
  );
}

export function NotificationsScreen() {
  const state = useOnboarding();
  const request = useRequest();
  const { colors } = useUnsaidTheme();
  const [denied, setDenied] = useState(
    state.session?.notifications === "denied",
  );
  const returningFromSettings = useRef(false);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (status) => {
      if (status !== "active" || !returningFromSettings.current) return;
      returningFromSettings.current = false;
      void request.run(
        async () => {
          const permission = await readNotificationPermission();
          const session =
            await state.service.saveNotificationChoice(permission);
          state.setSession(session);
          return permission;
        },
        (permission) => {
          setDenied(permission === "denied");
          if (permission === "granted") closeSheet("/space");
        },
      );
    });
    return () => subscription.remove();
  }, [request, state]);
  if (!state.session?.partner)
    return <Redirect href={destination(state.session)} />;
  const later = () =>
    void request.run(
      async () => {
        const session = await state.service.saveNotificationChoice(
          denied ? "denied" : "later",
        );
        state.setSession(session);
      },
      () => closeSheet("/space"),
    );
  const allow = () =>
    void request.run(
      async () => {
        const permission = await requestNotificationPermission();
        const session = await state.service.saveNotificationChoice(permission);
        state.setSession(session);
        return permission;
      },
      (permission) => {
        if (permission === "granted") closeSheet("/space");
        else setDenied(true);
      },
    );
  return (
    <Sheet
      title="Un signal, au bon moment"
      busy={request.pending}
      onClose={later}
    >
      <View
        style={{
          minHeight: 92,
          borderRadius: 24,
          backgroundColor: colors.blush,
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <Icon name="bell" size={36} color={colors.primary} />
      </View>
      <Copy>
        Pour les dépôts de messages, les demandes de lecture et les pages
        partagées.
      </Copy>
      <Copy variant="small" muted>
        Un message encore invisible ne montre jamais son texte dans l’aperçu de
        notification.
      </Copy>
      {denied && (
        <Notice>
          {Platform.OS === "web"
            ? "Les notifications se règlent dans l’application mobile. Tu peux continuer ici sans les activer."
            : "Les alertes sont bloquées sur ton téléphone. Tu peux les autoriser dans ses réglages."}
        </Notice>
      )}
      {!!request.error && <Notice error>{request.error}</Notice>}
      {denied && Platform.OS !== "web" ? (
        <Button
          onPress={() =>
            void request.run(async () => {
              returningFromSettings.current = true;
              try {
                await Linking.openSettings();
              } catch (error) {
                returningFromSettings.current = false;
                throw error;
              }
            })
          }
          busy={request.pending}
        >
          Ouvrir les réglages
        </Button>
      ) : (
        <Button onPress={allow} busy={request.pending} disabled={denied}>
          Autoriser les notifications
        </Button>
      )}
      <Button neutral disabled={request.pending} onPress={later}>
        Plus tard
      </Button>
    </Sheet>
  );
}

/** Arrival boundary of journey 01. Message authoring and other destinations belong to later journeys. */
export function SpaceScreen() {
  const state = useOnboarding();
  const { colors } = useUnsaidTheme();
  const opened = useRef(false);
  useEffect(() => {
    if (
      state.session?.partner &&
      state.session.notifications === "unasked" &&
      !opened.current
    ) {
      opened.current = true;
      router.push("/notifications");
    }
  }, [state.session]);
  if (!state.session?.partner)
    return <Redirect href={destination(state.session)} />;
  return (
    <Screen
      header={
        <>
          <Signature />
          <IconButton
            name="bell"
            label="Préférences de notification"
            onPress={() => router.push("/notifications")}
          />
          <Pair
            name={state.session.name}
            partner={state.session.partner.name}
            compact
          />
        </>
      }
    >
      <Title subtitle="Tout ne se dit pas tout de suite.">
        {"Des mots\npour vous deux."}
      </Title>
      <View
        style={{
          backgroundColor: colors.surface,
          borderRadius: 28,
          padding: 24,
          gap: 16,
          alignItems: "center",
        }}
      >
        <Icon name="message" size={48} color={colors.primary} />
        <Copy variant="h2" style={{ textAlign: "center" }}>
          Une place pour vos mots.
        </Copy>
        <Copy variant="small" muted style={{ textAlign: "center" }}>
          Le premier message peut commencer ici.
        </Copy>
      </View>
    </Screen>
  );
}
