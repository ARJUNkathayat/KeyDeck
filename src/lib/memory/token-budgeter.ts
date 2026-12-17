export interface BudgetTurn {
  role: "system" | "user" | "assistant";
  content: string;
  images?: string[];
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 3.5) + 4;
}

export function buildBudgetedMessages(params: {
  systemBase: string;
  pinnedFacts: string[];
  rollingSummary?: string;
  history: Array<{
    role: "user" | "assistant" | "system";
    content: string;
    images?: string[];
  }>;
  contextWindow: number;
  maxOutputTokens: number;
}): BudgetTurn[] {
  const safetyMargin = Math.max(512, Math.floor(params.contextWindow * 0.1));
  const inputBudget = Math.max(
    1_500,
    params.contextWindow - params.maxOutputTokens - safetyMargin
  );

  const factBlock =
    params.pinnedFacts.length > 0
      ? `\n\nPinned Facts (always follow):\n${params.pinnedFacts
          .map((f) => `- ${f}`)
          .join("\n")}`
      : "";

  const summaryBlock = params.rollingSummary?.trim()
    ? `\n\nRolling Summary of Earlier Conversation:\n${params.rollingSummary.trim()}`
    : "";

  const fullSystem = `${params.systemBase}${factBlock}${summaryBlock}`.trim();
  const systemTurn: BudgetTurn | null = fullSystem
    ? { role: "system", content: fullSystem }
    : null;

  let usedTokens = systemTurn ? estimateTokens(systemTurn.content) : 0;

  const nonSystemTurns = params.history.filter(
    (
      m
    ): m is {
      role: "user" | "assistant";
      content: string;
      images?: string[];
    } =>
      (m.role === "user" || m.role === "assistant") &&
      typeof m.content === "string" &&
      m.content.trim().length > 0
  );

  const selectedReversed: BudgetTurn[] = [];
  for (let i = nonSystemTurns.length - 1; i >= 0; i--) {
    const turn = nonSystemTurns[i];
    // Only attach raw images for the most recent 2 turns to keep payloads lean
    const attachImages =
      turn.images?.length && i >= nonSystemTurns.length - 2
        ? turn.images
        : undefined;
    const imageCost = attachImages ? attachImages.length * 600 : 0;
    const cost = estimateTokens(turn.content) + imageCost;

    // Always include the latest user turn (truncate gracefully if absurdly huge)
    if (i === nonSystemTurns.length - 1 && usedTokens + cost > inputBudget) {
      const remainingChars = Math.max(
        800,
        Math.floor((inputBudget - usedTokens - imageCost) * 3.2)
      );
      selectedReversed.push({
        role: turn.role,
        content: turn.content.slice(-remainingChars),
        ...(attachImages ? { images: attachImages } : {}),
      });
      break;
    }

    if (usedTokens + cost > inputBudget) {
      break;
    }

    usedTokens += cost;
    selectedReversed.push({
      role: turn.role,
      content: turn.content,
      ...(attachImages ? { images: attachImages } : {}),
    });
  }

  const ordered = selectedReversed.reverse();
  return systemTurn ? [systemTurn, ...ordered] : ordered;
}
