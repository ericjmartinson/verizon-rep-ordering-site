import { AGENT_FIRST_NAMES, ANY_AGENT_LABEL, type AgentFirstName } from "./agent-names";

const AGENT_EMAILS: Record<AgentFirstName, string> = {
  Eric: "eric@twenty7tech.com",
  Garrett: "garrett@twenty7tech.com",
  Tina: "tina@twenty7tech.com",
  Bill: "bill@twenty7tech.com",
  Andrew: "andrew@twenty7tech.com",
  Anissa: "anissa@twenty7tech.com",
  John: "john@twenty7tech.com",
  Katelyn: "katelyn@twenty7tech.com",
  Marvyn: "marvyn@twenty7tech.com",
  Ryan: "ryan@twenty7tech.com",
  Stephanie: "stephanie@twenty7tech.com",
  Liz: "liz@twenty7tech.com",
  Travis: "travis@twenty7tech.com",
  BJ: "bj@twenty7tech.com",
  Abby: "abby@twenty7tech.com",
  Lorie: "lorie@twenty7tech.com",
};

export type AssignedAgent = {
  name: string;
  email: string | null;
};

export function resolveAssignedAgent(
  selection: string,
  otherName: string,
): AssignedAgent {
  const trimmed = selection.trim();
  if (!trimmed || trimmed === ANY_AGENT_LABEL || trimmed === "any") {
    return { name: ANY_AGENT_LABEL, email: null };
  }
  if (trimmed === "Other") {
    const custom = otherName.trim().slice(0, 80);
    return { name: custom || "Other", email: null };
  }
  const match = AGENT_FIRST_NAMES.find(
    (name) => name.toLowerCase() === trimmed.toLowerCase(),
  );
  if (!match) {
    return { name: ANY_AGENT_LABEL, email: null };
  }
  return { name: match, email: AGENT_EMAILS[match] };
}
