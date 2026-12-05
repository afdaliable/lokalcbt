type Item = { id: string; maxPoints: number; options?: { ids: string[]; correctId: string } };
type Participant = {
  id: string;
  total: number;
  responses: Record<string, { points: number; value?: unknown } | undefined>;
};

const mean = (scores: number[]) =>
  scores.length ? scores.reduce((sum, n) => sum + n, 0) / scores.length : null;
const thresholdValue = (value: number) => Number(value.toPrecision(14));
const variance = (scores: number[]) => {
  const average = mean(scores) ?? 0;
  return mean(scores.map((n) => (n - average) ** 2)) ?? 0;
};

function reliability(items: Item[], participants: Participant[]) {
  const columns = items.map((item) =>
    participants.flatMap(({ responses }) => {
      const response = responses[item.id];
      return response ? [response.points] : [];
    }),
  );
  const dichotomous = columns.every((column, i) =>
    column.every((score) => score === 0 || score === items[i]?.maxPoints),
  );
  const method = dichotomous ? ("KR-20" as const) : ("alpha" as const);
  const k = items.length;
  if (k < 2 || columns.some((column) => column.length !== participants.length))
    return { method, value: null };
  const totalVariance = variance(
    dichotomous
      ? participants.map(({ responses }) =>
          items.reduce(
            (sum, item) => sum + Number(responses[item.id]?.points === item.maxPoints),
            0,
          ),
        )
      : participants.map(({ total }) => total),
  );
  const itemVariance = columns.reduce((sum, column, i) => {
    if (!dichotomous) return sum + variance(column);
    const p = (mean(column) ?? 0) / (items[i]?.maxPoints ?? 1);
    return sum + p * (1 - p);
  }, 0);
  return {
    method,
    value: totalVariance ? (k / (k - 1)) * (1 - itemVariance / totalVariance) : null,
  };
}

export function analyzeItems(items: Item[], participants: Participant[]) {
  const ranked = [...participants].sort((a, b) => b.total - a.total || a.id.localeCompare(b.id));
  const groupSize = Math.max(1, Math.ceil(0.27 * ranked.length));
  const top = ranked.slice(0, groupSize);
  const bottom = ranked.slice(-groupSize);
  return {
    reliability: reliability(items, participants),
    items: items.map((item) => {
      const given = ranked.flatMap(({ responses }) => {
        const response = responses[item.id];
        return response ? [response] : [];
      });
      const ratio = (group: Participant[]) =>
        mean(
          group.flatMap(({ responses }) => {
            const response = responses[item.id];
            return response ? [response.points / item.maxPoints] : [];
          }),
        );
      const difficulty = mean(given.map(({ points }) => points / item.maxPoints));
      const upper = ratio(top);
      const lower = ratio(bottom);
      const discrimination = upper === null || lower === null ? null : upper - lower;
      const p = difficulty === null ? null : thresholdValue(difficulty);
      const d =
        upper === null || lower === null ? null : thresholdValue(upper) - thresholdValue(lower);
      const categoryD = d === null ? null : thresholdValue(d);
      const difficultyCategory =
        p === null ? null : p > 0.7 ? "Mudah" : p < 0.3 ? "Sukar" : "Sedang";
      const discriminationCategory =
        categoryD === null
          ? null
          : categoryD >= 0.4
            ? "Baik"
            : categoryD >= 0.2
              ? "Cukup"
              : "Jelek";
      const options = item.options
        ? [...item.options.ids, null].map((id) => {
            const validIds = item.options?.ids ?? [];
            const selected = given.filter(({ value }) =>
              id === null ? typeof value !== "string" || !validIds.includes(value) : value === id,
            ).length;
            const percent = given.length ? (selected / given.length) * 100 : 0;
            return {
              id,
              percent,
              dead: id !== null && id !== item.options?.correctId && percent < 5,
            };
          })
        : [];
      // Negative D overrides everything; good D overrides distractor/difficulty concerns.
      // Otherwise retain only sufficient D, medium difficulty and no dead distractor.
      const recommendation =
        categoryD === null
          ? null
          : categoryD < 0
            ? "Buang"
            : discriminationCategory === "Baik" ||
                (discriminationCategory === "Cukup" &&
                  difficultyCategory === "Sedang" &&
                  !options.some((o) => o.dead))
              ? "Pertahankan"
              : "Revisi";
      return {
        id: item.id,
        count: given.length,
        difficulty,
        difficultyCategory,
        discrimination,
        discriminationCategory,
        problematic: categoryD !== null && categoryD < 0,
        options,
        recommendation,
      };
    }),
  };
}
