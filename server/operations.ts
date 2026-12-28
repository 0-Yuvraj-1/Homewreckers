import crypto from "node:crypto";

export type OperationType = "Embed" | "Extract" | "Analyze";

export interface OperationRecord {
  id: string;
  timestamp: string;
  type: OperationType;
  filename: string;
  mode: string;
  dimensions: string;
  payloadBytes: number | null;
  psnrDb: number | null;
  suitabilityScore: number | null;
  sha256: string | null;
  durationMs: number;
  status: "Success" | "Error";
}

export interface AggregateStats {
  totalOperations: number;
  embedCount: number;
  extractCount: number;
  analyzeCount: number;
  averageSuitability: number | null;
  meanPsnrDb: number | null;
}

const MAX_HISTORY_PER_USER = 100;
const MAX_TRACKED_USERS = 1000;

// Strictly partitioned by verified Firebase UID — never shared across users.
const operationsByUser = new Map<string, OperationRecord[]>();

function assertOwnerId(ownerId: string): string {
  if (!ownerId || typeof ownerId !== "string") {
    throw new Error("Verified ownerId is required for operation storage.");
  }
  return ownerId;
}

export function recordOperation(
  ownerId: string,
  entry: Omit<OperationRecord, "id" | "timestamp">
): OperationRecord {
  const uid = assertOwnerId(ownerId);
  let bucket = operationsByUser.get(uid);
  if (!bucket) {
    if (operationsByUser.size >= MAX_TRACKED_USERS) {
      const oldestKey = operationsByUser.keys().next().value;
      if (oldestKey !== undefined) {
        operationsByUser.delete(oldestKey);
      }
    }
    bucket = [];
    operationsByUser.set(uid, bucket);
  }

  const record: OperationRecord = {
    id: crypto.randomUUID().slice(0, 8).toUpperCase(),
    timestamp: new Date().toISOString(),
    ...entry,
  };
  bucket.unshift(record);
  if (bucket.length > MAX_HISTORY_PER_USER) {
    bucket.length = MAX_HISTORY_PER_USER;
  }
  return record;
}

export function getOperations(ownerId: string): OperationRecord[] {
  const uid = assertOwnerId(ownerId);
  const bucket = operationsByUser.get(uid);
  return bucket ? [...bucket] : [];
}

export function clearOperations(ownerId: string): void {
  const uid = assertOwnerId(ownerId);
  operationsByUser.delete(uid);
}

export function getAggregateStats(ownerId: string): AggregateStats {
  const uid = assertOwnerId(ownerId);
  const bucket = operationsByUser.get(uid) ?? [];

  let embedCount = 0;
  let extractCount = 0;
  let analyzeCount = 0;
  let suitabilitySum = 0;
  let suitabilityCount = 0;
  let psnrSum = 0;
  let psnrCount = 0;

  for (const op of bucket) {
    if (op.type === "Embed") embedCount++;
    else if (op.type === "Extract") extractCount++;
    else if (op.type === "Analyze") analyzeCount++;

    if (op.suitabilityScore !== null) {
      suitabilitySum += op.suitabilityScore;
      suitabilityCount++;
    }
    if (op.psnrDb !== null) {
      psnrSum += op.psnrDb;
      psnrCount++;
    }
  }

  return {
    totalOperations: bucket.length,
    embedCount,
    extractCount,
    analyzeCount,
    averageSuitability:
      suitabilityCount > 0
        ? Number((suitabilitySum / suitabilityCount).toFixed(1))
        : null,
    meanPsnrDb:
      psnrCount > 0 ? Number((psnrSum / psnrCount).toFixed(2)) : null,
  };
}
