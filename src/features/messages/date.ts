export const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export function day(at: number, timeZone?: string) {
  return new Intl.DateTimeFormat("fr-FR", {
    day: "numeric",
    month: "long",
    timeZone,
  }).format(at);
}
export function time(at: number, timeZone?: string) {
  return new Intl.DateTimeFormat("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(at);
}
export const moment = (at: number, timeZone?: string) =>
  `${day(at, timeZone)} · ${time(at, timeZone)}`;
export const duration = (hours: number) =>
  hours === 168 ? "7 jours" : `${hours} h`;
export function evening(offset: number, now = Date.now()) {
  const d = new Date(now);
  d.setDate(d.getDate() + offset);
  d.setHours(20, 0, 0, 0);
  return d.getTime();
}

export function utcOffset(at: number) {
  const minutes = -new Date(at).getTimezoneOffset();
  const value = Math.abs(minutes);
  return `UTC${minutes >= 0 ? "+" : "-"}${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
}
