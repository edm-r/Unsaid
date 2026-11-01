import { type JournalData } from "./model";
export const journalScenarios = [
  "journal",
  "journal-empty",
  "journal-received",
  "journal-retry",
] as const;
export type JournalScenario = (typeof journalScenarios)[number];
export function journalFixture(scenario: JournalScenario): {
  data: JournalData;
  path: string;
} {
  const at = new Date(2026, 9, 30, 18, 42).getTime();
  return {
    path: scenario === "journal-received" ? "/note/sam-page" : "/journal",
    data: {
      version: 1,
      notes:
        scenario === "journal-empty"
          ? []
          : [
              {
                id: "cafe",
                author: "self",
                title: "Le café du coin",
                body: "Je suis repassé devant notre café. J’ai pensé à notre première conversation, et j’ai souri tout seul.",
                createdAt: at,
                updatedAt: at,
                shared: false,
                reactions: [],
              },
              {
                id: "sam-page",
                author: "partner",
                title: "Les petits riens",
                body: "Aujourd’hui, j’ai gardé ton message vocal pour le réécouter en rentrant. C’était un petit morceau de toi dans ma journée.",
                createdAt: at - 82 * 60000,
                updatedAt: at - 82 * 60000,
                shared: true,
                reactions: [],
              },
            ],
    },
  };
}
