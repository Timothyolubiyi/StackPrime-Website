-- DropForeignKey
ALTER TABLE "MonitoringCheck" DROP CONSTRAINT "MonitoringCheck_targetId_fkey";

-- DropForeignKey
ALTER TABLE "MonitoringAssignment" DROP CONSTRAINT "MonitoringAssignment_checkId_fkey";

-- DropForeignKey
ALTER TABLE "MonitoringAssignment" DROP CONSTRAINT "MonitoringAssignment_deviceId_fkey";

-- DropForeignKey
ALTER TABLE "MonitoringAssignment" DROP CONSTRAINT "MonitoringAssignment_privateProbeNodeId_fkey";

-- DropForeignKey
ALTER TABLE "MonitoringRun" DROP CONSTRAINT "MonitoringRun_assignmentId_fkey";

-- DropForeignKey
ALTER TABLE "MonitoringMeasurement" DROP CONSTRAINT "MonitoringMeasurement_targetId_fkey";

-- DropForeignKey
ALTER TABLE "MonitoringMeasurement" DROP CONSTRAINT "MonitoringMeasurement_runId_fkey";

-- DropForeignKey
ALTER TABLE "AlertPolicy" DROP CONSTRAINT "AlertPolicy_targetId_fkey";

-- DropForeignKey
ALTER TABLE "AlertIncident" DROP CONSTRAINT "AlertIncident_policyId_fkey";

-- DropForeignKey
ALTER TABLE "AlertIncident" DROP CONSTRAINT "AlertIncident_targetId_fkey";

-- CreateIndex
CREATE UNIQUE INDEX "MonitoringTarget_id_orgId_key" ON "MonitoringTarget"("id", "orgId");

-- CreateIndex
CREATE UNIQUE INDEX "MonitoringCheck_id_orgId_key" ON "MonitoringCheck"("id", "orgId");

-- CreateIndex
CREATE UNIQUE INDEX "MonitoringAssignment_id_orgId_key" ON "MonitoringAssignment"("id", "orgId");

-- CreateIndex
CREATE UNIQUE INDEX "MonitoringRun_id_orgId_key" ON "MonitoringRun"("id", "orgId");

-- CreateIndex
CREATE UNIQUE INDEX "AlertPolicy_id_orgId_key" ON "AlertPolicy"("id", "orgId");

-- CreateIndex
CREATE UNIQUE INDEX "Device_id_orgId_key" ON "Device"("id", "orgId");

-- CreateIndex
CREATE UNIQUE INDEX "PrivateProbeNode_id_orgId_key" ON "PrivateProbeNode"("id", "orgId");

-- AddForeignKey
ALTER TABLE "MonitoringCheck" ADD CONSTRAINT "MonitoringCheck_targetId_orgId_fkey" FOREIGN KEY ("targetId", "orgId") REFERENCES "MonitoringTarget"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringAssignment" ADD CONSTRAINT "MonitoringAssignment_checkId_orgId_fkey" FOREIGN KEY ("checkId", "orgId") REFERENCES "MonitoringCheck"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringAssignment" ADD CONSTRAINT "MonitoringAssignment_deviceId_orgId_fkey" FOREIGN KEY ("deviceId", "orgId") REFERENCES "Device"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringAssignment" ADD CONSTRAINT "MonitoringAssignment_privateProbeNodeId_orgId_fkey" FOREIGN KEY ("privateProbeNodeId", "orgId") REFERENCES "PrivateProbeNode"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringRun" ADD CONSTRAINT "MonitoringRun_assignmentId_orgId_fkey" FOREIGN KEY ("assignmentId", "orgId") REFERENCES "MonitoringAssignment"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringMeasurement" ADD CONSTRAINT "MonitoringMeasurement_targetId_orgId_fkey" FOREIGN KEY ("targetId", "orgId") REFERENCES "MonitoringTarget"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringMeasurement" ADD CONSTRAINT "MonitoringMeasurement_runId_orgId_fkey" FOREIGN KEY ("runId", "orgId") REFERENCES "MonitoringRun"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertPolicy" ADD CONSTRAINT "AlertPolicy_targetId_orgId_fkey" FOREIGN KEY ("targetId", "orgId") REFERENCES "MonitoringTarget"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertIncident" ADD CONSTRAINT "AlertIncident_policyId_orgId_fkey" FOREIGN KEY ("policyId", "orgId") REFERENCES "AlertPolicy"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertIncident" ADD CONSTRAINT "AlertIncident_targetId_orgId_fkey" FOREIGN KEY ("targetId", "orgId") REFERENCES "MonitoringTarget"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;
