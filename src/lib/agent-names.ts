export const ANY_AGENT_LABEL = "Not sure / Any available agent";
export const OTHER_AGENT_LABEL = "Other";

export const AGENT_FIRST_NAMES = [
  "Eric",
  "Garrett",
  "Tina",
  "Bill",
  "Andrew",
  "Anissa",
  "John",
  "Katelyn",
  "Marvyn",
  "Ryan",
  "Stephanie",
  "Liz",
  "Travis",
  "BJ",
  "Abby",
  "Lorie",
] as const;

export type AgentFirstName = (typeof AGENT_FIRST_NAMES)[number];
