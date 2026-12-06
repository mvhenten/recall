import { and, eq, type SQL, sql } from "drizzle-orm";
import type { ArtifactFile, ArtifactRecord, ArtifactType, ReadPermission, WritePermission } from "./artifacts";
import type { TenantDb, TenantTx } from "./db";
import { artifactComments, artifacts } from "./schema/tenant";

export interface ArtifactRow {
  name: string;
  rev: number;
  type: ArtifactType;
  title: string;
  description: string;
  readPerm: ReadPermission;
  writePerm: WritePermission;
  entryPath: string;
  files: string;
  fileCount: number;
  bytes: number;
  createdAt: number;
  updatedAt: number;
  userId: string;
  lastWriter: string;
  artifactId: string;
}

// `lastWriter` is the address the publish wrote onto the row. An account whose emails had all been
// withdrawn when it published names none, which is the empty string the refusal already prints as
// "a device of this account".
export const ARTIFACT_FIELDS = {
  name: artifacts.name,
  rev: artifacts.rev,
  type: artifacts.type,
  title: artifacts.title,
  description: artifacts.description,
  readPerm: artifacts.readPerm,
  writePerm: artifacts.writePerm,
  entryPath: artifacts.entryPath,
  files: artifacts.files,
  fileCount: artifacts.fileCount,
  bytes: artifacts.bytes,
  createdAt: artifacts.createdAt,
  updatedAt: artifacts.updatedAt,
  userId: artifacts.userId,
  lastWriter: artifacts.lastWriter,
  artifactId: artifacts.artifactId,
};

export const toArtifact = (row: ArtifactRow): ArtifactRecord => ({
  name: row.name,
  rev: row.rev,
  type: row.type,
  title: row.title,
  description: row.description,
  read: row.readPerm,
  write: row.writePerm,
  entryPath: row.entryPath,
  files: JSON.parse(row.files) as ArtifactFile[],
  fileCount: row.fileCount,
  bytes: row.bytes,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  ownerUserId: row.userId,
  lastWriter: row.lastWriter,
  artifactId: row.artifactId,
});

export const getArtifact = (db: TenantDb | TenantTx, userId: string, name: string): ArtifactRecord | null => {
  const row = db
    .select(ARTIFACT_FIELDS)
    .from(artifacts)
    .where(and(eq(artifacts.userId, userId), eq(artifacts.name, name)))
    .get();
  return row === undefined ? null : toArtifact(row);
};

export const artifactReferenceState = (userId: string, name: SQL) => sql<string | null>`(
  SELECT json_object('kind', 'Artifact', 'version', ${artifacts.rev}, 'openComments', (
    SELECT count(*) FROM ${artifactComments}
    WHERE ${artifactComments.artifactId} = ${artifacts.artifactId}
      AND ${artifactComments.rev} = ${artifacts.rev} AND ${artifactComments.status} = 'Open'
  ))
  FROM ${artifacts} WHERE ${artifacts.userId} = ${userId} AND ${artifacts.name} = ${name}
)`;
