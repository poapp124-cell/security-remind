export type NewsRegion = "JP" | "GLOBAL" | "DOMESTIC";

export const ARCHIVE_IMPORTANCE_THRESHOLD = 85;
export const GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD = 92;

export function archiveImportanceThreshold(region: NewsRegion) {
  return region === "GLOBAL"
    ? GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD
    : ARCHIVE_IMPORTANCE_THRESHOLD;
}

export function isImportantArchiveArticle(
  region: NewsRegion,
  score: number | null | undefined,
) {
  return score !== null && score !== undefined && score >= archiveImportanceThreshold(region);
}
