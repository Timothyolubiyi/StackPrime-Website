-- CreateTable
CREATE TABLE "SpFastSpeedTest" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "downloadMbps" DOUBLE PRECISION NOT NULL,
    "uploadMbps" DOUBLE PRECISION NOT NULL,
    "latencyMs" DOUBLE PRECISION NOT NULL,
    "jitterMs" DOUBLE PRECISION NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB,

    CONSTRAINT "SpFastSpeedTest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SpFastSpeedTest_orgId_observedAt_idx" ON "SpFastSpeedTest"("orgId", "observedAt");

-- CreateIndex
CREATE INDEX "SpFastSpeedTest_orgId_userId_observedAt_idx" ON "SpFastSpeedTest"("orgId", "userId", "observedAt");

-- AddForeignKey
ALTER TABLE "SpFastSpeedTest" ADD CONSTRAINT "SpFastSpeedTest_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpFastSpeedTest" ADD CONSTRAINT "SpFastSpeedTest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
