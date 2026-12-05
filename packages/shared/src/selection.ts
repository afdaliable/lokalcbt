import { seededRng, shuffle } from "./random";
import type { QuestionType } from "./scoring";

export type SelectionRule = {
  bank_id: string;
  count: number;
  tags?: readonly string[];
  types?: readonly QuestionType[];
};

type Item = { questionId: string; stimulusId?: string | null };

export type SelectionCandidate = Item & {
  bankId: string;
  tags: readonly string[];
  type: QuestionType;
};

export type SelectionWarning = {
  ruleIndex: number;
  bankId: string;
  requested: number;
  available: number;
};

export function matchesSelectionRule(
  rule: Omit<SelectionRule, "count">,
  question: SelectionCandidate,
): boolean {
  return (
    question.bankId === rule.bank_id &&
    (!rule.tags?.length || rule.tags.some((tag) => question.tags.includes(tag))) &&
    (!rule.types?.length || rule.types.includes(question.type))
  );
}

export function selectQuestions(
  rules: readonly SelectionRule[],
  pool: readonly SelectionCandidate[],
  seed: string,
): { questionIds: string[]; warnings: SelectionWarning[] } {
  const selected = new Set<string>();
  const warnings: SelectionWarning[] = [];
  const rng = seededRng(`${seed}:selection`);
  const candidatesById = new Map(pool.map((question) => [question.questionId, question]));
  const candidates = [...candidatesById.values()];
  rules.forEach((rule, ruleIndex) => {
    const available = candidates.filter(
      (q) => !selected.has(q.questionId) && matchesSelectionRule(rule, q),
    );
    if (available.length < rule.count) {
      warnings.push({
        ruleIndex,
        bankId: rule.bank_id,
        requested: rule.count,
        available: available.length,
      });
    }
    for (const { questionId } of shuffle(available, rng).slice(0, rule.count)) {
      selected.add(questionId);
    }
  });

  const items = candidates.filter((q) => selected.has(q.questionId));
  return { questionIds: buildItemOrder(items, { shuffleQuestions: true }, seed), warnings };
}

export function buildItemOrder(
  items: readonly Item[],
  { shuffleQuestions }: { shuffleQuestions: boolean },
  seed: string,
): string[] {
  const groups: string[][] = [];
  const byStimulus = new Map<string, string[]>();
  for (const { questionId, stimulusId } of items) {
    const group = stimulusId == null ? undefined : byStimulus.get(stimulusId);
    if (group) {
      group.push(questionId);
    } else {
      const newGroup = [questionId];
      groups.push(newGroup);
      if (stimulusId != null) byStimulus.set(stimulusId, newGroup);
    }
  }
  return (shuffleQuestions ? shuffle(groups, seededRng(seed)) : groups).flat();
}

export function buildOptionOrder(
  question: { questionId: string; type: QuestionType; options: unknown },
  { shuffleOptions }: { shuffleOptions: boolean },
  seed: string,
): string[] {
  if (question.type === "essay" || question.type === "short_answer") return [];
  const options =
    question.type === "matching"
      ? (question.options as { right?: unknown } | null)?.right
      : question.options;
  const ids = Array.isArray(options)
    ? options.flatMap((option) => (typeof option?.id === "string" ? [option.id as string] : []))
    : [];
  return shuffleOptions ? shuffle(ids, seededRng(`${seed}:${question.questionId}`)) : ids;
}
