import { useState } from "react";
import { Pressable, View } from "react-native";
import { Button, Copy, IconButton, Notice } from "@/components/unsaid/ui";
import { useUnsaidTheme } from "@/theme";
import { useMessages } from "./provider";
import { day, evening, zone, utcOffset } from "./date";

export function Calendar({
  initial,
  onConfirm,
  memory = false,
  onClear,
}: {
  initial?: number;
  onConfirm: (at: number) => void;
  memory?: boolean;
  onClear?: () => void;
}) {
  const { now } = useMessages();
  const [selected, setSelected] = useState(
    () => new Date(initial ?? (memory ? now : evening(1))),
  );
  const [chosenDay, setChosenDay] = useState(!memory || initial !== undefined);
  const [month, setMonth] = useState(
    () => new Date(selected.getFullYear(), selected.getMonth(), 1),
  );
  const [hour, setHour] = useState(selected.getHours() === 21 ? 21 : 20);
  const { colors } = useUnsaidTheme();
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const offset = (month.getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const at = new Date(
    selected.getFullYear(),
    selected.getMonth(),
    selected.getDate(),
    memory ? 12 : hour,
  ).getTime();
  const future = at > now;
  const pastMonth =
    month.getFullYear() * 12 + month.getMonth() <=
    today.getFullYear() * 12 + today.getMonth();
  return (
    <>
      <Copy variant="small" muted>
        Choisis un jour, puis confirme ton choix.
      </Copy>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <IconButton
          name="back"
          label="Mois précédent"
          soft
          disabled={!memory && pastMonth}
          onPress={() =>
            setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))
          }
        />
        <Copy
          variant="h3"
          style={{ flex: 1, textAlign: "center", textTransform: "capitalize" }}
        >
          {new Intl.DateTimeFormat("fr-FR", {
            month: "long",
            year: "numeric",
          }).format(month)}
        </Copy>
        <View style={{ transform: [{ rotate: "180deg" }] }}>
          <IconButton
            name="back"
            label="Mois suivant"
            soft
            onPress={() =>
              setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))
            }
          />
        </View>
      </View>
      <View style={{ flexDirection: "row" }}>
        {["L", "M", "M", "J", "V", "S", "D"].map((label, i) => (
          <Copy
            key={i}
            variant="small"
            muted
            style={{ flex: 1, textAlign: "center" }}
          >
            {label}
          </Copy>
        ))}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {Array.from({ length: 42 }, (_, index) => {
          const number = index - offset + 1;
          const date = new Date(month.getFullYear(), month.getMonth(), number);
          const valid = number > 0 && number <= days;
          const disabled = !memory && date < today;
          const chosen =
            chosenDay && date.toDateString() === selected.toDateString();
          return (
            <View
              key={index}
              style={{ width: "14.285714%", height: 44, alignItems: "center" }}
            >
              {valid && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={new Intl.DateTimeFormat("fr-FR", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  }).format(date)}
                  accessibilityState={{ selected: chosen, disabled }}
                  onPress={() => {
                    setSelected(date);
                    setChosenDay(true);
                  }}
                  disabled={disabled}
                  style={{
                    width: "95%",
                    maxWidth: 44,
                    height: 44,
                    borderRadius: 12,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: chosen ? colors.blush : "transparent",
                    opacity: disabled ? 0.4 : 1,
                  }}
                >
                  <Copy>{number}</Copy>
                </Pressable>
              )}
            </View>
          );
        })}
      </View>
      <Copy variant="small" style={{ color: colors.primary }}>
        {chosenDay
          ? `${day(at)} ${selected.getFullYear()}`
          : "Sans date précise"}
      </Copy>
      {!memory && (
        <>
          <View style={{ flexDirection: "row", gap: 12 }}>
            {[20, 21].map((h) => (
              <Pressable
                key={h}
                accessibilityRole="button"
                accessibilityState={{ selected: hour === h }}
                onPress={() => setHour(h)}
                style={{
                  flex: 1,
                  minHeight: 48,
                  borderRadius: 999,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: hour === h ? colors.blush : colors.soft,
                }}
              >
                <Copy variant="h3">{h}:00</Copy>
              </Pressable>
            ))}
          </View>
          <Copy variant="small" muted>
            {zone()} · {utcOffset(at)}
          </Copy>
          {!future && <Notice error>Choisis un moment à venir.</Notice>}
        </>
      )}
      <Button
        disabled={memory ? !chosenDay : !future}
        onPress={() => onConfirm(at)}
      >
        {memory
          ? chosenDay
            ? "Choisir cette date"
            : "Choisir un jour"
          : "Revenir au partage"}
      </Button>
      {memory && onClear && (
        <Button neutral onPress={onClear}>
          Sans date précise
        </Button>
      )}
    </>
  );
}
