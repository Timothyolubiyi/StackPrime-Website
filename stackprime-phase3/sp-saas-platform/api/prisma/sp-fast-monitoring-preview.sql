-- CreateEnum
CREATE TYPE "MonitoringTargetType" AS ENUM ('WEBSITE', 'HOST', 'IP_ADDRESS', 'SERVICE');

-- CreateEnum
CREATE TYPE "MonitoringTargetStatus" AS ENUM ('ACTIVE', 'PAUSED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "MonitoringProtocol" AS ENUM ('HTTP', 'HTTPS', 'TCP', 'ICMP', 'DNS');

-- CreateEnum
CREATE TYPE "MonitoringAssignmentStatus" AS ENUM ('ACTIVE', 'PAUSED');

-- CreateEnum
CREATE TYPE "MonitoringSourceType" AS ENUM ('AGENT', 'REGIONAL_PROBE', 'PRIVATE_PROBE');

-- CreateEnum
CREATE TYPE "MonitoringRunStatus" AS ENUM ('QUEUED', 'CLAIMED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'TIMED_OUT', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ProbeNodeStatus" AS ENUM ('ACTIVE', 'OFFLINE', 'DISABLED');

-- CreateEnum
CREATE TYPE "MonitoringMetric" AS ENUM ('LATENCY_MS', 'JITTER_MS', 'PACKET_LOSS_PCT', 'AVAILABILITY_PCT', 'DOWNLOAD_MBPS', 'UPLOAD_MBPS');

-- CreateEnum
CREATE TYPE "MonitoringOperator" AS ENUM ('GT', 'GTE', 'LT', 'LTE', 'EQ');

-- CreateEnum
CREATE TYPE "MonitoringIncidentStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');

-- CreateTable
CREATE TABLE "MonitoringTarget" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "MonitoringTargetType" NOT NULL,
    "address" TEXT NOT NULL,
    "status" "MonitoringTargetStatus" NOT NULL DEFAULT 'ACTIVE',
    "config" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonitoringTarget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonitoringCheck" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "protocol" "MonitoringProtocol" NOT NULL,
    "intervalSeconds" INTEGER NOT NULL,
    "timeoutMs" INTEGER NOT NULL,
    "config" JSONB,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonitoringCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonitoringAssignment" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "deviceId" TEXT,
    "probeNodeId" TEXT,
    "privateProbeNodeId" TEXT,
    "status" "MonitoringAssignmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonitoringAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonitoringRun" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "status" "MonitoringRunStatus" NOT NULL DEFAULT 'QUEUED',
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "claimedAt" TIMESTAMP(3),
    "leaseExpiresAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MonitoringRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonitoringMeasurement" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "sourceType" "MonitoringSourceType" NOT NULL,
    "sourceId" TEXT NOT NULL,
    "regionCode" TEXT,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "latencyMs" DOUBLE PRECISION,
    "jitterMs" DOUBLE PRECISION,
    "packetLossPct" DOUBLE PRECISION,
    "availabilityPct" DOUBLE PRECISION,
    "downloadMbps" DOUBLE PRECISION,
    "uploadMbps" DOUBLE PRECISION,
    "errorCode" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MonitoringMeasurement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProbeRegion" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProbeRegion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProbeNode" (
    "id" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "credentialHash" TEXT NOT NULL,
    "status" "ProbeNodeStatus" NOT NULL DEFAULT 'ACTIVE',
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProbeNode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrivateProbeNode" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hostname" TEXT NOT NULL,
    "platform" "Platform" NOT NULL,
    "arch" "Arch" NOT NULL,
    "agentVersion" TEXT NOT NULL,
    "credentialHash" TEXT NOT NULL,
    "status" "ProbeNodeStatus" NOT NULL DEFAULT 'ACTIVE',
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "PrivateProbeNode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlertPolicy" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "targetId" TEXT,
    "metric" "MonitoringMetric" NOT NULL,
    "operator" "MonitoringOperator" NOT NULL,
    "threshold" DOUBLE PRECISION NOT NULL,
    "durationSeconds" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AlertPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlertIncident" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "status" "MonitoringIncidentStatus" NOT NULL DEFAULT 'OPEN',
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledgedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "details" JSONB,

    CONSTRAINT "AlertIncident_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MonitoringTarget_orgId_status_idx" ON "MonitoringTarget"("orgId", "status");

-- CreateIndex
CREATE INDEX "MonitoringTarget_orgId_type_idx" ON "MonitoringTarget"("orgId", "type");

-- CreateIndex
CREATE INDEX "MonitoringCheck_orgId_targetId_enabled_idx" ON "MonitoringCheck"("orgId", "targetId", "enabled");

-- CreateIndex
CREATE INDEX "MonitoringAssignment_orgId_status_idx" ON "MonitoringAssignment"("orgId", "status");

-- CreateIndex
CREATE INDEX "MonitoringAssignment_checkId_status_idx" ON "MonitoringAssignment"("checkId", "status");

-- CreateIndex
CREATE INDEX "MonitoringAssignment_deviceId_status_idx" ON "MonitoringAssignment"("deviceId", "status");

-- CreateIndex
CREATE INDEX "MonitoringAssignment_probeNodeId_status_idx" ON "MonitoringAssignment"("probeNodeId", "status");

-- CreateIndex
CREATE INDEX "MonitoringAssignment_privateProbeNodeId_status_idx" ON "MonitoringAssignment"("privateProbeNodeId", "status");

-- CreateIndex
CREATE INDEX "MonitoringRun_status_scheduledAt_idx" ON "MonitoringRun"("status", "scheduledAt");

-- CreateIndex
CREATE INDEX "MonitoringRun_orgId_assignmentId_scheduledAt_idx" ON "MonitoringRun"("orgId", "assignmentId", "scheduledAt");

-- CreateIndex
CREATE INDEX "MonitoringRun_status_leaseExpiresAt_idx" ON "MonitoringRun"("status", "leaseExpiresAt");

-- CreateIndex
CREATE INDEX "MonitoringMeasurement_orgId_targetId_observedAt_idx" ON "MonitoringMeasurement"("orgId", "targetId", "observedAt");

-- CreateIndex
CREATE INDEX "MonitoringMeasurement_orgId_sourceType_sourceId_observedAt_idx" ON "MonitoringMeasurement"("orgId", "sourceType", "sourceId", "observedAt");

-- CreateIndex
CREATE INDEX "MonitoringMeasurement_runId_idx" ON "MonitoringMeasurement"("runId");

-- CreateIndex
CREATE UNIQUE INDEX "ProbeRegion_code_key" ON "ProbeRegion"("code");

-- CreateIndex
CREATE UNIQUE INDEX "ProbeNode_credentialHash_key" ON "ProbeNode"("credentialHash");

-- CreateIndex
CREATE INDEX "ProbeNode_regionId_status_idx" ON "ProbeNode"("regionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PrivateProbeNode_credentialHash_key" ON "PrivateProbeNode"("credentialHash");

-- CreateIndex
CREATE INDEX "PrivateProbeNode_orgId_status_idx" ON "PrivateProbeNode"("orgId", "status");

-- CreateIndex
CREATE INDEX "PrivateProbeNode_orgId_lastSeenAt_idx" ON "PrivateProbeNode"("orgId", "lastSeenAt");

-- CreateIndex
CREATE INDEX "AlertPolicy_orgId_enabled_idx" ON "AlertPolicy"("orgId", "enabled");

-- CreateIndex
CREATE INDEX "AlertPolicy_targetId_enabled_idx" ON "AlertPolicy"("targetId", "enabled");

-- CreateIndex
CREATE INDEX "AlertIncident_orgId_status_openedAt_idx" ON "AlertIncident"("orgId", "status", "openedAt");

-- CreateIndex
CREATE INDEX "AlertIncident_policyId_status_idx" ON "AlertIncident"("policyId", "status");

-- CreateIndex
CREATE INDEX "AlertIncident_targetId_status_idx" ON "AlertIncident"("targetId", "status");

-- AddForeignKey
ALTER TABLE "MonitoringTarget" ADD CONSTRAINT "MonitoringTarget_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringCheck" ADD CONSTRAINT "MonitoringCheck_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringCheck" ADD CONSTRAINT "MonitoringCheck_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "MonitoringTarget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringAssignment" ADD CONSTRAINT "MonitoringAssignment_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringAssignment" ADD CONSTRAINT "MonitoringAssignment_checkId_fkey" FOREIGN KEY ("checkId") REFERENCES "MonitoringCheck"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringAssignment" ADD CONSTRAINT "MonitoringAssignment_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringAssignment" ADD CONSTRAINT "MonitoringAssignment_probeNodeId_fkey" FOREIGN KEY ("probeNodeId") REFERENCES "ProbeNode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringRun" ADD CONSTRAINT "MonitoringRun_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringRun" ADD CONSTRAINT "MonitoringRun_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "MonitoringAssignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringMeasurement" ADD CONSTRAINT "MonitoringMeasurement_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringMeasurement" ADD CONSTRAINT "MonitoringMeasurement_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "MonitoringTarget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringMeasurement" ADD CONSTRAINT "MonitoringMeasurement_runId_fkey" FOREIGN KEY ("runId") REFERENCES "MonitoringRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProbeNode" ADD CONSTRAINT "ProbeNode_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "ProbeRegion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrivateProbeNode" ADD CONSTRAINT "PrivateProbeNode_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringAssignment" ADD CONSTRAINT "MonitoringAssignment_privateProbeNodeId_fkey" FOREIGN KEY ("privateProbeNodeId") REFERENCES "PrivateProbeNode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertPolicy" ADD CONSTRAINT "AlertPolicy_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertPolicy" ADD CONSTRAINT "AlertPolicy_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "MonitoringTarget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertIncident" ADD CONSTRAINT "AlertIncident_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertIncident" ADD CONSTRAINT "AlertIncident_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "AlertPolicy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertIncident" ADD CONSTRAINT "AlertIncident_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "MonitoringTarget"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

