import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { devicesTable } from "./devices";
import { parkingLotsTable } from "./parking_lots";

export const cameraAdapterCertificationsTable = pgTable("camera_adapter_certifications", {
  deviceId: integer("device_id").primaryKey().references(() => devicesTable.id, { onDelete: "cascade" }),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("not_tested"),
  deviceProfileHash: text("device_profile_hash"),
  adapterName: text("adapter_name"),
  metadata: jsonb("metadata").$type<Record<string, unknown> | null>(),
  metadataVerifiedAt: timestamp("metadata_verified_at", { withTimezone: true }),
  challengeTokenHash: text("challenge_token_hash"),
  challengeExpiresAt: timestamp("challenge_expires_at", { withTimezone: true }),
  plateEventId: text("plate_event_id"),
  plateFingerprint: text("plate_fingerprint"),
  plateEventReceivedAt: timestamp("plate_event_received_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertCameraAdapterCertificationSchema = createInsertSchema(cameraAdapterCertificationsTable);
export type InsertCameraAdapterCertification = z.infer<typeof insertCameraAdapterCertificationSchema>;
export type CameraAdapterCertification = typeof cameraAdapterCertificationsTable.$inferSelect;
