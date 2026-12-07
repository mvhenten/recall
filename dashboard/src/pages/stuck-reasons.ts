import type { Schemas } from "../api";
import { age } from "../format";
import { itemRoute } from "../work-queries";

type Card = Schemas["ItemCard"];
type Reason = {
  kind: "blocked" | "dependency" | "question" | "movement";
  why: string;
  clearsShort: string;
  clears: string;
  color: string;
  questionId?: number;
};
type Step = { kind: "answer"; question: Schemas["ItemQuestionPreview"] } | { kind: "assign" | "unblock"; text: string };

export const questionLink = (projectId: string | undefined, itemId: string, questionId?: number) => ({
  ...itemRoute(projectId, itemId),
  search: true as const,
  hash: questionId === undefined ? undefined : `question-${questionId}`,
  hashScrollIntoView: false,
  resetScroll: false,
});

// Upcoming stalls outrank the server's stall and are ordered by priority.
export const shownStall = ({ stall, upcoming }: Card, now = Date.now()) =>
  upcoming.find(({ at }) => Date.parse(at) <= now)?.stall ?? (stall.reason === "None" ? undefined : stall);

const movementReason = (item: Card["item"], elapsed: string): Omit<Reason, "kind" | "color"> => {
  const role = item.kind === "Story" ? "foreman" : "owner";
  if (item.kind === "Story" ? item.direction.kind === "None" : item.owner.kind === "Unowned") {
    return {
      why: `No ${role}, no movement for ${elapsed}`,
      clearsShort: "Assigning one clears it",
      clears: `Assigning ${role === "foreman" ? "a foreman" : "an owner"} clears it at once.`,
    };
  }
  if (item.kind === "Story" && item.direction.kind === "Inactive") {
    return {
      why: `Its foreman isn't running; no movement for ${elapsed}`,
      clearsShort: "Assign another foreman, or resume it",
      clears:
        "Assigning another foreman clears it at once. Resuming the session clears it only once that session is bound to this item or one of its tasks and is active.",
    };
  }
  return {
    why: `No movement for ${elapsed}`,
    clearsShort: "Clears with any change or bound-session activity",
    clears:
      "Clears with a change to it or any of its tasks (an assignment, a column move, an edit, a state change, a reference, a session binding) or with activity from a session bound to them. A note alone doesn't count.",
  };
};

export const stuckReasons = (card: Card, now: number) => {
  const { item, blockedBy, question, needsAssignment } = card;
  const why: Reason[] = [];
  const onYou: Step[] = [];
  const youOwnIt = item.kind !== "Story" && item.owner.kind === "Owned" && item.owner.owner.kind === "You";
  const story = item.kind === "Story";
  const { state } = item;
  const { count, first } = blockedBy;
  const stall = shownStall(card, now);

  if (state.state === "Blocked") {
    why.push({
      kind: "blocked",
      why: `Blocked: ${state.reason}`,
      clearsShort: "Clears only when it is unblocked",
      clears: "Only unblocking it clears this. Answering its questions or finishing what it waits on does not.",
      color: "--pm-state-blocked",
    });
  }
  if (first) {
    why.push({
      kind: "dependency",
      why: `Waiting on ${first.title}${count > 1 ? ` and ${count - 1} more` : ""}`,
      clearsShort: count === 1 ? "Clears when it is met or dropped" : `Clears when all ${count} are met or dropped`,
      clears: "Clears when every blocking item is met or dropped, or its Blocks link is removed.",
      color: "--pm-state-blocked",
    });
  }
  if (stall?.reason === "WaitingOnQuestion") {
    const waiting = `Waiting ${age(Date.parse(stall.since), now)}`;
    const role = story ? "foreman" : "owner";
    why.push({
      kind: "question",
      why: stall.toYou
        ? `${waiting} on your answer`
        : youOwnIt
          ? `${waiting} for an answer to your question`
          : `${waiting} on an answer to the ${role}'s question`,
      clearsShort: "Clears when it is answered or withdrawn",
      clears: `Clears when it is answered or withdrawn, or the item gets a new ${role}. Answering is not movement, so an item idle for an hour then shows No movement.`,
      color: "--pm-state-stalled",
      questionId: stall.questionId,
    });
  }
  if (stall?.reason === "NoMovement") {
    why.push({
      kind: "movement",
      ...movementReason(item, age(Date.parse(stall.since), now)),
      color: "--pm-state-stalled",
    });
  }

  if (question) onYou.push({ kind: "answer", question });
  if (needsAssignment) onYou.push({ kind: "assign", text: story ? "Assign a foreman" : "Assign an owner" });
  if (state.state === "Blocked" && youOwnIt) onYou.push({ kind: "unblock", text: "Unblock it once that is resolved" });
  return { why, onYou };
};
