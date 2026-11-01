import { emptyMemories, type MemoriesData } from "./model";
export const memoryScenarios = [
  "memories",
  "memories-empty",
  "memories-retry",
  "memories-permission",
] as const;
export type MemoryScenario = (typeof memoryScenarios)[number];
export function memoryFixture(scenario: MemoryScenario): {
  data: MemoriesData;
  path: string;
} {
  const data = emptyMemories();
  if (scenario === "memories")
    data.memories = [
      {
        id: "afternoon",
        author: "partner",
        title: "Un après-midi à nous",
        date: "2026-07-12",
        body: "On avait prévu une petite promenade. On a fini par passer tout l’après-midi ensemble.",
        photos: [
          {
            id: "blossoms",
            file: "blossoms-couple.png",
            width: 1086,
            height: 1448,
          },
        ],
        createdAt: new Date(2026, 9, 30, 18).getTime(),
        updatedAt: new Date(2026, 9, 30, 18).getTime(),
        details: [
          {
            author: "partner",
            body: "Je n’avais pas envie que la promenade se termine.",
            updatedAt: new Date(2026, 9, 30, 18).getTime(),
          },
        ],
      },
      {
        id: "getaway",
        author: "partner",
        title: "Notre première escapade",
        date: "2026-08-24",
        body: "Un train tôt le matin et toute une journée devant nous. Un moment qu’on aime retrouver.",
        photos: [],
        createdAt: new Date(2026, 9, 29, 18).getTime(),
        updatedAt: new Date(2026, 9, 29, 18).getTime(),
        details: [],
      },
    ];
  return { data, path: "/memories" };
}
