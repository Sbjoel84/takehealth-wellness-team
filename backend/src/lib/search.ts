/**
 * Splits a search into words that must all match, so that "Ada Obi" finds a person whose
 * first and last names are stored separately.
 */
export const everyWord = <T>(search: string | undefined, match: (word: { contains: string; mode: "insensitive" }) => T[]) =>
  (search ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8)
    .map((word) => ({ OR: match({ contains: word, mode: "insensitive" }) }));
